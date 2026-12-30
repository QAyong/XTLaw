import type { DatabaseSync } from 'node:sqlite'
import type { HistorySearchInput, HistorySearchPage } from '../../../../shared/conversation/historySearchApi'
import { afterEach, describe, expect, it } from 'vitest'
import { createBuddyUserContent } from '../../../../shared/conversation/buddyUserContent'
import { historySearchInputSchema, historySearchPageSchema } from '../../../../shared/conversation/historySearchApi'
import { createConversationArchiveRepository } from '../../storage/conversationArchiveRepository'
import { createConversationRepository } from '../../storage/conversationRepository'
import { openBuddyDatabase } from '../../storage/database'
import { createRunRepository } from '../../storage/runRepository'
import { createSpaceRepository } from '../../storage/spaceRepository'
import { searchHistory } from '../searchHistory'

const databases: DatabaseSync[] = []
const baseTime = Date.parse('2026-01-01T00:00:00.000Z')
const at = (seconds: number) => new Date(baseTime + seconds * 1000).toISOString()

afterEach(() => {
  databases.splice(0).forEach((database) => {
    if (database.isOpen)
      database.close()
  })
})

// 新数据分批投影索引：同步循环调用直至 indexing 结束，避免依赖后台定时器时序。
function search(database: DatabaseSync, input: HistorySearchInput) {
  let page = searchHistory(database, historySearchInputSchema.parse(input), 'instance')
  for (let attempt = 0; page.indexing && attempt < 100; attempt++)
    page = searchHistory(database, historySearchInputSchema.parse(input), 'instance')
  expect(page.indexing).toBe(false)
  return historySearchPageSchema.parse(page)
}

function messageIds(page: HistorySearchPage) {
  return page.items.flatMap(item => item.kind === 'message' ? [item.messageId] : [])
}

function fixture() {
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  databases.push(database)
  const conversations = createConversationRepository(database)
  const runs = createRunRepository(database)
  let clock = 0
  let idSequence = 0
  const tick = () => at(++clock)

  function task(id: string, title: string | null, options: { spaceId?: string | null, branchId?: string, createdAt?: string } = {}) {
    return conversations.create({
      id,
      branchId: options.branchId ?? `${id}-branch`,
      title,
      spaceId: options.spaceId ?? null,
      createdAt: options.createdAt ?? tick(),
      approvalPolicy: 'policy',
      executionProfile: 'read_only',
    })
  }

  function message(conversationId: string, text: string, options: {
    id?: string
    branchId?: string
    role?: 'user' | 'assistant'
    runId?: string | null
    v1?: boolean
    createdAt?: string
  } = {}) {
    return conversations.createMessage({
      id: options.id ?? `msg-${++idSequence}`,
      conversationId,
      branchId: options.branchId ?? conversations.findById(conversationId)!.activeBranchId!,
      runId: options.runId ?? null,
      role: options.role ?? 'user',
      content: options.v1 ? { userContent: createBuddyUserContent(text), resourceSnapshots: [] } : { text },
      createdAt: options.createdAt ?? tick(),
    })
  }

  function rawMessage(id: string, conversationId: string, branchId: string, role: 'user' | 'assistant' | 'tool', content: unknown, runId: string | null) {
    database.prepare('INSERT INTO messages (id, conversation_id, branch_id, run_id, role, content_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, conversationId, branchId, runId, role, JSON.stringify(content), tick())
  }

  function run(id: string, conversationId: string, branchId: string, options: { kind?: 'root' | 'actor_child' | 'npc_child', parentRunId?: string, triggeringMessageId?: string } = {}) {
    return runs.create({
      id,
      conversationId,
      branchId,
      triggeringMessageId: options.triggeringMessageId ?? `trigger-${id}`,
      provider: 'fixture',
      model: 'fixture',
      purpose: 'chat',
      status: 'completed',
      piSessionFile: null,
      startedAt: tick(),
      completedAt: tick(),
      approvalPolicy: 'policy',
      executionProfile: 'read_only',
      ...(options.kind ? { executionKind: options.kind } : {}),
      ...(options.parentRunId ? { parentRunId: options.parentRunId, rootRunId: options.parentRunId } : {}),
    })
  }

  function publish(conversationId: string, branchId: string, messageId: string, runId: string | null) {
    database.prepare(`INSERT INTO conversation_publications (source_id, conversation_id, branch_id, sequence, kind, message_id, run_id)
      SELECT ?, ?, ?, COALESCE(MAX(sequence), 0) + 1, 'message', ?, ? FROM conversation_publications WHERE conversation_id = ?`)
      .run(`manual:${messageId}`, conversationId, branchId, messageId, runId, conversationId)
  }

  return { database, conversations, task, message, rawMessage, run, publish }
}

describe('searchHistory', () => {
  it('keeps short Chinese searches accurate after FTS catches up and an indexed message changes', async () => {
    const f = fixture()
    f.task('a', 'Case')
    const message = f.message('a', '表见代理')
    expect(search(f.database, { query: '代理' }).total).toBe(1)
    await expect.poll(() => f.database.prepare('SELECT fts_after FROM history_search_state').get()?.fts_after).toBeNull()
    expect(search(f.database, { query: '代' }).total).toBe(1)
    f.database.prepare('UPDATE messages SET content_json = ? WHERE id = ?').run(JSON.stringify({ text: '仲裁' }), message.id)
    expect(search(f.database, { query: '代理' }).total).toBe(0)
    expect(search(f.database, { query: '仲裁' }).total).toBe(1)
  })

  it('命中中文 1/2 字短词与连续子串，英文忽略大小写并保留原文摘要，拒绝非连续近邻词', () => {
    const f = fixture()
    f.task('c1', '普通任务标题')
    const m1 = f.message('c1', '劳动合同争议仲裁与调解流程说明', { v1: true })
    const m2 = f.message('c1', '本案适用 Contract Law 与仲裁时效规定', { role: 'assistant' })

    const twoChars = search(f.database, { query: '合同', conversationId: 'c1' })
    expect(twoChars).toMatchObject({ total: 1, nextCursor: null })
    expect(twoChars.items[0]).toMatchObject({ kind: 'message', messageId: m1.id, role: 'user', branchId: 'c1-branch', matchCount: 1 })
    expect(twoChars.items[0]).toHaveProperty('snippet', expect.stringContaining('合同'))

    const oneChar = search(f.database, { query: '同', conversationId: 'c1' })
    expect(oneChar.total).toBe(1)
    expect(messageIds(oneChar)).toEqual([m1.id])

    const sharedChar = search(f.database, { query: '仲', conversationId: 'c1' })
    expect(sharedChar.total).toBe(2)
    expect(messageIds(sharedChar)).toEqual([m2.id, m1.id])
    const grouped = search(f.database, { query: '仲' })
    expect(grouped).toMatchObject({ total: 1, items: [{ kind: 'message', conversationId: 'c1', matchCount: 2 }] })

    const upper = search(f.database, { query: 'CONTRACT' })
    expect(upper.total).toBe(1)
    expect(messageIds(upper)).toEqual([m2.id])
    expect(upper.items[0]).toHaveProperty('snippet', expect.stringContaining('Contract Law'))

    expect(search(f.database, { query: '仲裁委' })).toMatchObject({ items: [], total: 0, nextCursor: null })
  })

  it('区分标题任务命中与正文消息命中，支持 conversationId 正文检索及归档/空间范围过滤', () => {
    const f = fixture()
    createSpaceRepository(f.database).create({ id: 'space-a', name: '空间甲', createdAt: at(0), primaryDirectory: null, additionalDirectories: [], memoryScope: 'personal_and_space' })
    f.task('title-only', '违约金调整规则')
    f.message('title-only', '正文讨论管辖法院')
    f.task('title-and-body', '违约金计算方式', { spaceId: 'space-a' })
    f.message('title-and-body', '违约金上限说明')
    f.message('title-and-body', '违约金酌减条件')
    f.task('body-only', '合同审查记录')
    f.message('body-only', '关于违约金的补充约定')
    f.task('archived', '违约金归档专题')
    f.message('archived', '归档里的违约金正文')
    expect(createConversationArchiveRepository(f.database).archive('archived', at(500))).toBe(true)

    expect(search(f.database, { query: '空间甲' }).items.map(hit => hit.conversationId)).toEqual(['title-and-body'])
    f.database.prepare('UPDATE spaces SET name = ? WHERE id = ?').run('空间乙', 'space-a')
    expect(search(f.database, { query: '空间甲' }).total).toBe(0)
    expect(search(f.database, { query: '空间乙' }).total).toBe(1)
    // A space archive must not move conversations into the individual archive scope.
    f.database.prepare('UPDATE spaces SET archived_at = ? WHERE id = ?').run(at(501), 'space-a')
    expect(search(f.database, { query: '空间乙' }).total).toBe(1)
    const active = search(f.database, { query: '违约金' })
    expect(active.total).toBe(3)
    expect(active.items).toHaveLength(3)
    const byTask = new Map(active.items.map(item => [item.conversationId, item]))
    expect(byTask.get('title-only')).toMatchObject({ kind: 'task', title: '违约金调整规则', matchCount: 0, branchId: 'title-only-branch', spaceId: null })
    expect(byTask.get('title-only')).not.toHaveProperty('messageId')
    expect(byTask.get('title-and-body')).toMatchObject({ kind: 'message', matchCount: 2, title: '违约金计算方式', spaceId: 'space-a' })
    expect(byTask.get('body-only')).toMatchObject({ kind: 'message', matchCount: 1, title: '合同审查记录' })

    expect(search(f.database, { query: '违约金', scope: 'archived' })).toMatchObject({ total: 1, items: [{ conversationId: 'archived', kind: 'message', matchCount: 1 }] })
    expect(search(f.database, { query: '违约金', spaceId: 'space-a' })).toMatchObject({ total: 1, items: [{ conversationId: 'title-and-body' }] })
    expect(new Set(search(f.database, { query: '违约金', spaceId: null }).items.map(item => item.conversationId))).toEqual(new Set(['title-only', 'body-only']))

    expect(search(f.database, { query: '违约金', conversationId: 'title-only' })).toMatchObject({ items: [], total: 0 })
    expect(search(f.database, { query: '管辖', conversationId: 'title-only' })).toMatchObject({ total: 1, items: [{ kind: 'message', matchCount: 1 }] })
  })

  it('按 branchId 定位分支可见血缘，区分分支内定位与跨分支检索并拒绝无效分支', () => {
    const f = fixture()
    f.task('c1', '分支检索', { branchId: 'c1-main' })
    f.message('c1', '分叉前普通开场白', { id: 'm-before', branchId: 'c1-main', createdAt: at(10) })
    const forkPoint = f.message('c1', '分叉点共同暗号', { id: 'm-fork-point', branchId: 'c1-main', createdAt: at(20) })
    f.message('c1', '旧分支暗号（分叉后）', { id: 'm-abandoned', branchId: 'c1-main', createdAt: at(30) })
    f.conversations.createBranch({ id: 'fork', conversationId: 'c1', parentBranchId: 'c1-main', forkedFromMessageId: forkPoint.id, createdAt: at(40), activate: true })
    f.message('c1', '分叉后暗号之一', { id: 'm-fork-1', branchId: 'fork', createdAt: at(50) })
    f.message('c1', '分叉后暗号之二', { id: 'm-fork-2', branchId: 'fork', createdAt: at(60) })
    f.task('c2', '另一任务')
    f.message('c2', '暗号在别的任务', { id: 'm-other' })

    const fork = search(f.database, { query: '暗号', conversationId: 'c1', branchId: 'fork' })
    expect(fork.total).toBe(3)
    expect(messageIds(fork)).toEqual(['m-fork-2', 'm-fork-1', 'm-fork-point'])
    for (const item of fork.items)
      expect(item).toMatchObject({ conversationId: 'c1', branchId: 'fork', matchCount: 1 })

    const root = search(f.database, { query: '暗号', conversationId: 'c1', branchId: 'c1-main' })
    expect(root.total).toBe(2)
    expect(messageIds(root)).toEqual(['m-abandoned', 'm-fork-point'])
    expect(root.items.every(item => item.branchId === 'c1-main')).toBe(true)

    const allBranches = search(f.database, { query: '暗号', conversationId: 'c1' })
    expect(allBranches.total).toBe(4)
    expect(messageIds(allBranches)).toEqual(['m-fork-2', 'm-fork-1', 'm-abandoned', 'm-fork-point'])
    expect(allBranches.items.find(item => item.kind === 'message' && item.messageId === 'm-abandoned')).toMatchObject({ branchId: 'c1-main' })
    expect(allBranches.items.find(item => item.kind === 'message' && item.messageId === 'm-fork-point')).toMatchObject({ branchId: 'c1-main' })
    expect(search(f.database, { query: '暗号' }).total).toBe(2)

    for (const branchId of ['missing-branch', 'c2-branch'])
      expect(() => search(f.database, { query: '暗号', conversationId: 'c1', branchId })).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }))
    expect(() => historySearchInputSchema.parse({ query: '暗号', branchId: 'fork' })).toThrow()
    expect(search(f.database, { query: '暗号', conversationId: 'c1', branchId: 'fork' }).total).toBe(3)
  })

  it('只索引公开 user/assistant 文本：过滤 npc/tool/未发布输入与非文本内容，发布后生效并脱敏', () => {
    const f = fixture()
    f.task('c-pub', '公开性验证', { branchId: 'pub-branch' })
    f.run('run-root', 'c-pub', 'pub-branch', { triggeringMessageId: 'pub-root-user' })
    f.message('c-pub', '公开暗号 无运行用户输入', { id: 'pub-plain', branchId: 'pub-branch' })
    f.message('c-pub', '公开暗号 富文本提问', { id: 'pub-root-user', branchId: 'pub-branch', runId: 'run-root', v1: true })
    f.message('c-pub', '公开暗号 主回答', { id: 'pub-root-assistant', branchId: 'pub-branch', runId: 'run-root', role: 'assistant' })

    f.run('run-actor', 'c-pub', 'pub-branch', { kind: 'actor_child', parentRunId: 'run-root' })
    f.rawMessage('actor-user', 'c-pub', 'pub-branch', 'user', { text: '待发布输入暗号' }, 'run-actor')
    f.message('c-pub', '执行者公开回复暗号', { id: 'actor-assistant', branchId: 'pub-branch', runId: 'run-actor', role: 'assistant' })

    f.run('run-npc', 'c-pub', 'pub-branch', { kind: 'npc_child', parentRunId: 'run-root' })
    f.rawMessage('npc-user', 'c-pub', 'pub-branch', 'user', { text: 'NPC输入私密暗号' }, 'run-npc')
    f.rawMessage('npc-assistant', 'c-pub', 'pub-branch', 'assistant', { text: 'NPC回答私密暗号' }, 'run-npc')
    f.publish('c-pub', 'pub-branch', 'npc-user', 'run-npc')

    f.rawMessage('tool-msg', 'c-pub', 'pub-branch', 'tool', { text: '工具结果私密暗号' }, null)
    f.rawMessage('nontext-assistant', 'c-pub', 'pub-branch', 'assistant', { content: '非文本结构私密暗号' }, null)
    f.message('c-pub', '令牌 token=supersecret99 已配置', { id: 'secret-msg', branchId: 'pub-branch' })

    const publicInTask = search(f.database, { query: '公开暗号', conversationId: 'c-pub' })
    expect(publicInTask.total).toBe(3)
    expect(new Set(messageIds(publicInTask))).toEqual(new Set(['pub-plain', 'pub-root-user', 'pub-root-assistant']))
    expect(search(f.database, { query: '公开暗号' })).toMatchObject({ total: 1, items: [{ kind: 'message', matchCount: 3 }] })
    expect(search(f.database, { query: '执行者公开回复暗号' })).toMatchObject({ total: 1, items: [{ kind: 'message', messageId: 'actor-assistant', role: 'assistant' }] })

    for (const query of ['NPC输入私密暗号', 'NPC回答私密暗号', '工具结果私密暗号', '非文本结构私密暗号', '待发布输入暗号'])
      expect(search(f.database, { query })).toMatchObject({ items: [], total: 0 })

    f.publish('c-pub', 'pub-branch', 'actor-user', 'run-actor')
    const published = search(f.database, { query: '待发布输入暗号' })
    expect(published.total).toBe(1)
    expect(published.items[0]).toMatchObject({ kind: 'message', messageId: 'actor-user', role: 'user', branchId: 'pub-branch' })

    expect(search(f.database, { query: 'supersecret99' })).toMatchObject({ items: [], total: 0 })
    const redacted = search(f.database, { query: '已配置' })
    expect(messageIds(redacted)).toEqual(['secret-msg'])
    expect(redacted.items[0]).toHaveProperty('snippet', expect.stringContaining('token=[redacted]'))
  })

  it('正文修改、标题重命名、消息删除与任务删除立即使旧索引失效并搜到新内容', () => {
    const f = fixture()
    f.task('c-edit', '旧标题暗号', { branchId: 'edit-branch' })
    f.message('c-edit', '原始正文旧词', { id: 'edit-m1', branchId: 'edit-branch' })
    f.message('c-edit', '将被删除的独有词', { id: 'del-m2', branchId: 'edit-branch' })
    f.task('c-del', '整任务删除词', { branchId: 'del-branch' })
    f.message('c-del', '整任务正文独有词')

    for (const query of ['原始正文旧词', '旧标题暗号', '将被删除的独有词', '整任务正文独有词'])
      expect(search(f.database, { query }).total).toBe(1)

    f.database.prepare('UPDATE messages SET content_json = ? WHERE id = ?').run(JSON.stringify({ text: '修改后的全新正文新词' }), 'edit-m1')
    f.conversations.rename({ id: 'c-edit', title: '新标题暗号' })
    f.database.prepare('DELETE FROM messages WHERE id = ?').run('del-m2')
    expect(f.conversations.markDeleted('c-del', at(900))).toBe(true)

    for (const query of ['原始正文旧词', '旧标题暗号', '将被删除的独有词', '整任务删除词', '整任务正文独有词'])
      expect(searchHistory(f.database, historySearchInputSchema.parse({ query }), 'instance')).toMatchObject({ items: [], total: 0 })

    const edited = search(f.database, { query: '全新正文新词' })
    expect(edited.total).toBe(1)
    expect(edited.items[0]).toMatchObject({ kind: 'message', messageId: 'edit-m1', conversationId: 'c-edit' })
    expect(edited.items[0]).toHaveProperty('snippet', expect.stringContaining('修改后的全新正文新词'))
    expect(search(f.database, { query: '新标题暗号' })).toMatchObject({ total: 1, items: [{ kind: 'task', title: '新标题暗号', matchCount: 0, conversationId: 'c-edit' }] })
  })

  it('按 limit 分页不重不漏且按任务聚合，游标绑定查询、范围与 instance', () => {
    const f = fixture()
    for (let index = 0; index < 5; index++) {
      f.task(`page-${index}`, `分页专题 ${index}`)
      f.message(`page-${index}`, `分页专题正文 ${index}-a`)
      f.message(`page-${index}`, `分页专题正文 ${index}-b`)
    }
    f.task('msg-pg', '消息分页')
    for (let index = 0; index < 5; index++)
      f.message('msg-pg', `正文翻页词 ${index}`, { id: `msg-p-${index}`, createdAt: at(100 + index) })

    const first = search(f.database, { query: '分页专题', limit: 2 })
    expect(first).toMatchObject({ total: 5, indexing: false })
    expect(first.items).toHaveLength(2)
    expect(first.nextCursor).not.toBeNull()

    let cursor: string | null = null
    const sizes: number[] = []
    const totals: number[] = []
    const seenTasks: string[] = []
    do {
      const page = search(f.database, { query: '分页专题', limit: 2, cursor })
      sizes.push(page.items.length)
      totals.push(page.total)
      for (const item of page.items) {
        expect(item).toMatchObject({ kind: 'message', matchCount: 2 })
        seenTasks.push(item.conversationId)
      }
      cursor = page.nextCursor
    } while (cursor)
    expect(sizes).toEqual([2, 2, 1])
    expect(totals).toEqual([5, 5, 5])
    expect(new Set(seenTasks)).toEqual(new Set(['page-0', 'page-1', 'page-2', 'page-3', 'page-4']))

    cursor = null
    const messageOrder: string[] = []
    sizes.length = 0
    do {
      const page = search(f.database, { query: '正文翻页词', conversationId: 'msg-pg', limit: 2, cursor })
      sizes.push(page.items.length)
      expect(page.total).toBe(5)
      messageOrder.push(...messageIds(page))
      cursor = page.nextCursor
    } while (cursor)
    expect(sizes).toEqual([2, 2, 1])
    expect(messageOrder).toEqual(['msg-p-4', 'msg-p-3', 'msg-p-2', 'msg-p-1', 'msg-p-0'])

    const validCursor = first.nextCursor!
    expect(() => search(f.database, { query: '其他查询词', limit: 2, cursor: validCursor })).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }))
    expect(() => search(f.database, { query: '分页专题', scope: 'archived', limit: 2, cursor: validCursor })).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }))
    expect(() => searchHistory(f.database, historySearchInputSchema.parse({ query: '分页专题', limit: 2, cursor: validCursor }), 'other-instance')).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }))
    expect(() => searchHistory(f.database, historySearchInputSchema.parse({ query: '分页专题', cursor: '###' }), 'instance')).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }))

    expect(search(f.database, { query: '分页专题', limit: 2 }).total).toBe(5)
  })

  it('matchIndex 按分支阅读顺序逐处命中同一消息的多处匹配并夹取越界索引', () => {
    const f = fixture()
    f.task('c', '逐处查找', { branchId: 'root' })
    f.message('c', '针 针', { id: 'm-r1', branchId: 'root', createdAt: at(10) })
    f.message('c', '过渡普通消息', { id: 'm-mid', branchId: 'root', createdAt: at(15) })
    const forkPoint = f.message('c', '针与针', { id: 'm-r2', branchId: 'root', createdAt: at(20) })
    f.conversations.createBranch({ id: 'fork', conversationId: 'c', parentBranchId: 'root', forkedFromMessageId: forkPoint.id, createdAt: at(30), activate: true })
    f.message('c', '针在分叉后主干', { id: 'm-abandoned', branchId: 'root', createdAt: at(40) })
    f.message('c', '针一针二针', { id: 'm-f1', branchId: 'fork', createdAt: at(50) })
    f.message('c', '收尾针再针', { id: 'm-f2', branchId: 'fork', createdAt: at(60) })

    const scope = { query: '针', conversationId: 'c', branchId: 'fork' }
    const walked = Array.from({ length: 9 }, (_, index) => search(f.database, { ...scope, matchIndex: index }))
    expect(walked.every(page => page.total === 9 && page.nextCursor === null && page.items.length === 1)).toBe(true)
    expect(walked.map(page => messageIds(page)[0])).toEqual(['m-r1', 'm-r1', 'm-r2', 'm-r2', 'm-f1', 'm-f1', 'm-f1', 'm-f2', 'm-f2'])
    expect(walked.map(page => page.match)).toEqual([
      { start: 0, index: 0 },
      { start: 0, index: 1 },
      { start: 2, index: 2 },
      { start: 2, index: 3 },
      { start: 4, index: 4 },
      { start: 4, index: 5 },
      { start: 4, index: 6 },
      { start: 7, index: 7 },
      { start: 7, index: 8 },
    ])
    expect(walked[0]?.items[0]).toMatchObject({ kind: 'message', branchId: 'fork', matchCount: 2 })
    expect(search(f.database, { ...scope, matchIndex: 50, limit: 50 })).toMatchObject({ total: 9, match: { start: 7, index: 8 }, nextCursor: null, items: [{ messageId: 'm-f2', matchCount: 2 }] })
    expect(historySearchInputSchema.safeParse({ ...scope, matchIndex: 0, nearMessageId: 'm-r1' }).success).toBe(false)
    expect(historySearchInputSchema.safeParse({ query: '针', conversationId: 'c', matchIndex: 0 }).success).toBe(false)
  })

  it('nearMessageId 定位锚点消息或最近匹配并遵循从祖先到当前分支的阅读顺序', () => {
    const f = fixture()
    f.task('c', '就近定位', { branchId: 'root' })
    f.message('c', '开头普通', { id: 'm-head', branchId: 'root', createdAt: at(5) })
    f.message('c', '针 针', { id: 'm-r1', branchId: 'root', createdAt: at(10) })
    f.message('c', '过渡普通消息', { id: 'm-mid', branchId: 'root', createdAt: at(15) })
    const forkPoint = f.message('c', '针与针', { id: 'm-r2', branchId: 'root', createdAt: at(20) })
    f.conversations.createBranch({ id: 'fork', conversationId: 'c', parentBranchId: 'root', forkedFromMessageId: forkPoint.id, createdAt: at(30), activate: true })
    f.message('c', '分叉后主干普通词', { id: 'm-root-after', branchId: 'root', createdAt: at(40) })
    f.message('c', '针一针二针', { id: 'm-f1', branchId: 'fork', createdAt: at(50) })
    f.message('c', '收尾针再针', { id: 'm-f2', branchId: 'fork', createdAt: at(60) })
    f.message('c', '结尾普通', { id: 'm-tail', branchId: 'fork', createdAt: at(70) })

    const near = (nearMessageId: string) => search(f.database, { query: '针', conversationId: 'c', branchId: 'fork', nearMessageId })
    expect(near('m-f1')).toMatchObject({ total: 9, match: { start: 4, index: 4 }, nextCursor: null, items: [{ messageId: 'm-f1', matchCount: 3 }] })
    expect(near('m-r2')).toMatchObject({ total: 9, match: { start: 2, index: 2 }, items: [{ messageId: 'm-r2' }] })
    expect(near('m-head')).toMatchObject({ match: { start: 0, index: 0 }, items: [{ messageId: 'm-r1' }] })
    expect(near('m-mid')).toMatchObject({ match: { start: 2, index: 2 }, items: [{ messageId: 'm-r2' }] })
    expect(near('m-tail')).toMatchObject({ match: { start: 7, index: 8 }, items: [{ messageId: 'm-f2' }] })
    expect(near('m-root-after')).toMatchObject({ match: { start: 0, index: 0 }, items: [{ messageId: 'm-r1' }] })
    expect(historySearchInputSchema.safeParse({ query: '针', conversationId: 'c', branchId: 'fork', nearMessageId: 'm-r1', cursor: 'x' }).success).toBe(false)
  })
})
