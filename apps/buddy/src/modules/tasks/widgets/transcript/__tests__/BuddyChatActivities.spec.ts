import type { LocalChatApi } from '@buddy-electron/shared/localChatApi'
// @vitest-environment jsdom
import type { ChatAgentPanelNode, ChatAgentToolNode, ChatAgentTurn, ChatAgentTurnNode } from '../../../model/transcript/chatAgentTurn'
import { DEFAULT_DESKTOP_CHAT_PREFERENCES } from '@buddy-electron/shared/desktopApi'
import { NMessageProvider } from 'naive-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import { useProvideBuddiesContext } from '@/modules/buddies'
import { useProvideDesktopUi } from '@/shared/ui/desktopUiContext'
import { projectExtensionActionTool } from '../../../model/transcript/chatTranscriptActivities'
import BuddyChatAgentTurn from '../BuddyChatAgentTurn.vue'
import BuddyChatRunActivity from '../BuddyChatRunActivity.vue'
import { useProvideChatContent } from '../chatContentContext'

vi.mock('../BuddyChatActionToolbar.vue', () => ({ default: { render: () => null } }))
const cleanups: (() => void)[] = []
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => {}, configurable: true, writable: true })
})
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  vi.useRealTimers()
})

describe('activity disclosure', () => {
  it('preserves panel disclosure across mixed actors, appended records and turn completion, with bottom collapse returning focus', async () => {
    const first = panel('first')
    const { root, turn } = mountTurn([first])
    expect(root.querySelector('.buddy-chat-panel-group__header')).toBeNull()
    expect(root.querySelector('[data-testid="context-panel-operation"]')?.textContent).toBe('你 · 已展开资源面板')
    turn.value = { ...turn.value, nodes: [first, panel('second', 'harness', 'close')] }
    await nextTick()
    const header = root.querySelector<HTMLButtonElement>('.buddy-chat-panel-group__header')!
    expect(header.textContent).toBe('你与系统 · 资源面板操作 2 次')
    expect(header.getAttribute('aria-expanded')).toBe('false')
    header.click()
    await nextTick()
    turn.value = { ...turn.value, nodes: [...turn.value.nodes, panel('third')] }
    await nextTick()
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect([...root.querySelectorAll('[data-testid="context-panel-operation"]')].map(element => element.textContent?.trim())).toEqual(['你 · 已展开资源面板', '系统 · 已收起资源面板', '你 · 已展开资源面板'])
    header.click()
    await nextTick()
    turn.value = { ...turn.value, nodes: [...turn.value.nodes, ...Array.from({ length: 6 }, (_, index) => panel(`extra:${index}`, 'harness', index % 2 ? 'open' : 'close'))], status: 'completed', completedAt: '2026-09-09T00:00:10Z' }
    await nextTick()
    expect(header.textContent).toBe('你与系统 · 资源面板操作 9 次')
    expect(header.getAttribute('aria-expanded')).toBe('false')
    await vi.waitFor(() => expect(root.querySelector('[data-testid="context-panel-operation"]')).toBeNull())
    header.click()
    await nextTick()
    expect(root.querySelectorAll('[data-testid="context-panel-operation"]')).toHaveLength(9)
    root.querySelector<HTMLButtonElement>('.buddy-chat-panel-group__collapse')!.click()
    await nextTick()
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(header)
  })

  it('shows finite and unlimited retries with a live deadline and uninterrupted total duration', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-09T00:00:18Z'))
    const { root, turn } = mountTurn([])
    const retry = { attempt: 2, maxAttempts: 5, retryAt: '2026-09-09T00:00:25Z' }
    turn.value = { ...turn.value, progress: { phase: 'model_requesting', toolName: null, retry } }
    await nextTick()
    const status = root.querySelector('.buddy-chat-run-activity')!
    expect(status.textContent).toContain('7 秒后重试')
    expect(status.querySelector('.buddy-chat-activity-loader')).toBeNull()
    expect(status.textContent).toMatch(/重试 2\s*\/\s*5/)
    expect(status.textContent).toContain('已用 18s')
    await vi.advanceTimersByTimeAsync(3_000)
    expect(status.textContent).toContain('4 秒后重试')
    expect(status.textContent).toContain('已用 21s')
    turn.value = { ...turn.value, progress: { phase: 'model_requesting', toolName: null, retry: { ...retry, maxAttempts: 'unlimited' } } }
    await nextTick()
    expect(status.textContent).toMatch(/重试 2\s*\//)
    const unlimited = status.querySelector('.buddy-chat-run-activity__unlimited')!
    expect(unlimited.getAttribute('aria-label')).toBe('不限次数')
    expect(unlimited.querySelector('svg')).not.toBeNull()
    await vi.advanceTimersByTimeAsync(4_000)
    expect(status.textContent).toContain('正在重试')
    expect(status.textContent).toContain('已用 25s')
    expect(status.textContent).not.toContain('0 秒后')
    turn.value = { ...turn.value, progress: { phase: 'model_streaming', toolName: null } }
    await nextTick()
    expect(status.textContent).toContain('正在处理')
    expect(status.textContent).not.toContain('重试')
    turn.value = { ...turn.value, status: 'cancelled', completedAt: '2026-09-09T00:00:25Z', progress: null }
    await nextTick()
    expect(root.querySelector('.buddy-chat-run-activity')).toBeNull()
  })

  it('keeps one mounted heading and no leaving body from the first tool through grouping and final folding', async () => {
    const first = readTool('one', 'running')
    const { root, turn } = mountTurn([first], 'running', true)
    const group = root.querySelector('.buddy-chat-activity-group')!
    const heading = group.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    expect(heading.textContent).toContain('Row.vue')
    expect(heading.textContent).not.toContain('src/')
    const done = readTool('one', 'completed')
    const next = readTool('two', 'running')
    next.presentation.path = 'src/Next.vue'
    const update = async (nodes: ChatAgentTurnNode[]) => {
      turn.value = { ...turn.value, nodes }
      await nextTick()
      expect(root.querySelector('.buddy-chat-activity-group__header')).toBe(heading)
      expect(heading.getAttribute('aria-expanded')).toBe('false')
      expect(group.querySelectorAll('.buddy-chat-activity-row')).toHaveLength(1)
      expect(group.querySelector('.buddy-chat-activity-group__content, [inert]')).toBeNull()
    }
    await update([done])
    await update([done, next])
    expect(heading.textContent).toContain('Next.vue')
    await update([done, { ...next, status: 'completed' }])
    expect(heading.textContent?.trim()).toBe('读取 2 个文件')
    const toggle = root.querySelector('.buddy-chat-agent-turn__process-toggle')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    turn.value = { ...turn.value, status: 'completed', completedAt: '2026-09-09T00:00:10Z' }
    await nextTick()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  it('uses a single live continuation heading from thinking through write, then folds the turn', async () => {
    const thought: ChatAgentTurnNode = { id: 'thought', kind: 'reasoning', contentIndex: 0, messageId: 'm', text: '', status: 'running' }
    const { root, turn } = mountTurn([thought])
    const heading = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    const footer = root.querySelector('.buddy-chat-run-activity')!
    const assertOneHeading = () => {
      expect(root.querySelector('.buddy-chat-agent-turn__process-toggle')).toBeNull()
      expect(root.querySelectorAll('.buddy-chat-agent-turn__flow .buddy-chat-activity-row')).toHaveLength(1)
      expect(root.querySelector('.buddy-chat-activity-group__header')).toBe(heading)
      expect(root.querySelector('.buddy-chat-activity-group__content, [inert]')).toBeNull()
      expect(root.querySelector('.buddy-chat-run-activity')).toBe(footer)
    }
    assertOneHeading()
    expect(heading.textContent).toContain('正在思考')
    const toolInput = { toolCallId: 'write', target: 'docs/report.md', argumentChars: 512 }
    const write: ChatAgentToolNode = {
      ...readTool('write', 'tool_input_generating'),
      toolName: 'write',
      presentation: { card: 'generic', description: null, argumentNames: [], output: null, truncated: false },
    }
    for (const phase of ['tool_input_generating', 'tool_input_ready'] as const) {
      turn.value = { ...turn.value, nodes: [{ ...write, toolInput, status: phase }], progress: { phase, toolInput, toolName: 'write' } }
      await nextTick()
      assertOneHeading()
      expect(heading.textContent?.trim()).toBe('正在写入文件 · report.md')
      expect(footer.textContent).toContain(phase === 'tool_input_generating' ? '正在生成参数' : '待执行')
    }
    const presentation = { card: 'diff', operation: 'created', path: 'docs/report.md', firstChangedLine: 1, diff: '+new', description: null, output: null, truncated: false } as const
    for (const status of ['preparing', 'running', 'completed'] as const) {
      turn.value = { ...turn.value, progress: null, nodes: [{ ...write, status, presentation }] }
      await nextTick()
      assertOneHeading()
      expect(heading.textContent?.trim()).toBe(status === 'completed' ? '创建文件 · report.md' : '正在写入文件 · report.md')
    }
    turn.value = { ...turn.value, status: 'completed', completedAt: '2026-09-09T00:00:10Z' }
    await nextTick()
    const toggle = root.querySelector<HTMLButtonElement>('.buddy-chat-agent-turn__process-toggle')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(root.querySelector('.buddy-chat-run-activity')).toBeNull()
    toggle.click()
    await nextTick()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(root.querySelector('.buddy-chat-activity-group__header')).toBe(heading)
    heading.click()
    await nextTick()
    expect(root.querySelector('[data-tool-detail-id="write"]')).not.toBeNull()
  })

  it('shows live tool progress in the collapsed group header without rendering child rows below', async () => {
    const history = readTool('prior', 'completed')
    const input: ChatAgentToolNode = {
      id: 'tool:draft',
      kind: 'tool',
      toolCallId: 'draft',
      toolName: 'write',
      progressPlacement: 'inline',
      status: 'tool_input_generating',
      toolInput: { toolCallId: 'draft', argumentChars: 6 },
      isError: false,
      description: null,
      presentation: { card: 'generic', description: null, argumentNames: [], output: null, truncated: false },
    }
    const { root, turn, stopping } = mountTurn([history, input])
    const groupHeader = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    expect(groupHeader.getAttribute('aria-expanded')).toBe('false')
    expect(root.querySelector('.buddy-chat-activity-group__content')).toBeNull()
    expect(root.querySelector('[data-tool-call-id]')).toBeNull()
    expect(groupHeader.textContent).not.toContain('待调用')
    expect(groupHeader.textContent).not.toContain('创建')
    expect(groupHeader.textContent).toContain('写入文件')
    expect(groupHeader.textContent).not.toContain('字符')
    const update = async (node: ChatAgentToolNode) => {
      turn.value = { ...turn.value, nodes: [history, node], progress: node.toolInput ? { phase: node.status === 'tool_input_ready' ? 'tool_input_ready' : 'tool_input_generating', toolName: 'write', toolInput: node.toolInput } : null }
      await nextTick()
      expect(root.querySelector('.buddy-chat-activity-group__content')).toBeNull()
      expect(root.querySelector('[data-tool-call-id]')).toBeNull()
    }
    const ready = { ...input, status: 'tool_input_ready' as const, toolInput: { toolCallId: 'draft', target: 'docs/new.md', argumentChars: 1234 } }
    await update(ready)
    expect(groupHeader.textContent).toContain('new.md')
    expect(groupHeader.textContent).not.toContain('1,234 字符')
    const footer = root.querySelector('.buddy-chat-run-activity')!
    expect(footer.textContent).toMatch(/待执行\s*已用/)
    expect(footer.textContent).not.toMatch(/docs\/new\.md|字符/)
    stopping.value = true
    await nextTick()
    expect(root.querySelector('.buddy-chat-run-activity')?.textContent).toContain('正在停止')
    stopping.value = false
    await update({ ...input, status: 'preparing', toolInput: undefined, presentation: { card: 'diff', operation: 'created', path: 'docs/new.md', firstChangedLine: null, diff: null, description: null, output: null, truncated: false } })
    expect(groupHeader.textContent).toContain('new.md')
    expect(groupHeader.textContent).not.toContain('字符')

    groupHeader.click()
    await nextTick()
    const expandedRow = root.querySelector<HTMLElement>('[data-tool-call-id="draft"]')!
    expect(expandedRow.textContent).toContain('new.md')
    expect(expandedRow.textContent).toContain('docs/')
    expect(expandedRow.textContent).toContain('准备执行')
    groupHeader.click()
    await vi.waitFor(() => expect(root.querySelector('[data-tool-call-id="draft"]')).toBeNull())

    const next = { ...input, id: 'tool:next', toolCallId: 'next', toolInput: { toolCallId: 'next', target: 'src/Next.vue', argumentChars: 32 } }
    turn.value = { ...turn.value, nodes: [history, ready, next] }
    await nextTick()
    expect(groupHeader.textContent).not.toContain('待调用')
    expect(groupHeader.textContent).toContain('Next.vue')
    expect(root.querySelector('[data-tool-call-id]')).toBeNull()
    const done = { ...next, toolInput: undefined, status: 'completed' as const }
    turn.value = { ...turn.value, nodes: [history, { ...ready, status: 'completed', toolInput: undefined }, done], progress: { phase: 'model_requesting', toolName: null } }
    await nextTick()
    expect(root.querySelector('.buddy-chat-tool')).toBeNull()
    expect(groupHeader.textContent).not.toContain('docs/new.md')
    expect(footer.textContent).toContain('等待模型响应')
    groupHeader.click()
    await nextTick()
    expect(root.querySelectorAll('.buddy-chat-tool.is-completed')).toHaveLength(3)
    expect(root.querySelector('[data-tool-call-id="next"]')?.textContent).not.toContain('32 字符')
  })

  it('keeps a collapsed summary to one header line with live tool detail until expanded', async () => {
    const edit: ChatAgentToolNode = {
      ...readTool('edit', 'completed'),
      toolName: 'edit',
      progressPlacement: 'inline',
      presentation: { card: 'diff', operation: 'edited', path: 'src/Row.vue', firstChangedLine: 1, diff: '+1 value', description: null, output: null, truncated: false },
    }
    const thought: ChatAgentTurnNode = { id: 'check', kind: 'reasoning', messageId: 'reply', contentIndex: 0, status: 'running', text: 'Check the changes' }
    const command = (id: string, status: ChatAgentToolNode['status']): ChatAgentToolNode => ({
      ...readTool(id, status),
      toolName: 'bash',
      presentation: { card: 'terminal', command: `pnpm ${id}`, cwd: '.', description: null, output: null, exitCode: null, signal: null, truncated: false },
    })
    const prior = readTool('prior', 'completed')
    const history = [prior, edit]
    const { root, turn } = mountTurn([prior, { ...edit, status: 'running' }])
    const header = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    const visibleTools = () => [...root.querySelectorAll<HTMLElement>('[data-tool-call-id]')].map(row => row.dataset.toolCallId)
    const expectCollapsedSingleLine = () => {
      expect(header.getAttribute('aria-expanded')).toBe('false')
      expect(visibleTools()).toEqual([])
      expect(root.querySelector('.buddy-chat-activity-group__content')).toBeNull()
    }
    expectCollapsedSingleLine()
    expect(header.textContent).toContain('Row.vue')

    turn.value = { ...turn.value, nodes: [...history, thought] }
    await nextTick()
    expectCollapsedSingleLine()
    expect(header.textContent).toContain('思考')
    expect(root.querySelector('.buddy-chat-reasoning-entry__header')).toBeNull()
    expect(root.querySelector('.buddy-chat-run-activity')?.textContent).toContain('正在思考')

    header.click()
    await nextTick()
    expect(root.querySelector('.buddy-chat-reasoning-entry__header')?.textContent).toBe('正在思考')
    header.click()
    await vi.waitFor(() => expect(root.querySelector('.buddy-chat-reasoning-entry__header')).toBeNull())
    expectCollapsedSingleLine()

    const steps: ChatAgentTurnNode[] = [...history, { ...thought, status: 'completed' }]
    const checks = [...steps, command('test', 'running')]
    turn.value = { ...turn.value, nodes: [...checks, command('lint', 'running')] }
    await nextTick()
    expectCollapsedSingleLine()
    expect(header.textContent?.trim()).toContain('运行命令')

    turn.value = { ...turn.value, nodes: [...checks, command('lint', 'completed')] }
    await nextTick()
    expectCollapsedSingleLine()
    expect(header.textContent?.trim()).toContain('运行命令')
    expect(header.textContent).not.toContain('pnpm lint')

    turn.value = { ...turn.value, nodes: [...steps, command('test', 'completed'), command('lint', 'completed')], progress: { phase: 'model_requesting', toolName: null } }
    await nextTick()
    expectCollapsedSingleLine()
    expect(header.textContent).not.toContain('pnpm test')

    header.click()
    await nextTick()
    expect(visibleTools()).toEqual(['prior', 'edit', 'test', 'lint'])
  })

  it('stops a closed group header from spinning when newer text appears below while keeping member running state visible on expand', async () => {
    const command = (id: string, status: ChatAgentToolNode['status']): ChatAgentToolNode => ({
      ...readTool(id, status),
      toolName: 'bash',
      presentation: { card: 'terminal', command: `pnpm ${id}`, cwd: '.', description: null, output: null, exitCode: null, signal: null, truncated: false },
    })
    const { root, turn } = mountTurn([command('unit', 'running'), command('build', 'completed')])
    const header = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(header.querySelector('.buddy-chat-activity-spinner')).not.toBeNull()
    expect(header.textContent?.trim()).toContain('运行命令')

    const narration: ChatAgentTurnNode = { id: 'narration', kind: 'text', messageId: 'progress', phase: 'commentary', text: '第一批命令核对完毕，下面继续处理剩余文件。' }
    turn.value = { ...turn.value, nodes: [...turn.value.nodes, narration] }
    await nextTick()

    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(header.textContent?.trim()).toBe('运行 2 条命令')
    expect(header.querySelector('.buddy-chat-activity-spinner')).toBeNull()
    expect(header.querySelector('.buddy-shimmer-text--continuous')).toBeNull()
    expect(header.closest('.buddy-chat-activity-group')?.classList.contains('is-active')).toBe(false)
    expect(root.textContent).toContain('第一批命令核对完毕')

    header.click()
    await nextTick()
    const runningRow = root.querySelector<HTMLElement>('[data-tool-call-id="unit"]')!
    expect(runningRow.textContent).toContain('运行中')
    expect(runningRow.querySelector('.buddy-chat-activity-spinner')).not.toBeNull()

    header.click()
    await vi.waitFor(() => expect(root.querySelector('[data-tool-call-id="unit"]')).toBeNull())
    expect(header.querySelector('.buddy-chat-activity-spinner')).toBeNull()

    turn.value = { ...turn.value, nodes: [...turn.value.nodes, command('lint', 'completed'), command('next', 'running')] }
    await nextTick()
    const headers = root.querySelectorAll<HTMLButtonElement>('.buddy-chat-activity-group__header')
    expect(headers).toHaveLength(2)
    expect(headers[0]!.textContent).not.toContain('pnpm next')
    expect(headers[0]!.querySelector('.buddy-chat-activity-spinner')).toBeNull()
    expect(headers[1]!.querySelector('.buddy-chat-activity-spinner')).not.toBeNull()
    expect(headers[1]!.textContent?.trim()).toContain('运行命令')
  })

  it('uses shared grouping, issue navigation and retained details for an independent action and built-in tool', async () => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => {}, configurable: true, writable: true })
    cleanups.push(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    })
    const action = projectExtensionActionTool({ kind: 'extension-action', id: 'naming', conversationId: 'conversation', branchId: 'branch', sourceMessageId: 'question', extensionId: 'tests.title', extensionName: 'Title', actionId: 'tests.title.generate', title: '重新生成标题', trigger: 'task:input:committed', status: 'running', message: '正在生成', createdAt: '2026-09-09T00:00:01Z', completedAt: null })
    const { root, turn, developerToolsEnabled } = mountTurn([action])
    developerToolsEnabled.value = true
    expect(root.querySelector('.buddy-chat-activity-group__header')?.textContent).toContain('重新生成标题')
    turn.value = { ...turn.value, nodes: [action, readTool('read', 'completed')] }
    await nextTick()
    const group = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    expect(group.textContent).toContain('重新生成标题')
    turn.value = { ...turn.value, nodes: [{ ...action, status: 'failed', isError: true, presentation: { card: 'generic', argumentNames: [], description: null, output: '模型不可用', truncated: false } }, turn.value.nodes[1]!] }
    await nextTick()
    root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__issues')!.click()
    await nextTick()
    await nextTick()
    const tool = root.querySelector<HTMLButtonElement>('[data-action-id="naming"] button')!
    expect(tool.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(tool)
    expect(root.querySelector('[data-action-detail-id="naming"]')?.textContent).toContain('模型不可用')
    group.click()
    await nextTick()
    await vi.waitFor(() => expect(root.querySelector('[data-action-detail-id="naming"]')).toBeNull())
    group.click()
    await nextTick()
    expect(root.querySelector('[data-action-detail-id="naming"]')?.textContent).toContain('模型不可用')
  })

  it('keeps a single tool and its open output stable while model progress runs independently', async () => {
    vi.useFakeTimers()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => {}, configurable: true, writable: true })
    cleanups.push(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    })
    const node: ChatAgentToolNode = { ...readTool('output', 'running'), toolName: 'lexora_output_present', presentation: { card: 'generic', argumentNames: ['paths'], description: null, output: 'Presented output', truncated: false } }
    const { root, turn } = mountTurn([node])
    expect(root.querySelector('.buddy-chat-run-activity')).not.toBeNull()
    const header = await expandProcess(root)
    expect(root.querySelector('.buddy-chat-tool__header')).toBeNull()
    expect(header.textContent).toContain('展示产物')
    expect(header.textContent).not.toContain('paths')
    const details = root.querySelector('.buddy-chat-tool-details')
    expect(details?.textContent).toContain('Presented output')
    for (const [phase, label] of [['model_requesting', '等待模型响应'], ['model_streaming', '正在处理'], ['model_responding', '正在回复']] as const) {
      turn.value = { ...turn.value, nodes: [{ ...node, status: 'completed' }], progress: { phase, toolName: null } }
      await nextTick()
      await vi.advanceTimersByTimeAsync(700)
      expect(root.querySelector('.buddy-chat-activity-group__header')).toBe(header)
      expect(header.textContent?.trim()).toBe('展示产物')
      expect(header.getAttribute('aria-expanded')).toBe('true')
      expect(root.querySelector('.buddy-chat-tool-details')).toBe(details)
      expect(root.querySelector('.buddy-chat-run-activity .buddy-chat-activity-status__label')?.textContent).toContain(label)
    }
    turn.value = { ...turn.value, finalMessageId: 'answer' }
    await nextTick()
    expect(root.querySelector('.buddy-chat-activity-group__header')).toBe(header)
    turn.value = { ...turn.value, status: 'completed', completedAt: '2026-09-09T00:00:10Z', progress: null }
    await nextTick()
    expect(root.querySelector('.buddy-chat-run-activity')).toBeNull()
    expect(root.querySelector('.buddy-chat-tool-details')).toBe(details)
  })

  it('collapses the complete process when a turn completes and keeps it visible while running', async () => {
    const { root, turn } = mountTurn([
      { id: 'thought', contentIndex: 0, kind: 'reasoning', messageId: 'reply', status: 'completed', text: 'Reviewing the task' },
      readTool('one', 'completed'),
      { id: 'commentary', kind: 'text', messageId: 'commentary', text: 'I have finished checking.' },
    ], 'running', true)
    const toggle = root.querySelector<HTMLButtonElement>('.buddy-chat-agent-turn__process-toggle')!
    const content = root.querySelector<HTMLElement>('.buddy-chat-agent-turn__process-content')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.disabled).toBe(false)
    expect(content.style.display).not.toBe('none')

    turn.value = { ...turn.value, status: 'completed', completedAt: '2026-09-09T00:00:10Z' }
    await nextTick()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.disabled).toBe(false)
    expect(content.style.display).toBe('none')

    toggle.click()
    await nextTick()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(content.style.display).not.toBe('none')
    expect(root.textContent).toContain('I have finished checking.')
  })

  it('finishes a mixed group without borrowing progress from waiting tools or the model', async () => {
    const first = readTool('one', 'running')
    const second = readTool('two', 'completed')
    const { root, turn } = mountTurn([{ id: 'thought', contentIndex: 0, kind: 'reasoning', messageId: 'reply', status: 'completed', text: 'Checking output' }, first, second])
    expect(root.querySelector('.buddy-chat-run-activity')).not.toBeNull()
    const header = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    expect(header.textContent).toContain('读取文件 · Row.vue')
    expect(root.querySelector('[data-tool-call-id]')).toBeNull()
    expect(header.getAttribute('aria-label')).toContain('运行中')
    expect(header.querySelector('.buddy-chat-activity-spinner')).not.toBeNull()
    header.click()
    await nextTick()
    expect(header.textContent?.trim()).toBe('思考 · 读取 1 个文件')
    expect(header.querySelector('.buddy-chat-activity-spinner')).toBeNull()
    expect(header.querySelector('.buddy-shimmer-text--continuous')).not.toBeNull()
    expect(root.querySelector('[data-tool-call-id="one"] .buddy-chat-activity-spinner')).not.toBeNull()
    turn.value = { ...turn.value, nodes: [turn.value.nodes[0]!, { ...first, status: 'completed' }, second], progress: { phase: 'model_requesting', toolName: null } }
    await nextTick()
    expect(header.textContent?.trim()).toBe('思考 · 读取 1 个文件')
    expect(root.querySelector('.buddy-chat-activity-group.is-active')).toBeNull()
    expect(root.querySelector('.buddy-chat-run-activity .buddy-chat-activity-status__label')?.textContent).toContain('等待模型响应')
    expect(header.getAttribute('aria-expanded')).toBe('true')
    turn.value = { ...turn.value, nodes: [...turn.value.nodes, readTool('three', 'awaiting_approval')], progress: { phase: 'awaiting_approval', toolName: 'read' } }
    await nextTick()
    expect(root.querySelector('.buddy-chat-run-activity')).not.toBeNull()
    expect(root.querySelector('.buddy-chat-tool.is-awaiting_approval')?.textContent).toContain('等待批准')
    expect(root.querySelector('.buddy-chat-activity-group .buddy-chat-activity-spinner')).toBeNull()
    header.click()
    await nextTick()
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(header.querySelector('.buddy-chat-activity-spinner')).toBeNull()
    expect(header.querySelector('.buddy-shimmer-text--continuous')).toBeNull()
  })

  it('mounts expensive details only on request, keeps manual state through completion and group collapse', async () => {
    const node = readTool('one', 'running')
    const { root, turn } = mountTurn([{ id: 'thought', contentIndex: 0, kind: 'reasoning', messageId: 'reply', status: 'completed', text: '**A thought**' }, node])
    const group = () => root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    expect(root.querySelector('.buddy-chat-tool')).toBeNull()
    expect(root.querySelector('.buddy-chat-tool-details')).toBeNull()
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBeNull()
    group().click()
    await nextTick()
    expect(root.querySelector('.buddy-chat-tool')).not.toBeNull()
    expect(root.querySelector('.buddy-chat-tool-details')).toBeNull()
    root.querySelector<HTMLButtonElement>('.buddy-chat-tool__header')!.click()
    await nextTick()
    const toolElement = root.querySelector('.buddy-chat-tool')
    const details = root.querySelector('.buddy-chat-tool-details')
    expect(details?.textContent).toContain('x'.repeat(100))
    turn.value = { ...turn.value, completedAt: '2026-09-09T00:00:10Z', status: 'completed', nodes: [turn.value.nodes[0]!, { ...node, status: 'completed' }] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-tool')).toBe(toolElement)
    expect(root.querySelector('.buddy-chat-tool-details')).toBe(details)
    expect(group().getAttribute('aria-expanded')).toBe('true')
    group().click()
    await nextTick()
    await vi.waitFor(() => expect(root.querySelector('.buddy-chat-tool-details')).toBeNull())
    group().click()
    await nextTick()
    expect(root.querySelector('.buddy-chat-tool__header')?.getAttribute('aria-expanded')).toBe('true')
    expect(root.querySelector('.buddy-chat-tool-details')).not.toBeNull()
  })

  it('retains one open reasoning row while adjacent blocks stream, settle and are followed by tools', async () => {
    const title = 'Investigating image upload naming'
    const thought: ChatAgentTurnNode = { id: 'thought', contentIndex: 0, kind: 'reasoning', messageId: 'reply', status: 'completed', text: `**${title}**` }
    const { root, turn } = mountTurn([thought])
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBeNull()
    const group = await expandProcess(root)
    const body = root.querySelector('.buddy-chat-reasoning-entry__body')
    expect(root.querySelector('.buddy-chat-reasoning-entry__header')).toBeNull()
    expect(group.textContent?.trim()).toBe('思考')
    expect(root.textContent?.split(title)).toHaveLength(2)
    expect(body?.textContent?.trim()).toBe(title)
    const following: ChatAgentTurnNode = { ...thought, id: 'following', contentIndex: 1, status: 'running', text: 'Check the extension' }
    turn.value = { ...turn.value, nodes: [thought, following] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-activity-group__header')).toBe(group)
    expect(root.querySelector('.buddy-chat-reasoning-entry__header')).toBeNull()
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBe(body)
    expect(body?.textContent).toContain('Check the extension')
    expect(group.textContent).toContain('正在思考')
    const settled: ChatAgentTurnNode[] = [thought, { ...following, status: 'completed', text: 'Check the extension and format' }]
    turn.value = { ...turn.value, nodes: settled }
    await nextTick()
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBe(body)
    expect(body?.textContent).toContain('Check the extension and format')
    expect(group.textContent?.trim()).toBe('思考')
    turn.value = { ...turn.value, nodes: [...settled, readTool('one', 'running')] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBe(body)
    expect(root.textContent?.split(title)).toHaveLength(2)
    expect(root.querySelector('.buddy-chat-tool-details')).toBeNull()
  })

  it('keeps a manually closed reasoning row closed as more blocks arrive and interruption settles it', async () => {
    const thought: ChatAgentTurnNode = { id: 'thought', contentIndex: 0, kind: 'reasoning', messageId: 'reply', status: 'completed', text: 'First thought' }
    const { root, turn } = mountTurn([thought])
    const header = await expandProcess(root)
    header.click()
    await nextTick()
    const following: ChatAgentTurnNode[] = Array.from({ length: 9 }, (_, index) => ({ ...thought, id: `following:${index}`, contentIndex: index + 1, text: `Thought ${index}` }))
    turn.value = { ...turn.value, nodes: [thought, ...following, { ...thought, id: 'active', contentIndex: 10, status: 'running', text: '' }] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-activity-group__header')).toBe(header)
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(header.textContent).toContain('正在思考')
    expect(root.querySelector('.buddy-chat-reasoning-entry__header')).toBeNull()
    expect(root.querySelector('.buddy-chat-activity-group__collapse')).toBeNull()
    turn.value = { ...turn.value, status: 'cancelled', nodes: [thought, ...following, { ...thought, id: 'active', contentIndex: 10, status: 'interrupted', text: 'Partial thought' }] }
    await nextTick()
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(header.textContent).toContain('已中断')
    await vi.waitFor(() => expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBeNull())
    header.click()
    await nextTick()
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')?.textContent).toContain('Partial thought')
  })

  it.each(['reasoning', 'tool'] as const)('preserves a manually closed %s when the next tool forms a group', async (kind) => {
    const node: ChatAgentTurnNode = kind === 'reasoning'
      ? { id: 'thought', contentIndex: 0, kind, messageId: 'reply', status: 'running', text: 'Checking the layout' }
      : readTool('one', 'running')
    const { root, turn } = mountTurn([node])
    const header = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    header.click()
    await nextTick()
    header.click()
    await nextTick()
    expect(header.getAttribute('aria-expanded')).toBe('false')
    turn.value = { ...turn.value, nodes: [node, readTool('next', 'running')] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-activity-group__header')?.getAttribute('aria-expanded')).toBe('false')
  })

  it('discloses long untitled thoughts independently and retains the reader choice through group changes', async () => {
    const text = `The beginning\n\n${'Reasoning detail. '.repeat(5_000)}\n\nThe end`
    const thought: ChatAgentTurnNode = { id: 'long-thought', contentIndex: 0, kind: 'reasoning', messageId: 'reply', status: 'completed', text }
    const interrupted: ChatAgentTurnNode = { id: 'interrupted-thought', contentIndex: 0, kind: 'reasoning', messageId: 'reply', status: 'interrupted', text: 'Partial reasoning' }
    const { root, turn } = mountTurn([thought, readTool('one', 'completed'), interrupted], 'completed')
    const group = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    group.click()
    await nextTick()
    const headings = () => [...root.querySelectorAll<HTMLButtonElement>('.buddy-chat-reasoning-entry__header')]
    expect(headings().map(header => header.textContent)).toEqual(['思考', '思考已中断'])
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBeNull()
    headings()[0]!.click()
    await nextTick()
    const body = root.querySelector('.buddy-chat-reasoning-entry__body')!
    expect(body.textContent?.startsWith('The beginning')).toBe(true)
    expect(body.textContent?.trimEnd().endsWith('The end')).toBe(true)
    expect(body.textContent?.match(/Reasoning detail\./g)).toHaveLength(5_000)
    group.click()
    await nextTick()
    await vi.waitFor(() => expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBeNull())
    group.click()
    await nextTick()
    expect(headings().map(header => header.getAttribute('aria-expanded'))).toEqual(['true', 'false'])
    headings()[0]!.scrollIntoView = () => {}
    root.querySelector<HTMLButtonElement>('.buddy-chat-reasoning-entry__collapse')!.click()
    await nextTick()
    expect(document.activeElement).toBe(headings()[0])
    turn.value = { ...turn.value, nodes: [...turn.value.nodes, readTool('two', 'completed')] }
    await nextTick()
    expect(headings().map(header => header.getAttribute('aria-expanded'))).toEqual(['false', 'false'])
    await vi.waitFor(() => expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBeNull())
  })

  it('renders process narration as safe Markdown', async () => {
    const text = [
      '**Review complete** with `inline code`.',
      '',
      '- First finding',
      '- Second finding',
      '',
      '```ts',
      'const healthy = true',
      '```',
      '',
      '<img src="https://example.test/diagram.png" alt="Diagram">',
    ].join('\n')
    const { root } = mountTurn([{ id: 'narration', kind: 'text', messageId: 'narration', text }], 'completed')
    const body = root.querySelector('.buddy-chat-narration-body')!

    expect(body.querySelector('strong')?.textContent).toBe('Review complete')
    expect(body.querySelector(':not(pre) > code')?.textContent).toBe('inline code')
    expect([...body.querySelectorAll('li')].map(item => item.textContent)).toEqual(['First finding', 'Second finding'])
    expect(body.querySelector('pre code')?.textContent).toContain('const healthy = true')
    const diagram = () => body.querySelector('img[src="https://example.test/diagram.png"]')
    await vi.waitFor(() => expect(diagram()).not.toBeNull())
    expect(diagram()?.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('groups a single finished tool and retains its open output when a group forms', async () => {
    const node = readTool('one', 'completed')
    const { root, turn } = mountTurn([node], 'completed')
    const header = await expandProcess(root)
    expect(root.querySelector('.buddy-chat-tool__header')).toBeNull()
    const details = root.querySelector('.buddy-chat-tool-details')
    expect(details).not.toBeNull()
    turn.value = { ...turn.value, nodes: [node, readTool('two', 'completed')] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-activity-group__header')).toBe(header)
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(root.querySelector('.buddy-chat-tool-details')).toBe(details)
    expect(root.querySelectorAll('.buddy-chat-tool-details')).toHaveLength(1)
  })

  it('compacts consecutive reads while retaining each call, keyboard labels and open output', async () => {
    const nodes = [readTool('one', 'completed'), readTool('two', 'completed'), readTool('three', 'awaiting_approval')]
    const { root, turn } = mountTurn(nodes)
    root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!.click()
    await nextTick()
    const first = root.querySelector('[data-tool-call-id="one"]')!
    const second = root.querySelector('[data-tool-call-id="two"]')!
    expect(root.querySelectorAll('.is-compact-continuation')).toHaveLength(1)
    expect(second.querySelector('button')?.getAttribute('aria-label')).toContain('读取文件 · src/Row.vue')
    second.querySelector('button')!.click()
    await nextTick()
    const output = root.querySelector('[data-tool-detail-id="two"]')
    expect(output).not.toBeNull()
    expect(root.querySelectorAll('.is-compact-continuation')).toHaveLength(1)
    expect(second.compareDocumentPosition(output!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    turn.value = { ...turn.value, nodes: [...nodes, readTool('four', 'completed')] }
    await nextTick()
    expect(root.querySelector('[data-tool-call-id="one"]')).toBe(first)
    expect(root.querySelector('[data-tool-call-id="two"]')).toBe(second)
    expect(root.querySelector('[data-tool-detail-id="two"]')).toBe(output)
    expect(root.querySelector('[data-tool-call-id="three"]')?.classList.contains('is-awaiting_approval')).toBe(true)
  })

  it('cycles issues from a collapsed group and focuses denied tools even when no details are available', async () => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => {}, configurable: true, writable: true })
    cleanups.push(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    })
    const { root, developerToolsEnabled } = mountTurn([readTool('failed', 'failed'), readTool('ok', 'completed'), readTool('denied', 'denied')])
    expect(root.querySelector('.buddy-chat-activity-group__issues')).toBeNull()
    developerToolsEnabled.value = true
    await nextTick()
    const issue = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__issues')!
    expect(issue.textContent).toContain('2 项异常')
    expect(root.querySelector('.buddy-chat-tool-details')).toBeNull()
    issue.click()
    await nextTick()
    await nextTick()
    expect(root.querySelector('.buddy-chat-activity-group__header')?.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(root.querySelector('[data-tool-call-id="failed"] button'))
    const details = root.querySelector('[data-tool-detail-id="failed"]')
    expect(details?.textContent).toContain('x'.repeat(100))
    expect(details?.querySelector('.buddy-chat-tool-read__numbers')).toBeNull()
    issue.click()
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(root.querySelector('[data-tool-call-id="denied"]'))
    expect(root.querySelector('[data-tool-detail-id="denied"]')).toBeNull()
    expect(root.querySelector('.is-highlighted')?.getAttribute('data-tool-call-id')).toBe('denied')
    issue.click()
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(root.querySelector('[data-tool-call-id="failed"] button'))
    expect(root.querySelector('[data-tool-detail-id="failed"]')).toBe(details)
    expect(root.querySelector('button button')).toBeNull()
  })

  it('keeps hundreds of historical headers and an open read stable through streaming and completion', async () => {
    const history = Array.from({ length: 500 }, (_, index) => readTool(`history-${index}`, 'completed'))
    const current = readTool('stream', 'running')
    const { root, turn } = mountTurn([...history, current])
    root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!.click()
    await nextTick()
    expect(root.querySelector('.buddy-chat-tool-details')).toBeNull()
    const headers = [...root.querySelectorAll<HTMLButtonElement>('.buddy-chat-tool__header')]
    headers[250]!.click()
    await nextTick()
    const details = root.querySelector('[data-tool-detail-id="history-250"]')
    expect(details?.querySelectorAll('pre')).toHaveLength(2)
    for (let index = 0; index < 10; index++) {
      turn.value = { ...turn.value, nodes: [...history, { ...current, presentation: { ...current.presentation, output: `delta-${index}` } }] }
      await nextTick()
      expect([...root.querySelectorAll('.buddy-chat-tool__header')]).toEqual(headers)
      expect(root.querySelectorAll('.buddy-chat-tool-details')).toHaveLength(1)
      expect(root.querySelector('[data-tool-detail-id="history-250"]')).toBe(details)
    }
    turn.value = { ...turn.value, nodes: [...history, { ...current, status: 'completed' }] }
    await nextTick()
    expect([...root.querySelectorAll('.buddy-chat-tool__header')]).toEqual(headers)
    expect(root.querySelector('[data-tool-detail-id="history-250"]')).toBe(details)
    expect(root.querySelectorAll('.is-compact-continuation')).toHaveLength(500)
  })

  it('collapses a long group from its footer and returns keyboard focus to its header', async () => {
    const { root } = mountTurn(Array.from({ length: 12 }, (_, index) => readTool(String(index), 'completed')))
    const header = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    header.scrollIntoView = () => {}
    header.click()
    await nextTick()
    root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__collapse')!.click()
    await nextTick()
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(header)
    await vi.waitFor(() => expect(root.querySelector('.buddy-chat-tool')).toBeNull())
  })

  it('discloses web sources through the host without rendering model output; keeps legacy text separate', async () => {
    const base = { card: 'web', operation: 'search', target: 'topic', provider: 'google', description: null, truncated: false, output: null } as const
    const url = 'https://docs.example.com/start'
    const search: ChatAgentToolNode = {
      ...readTool('search', 'completed'),
      toolName: 'lexora_web_search',
      presentation: { ...base, truncated: true, output: 'hidden model JSON', result: { partial: false, items: [{
        operation: 'search',
        ok: true,
        query: 'topic',
        provider: 'google',
        quality: 'strong',
        attempted: [{ provider: 'official', code: null, quality: 'weak', reason: 'navigation' }, { provider: 'bing', code: 'WEB_TIMEOUT' }],
        sourcesTruncated: true,
        sources: [{ url, title: 'Guide', snippet: 'Introduction' }],
      }] } },
    }
    const excerpt = '<a href="https://other.example.org">Click here</a> [Go](https://other.example.org)'
    const page = { operation: 'fetch', ok: true, title: 'Guide', url, mode: 'snapshot', provider: 'local', acquisitionIncomplete: true, outputTruncated: true } as const
    const fetch: ChatAgentToolNode = {
      ...readTool('snapshot', 'completed'),
      toolName: 'lexora_web_fetch',
      presentation: {
        ...base,
        operation: 'fetch',
        target: 'doc:1 · src:2 · src:3',
        result: { partial: true, items: [
          { ...page, sectionCount: 2, excerpt },
          { ...page, url: 'https://example.org/', found: false },
          { ...page, ok: false, title: 'src:3', url: null, mode: 'render', code: 'WEB_NETWORK_ERROR' },
        ] },
      },
    }
    const legacy: ChatAgentToolNode = { ...readTool('legacy', 'completed'), toolName: search.toolName, presentation: { ...base, output: '<a href="javascript:alert(1)">old text</a>' } }
    const { root, links, developerToolsEnabled } = mountTurn([search, fetch, legacy])
    developerToolsEnabled.value = true
    root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!.click()
    await nextTick()
    const button = (id: string) => root.querySelector<HTMLButtonElement>(`[data-tool-call-id="${id}"] button`)!
    expect(button('search').getAttribute('aria-label')).toBe('搜索网页 · topic')
    expect(button('search').querySelector('.buddy-chat-tool__status')).toBeNull()
    expect(root.querySelector('.buddy-chat-activity-group__issues')?.textContent).toContain('1 项异常')
    expect(root.querySelector('a')).toBeNull()
    button('search').click()
    await nextTick()
    const details = root.querySelector('[data-tool-detail-id="search"]')!
    expect(details.textContent).toMatch(/Guide.*docs\.example\.com.*Introduction/)
    expect(details.textContent).not.toContain('hidden model JSON')
    expect(details.textContent).not.toMatch(/站点检索|弱候选|bing|google|超时/)
    expect(details.textContent).not.toMatch(/已核实|已验证|strong/)
    expect(details.textContent?.match(/仅展示部分结果/g)).toHaveLength(1)
    expect(links).toEqual([])
    details.querySelector('a')!.click()
    expect(links).toEqual([url])
    button('snapshot').click()
    await nextTick()
    expect(button('snapshot').getAttribute('aria-label')).toBe('读取网页 · Guide · docs.example.com, example.org · 部分失败')
    const snapshot = root.querySelector('[data-tool-detail-id="snapshot"]')!
    expect(snapshot.textContent).toContain('仅获取部分内容')
    expect(snapshot.textContent).not.toMatch(/已读快照|目录 2 节|输出已截断|网页摘录|WEB_NETWORK_ERROR|local/)
    expect(snapshot.textContent).toContain('未找到匹配内容')
    expect(snapshot.textContent).toContain('网络连接失败')
    expect(snapshot.querySelector('blockquote')?.textContent).toContain(excerpt)
    expect(snapshot.querySelector('blockquote a')).toBeNull()
    expect(root.textContent).not.toMatch(/src:|doc:/)
    button('legacy').click()
    await nextTick()
    expect(root.querySelector('[data-tool-detail-id="legacy"] pre')?.textContent).toContain('old text')
    expect(root.querySelector('[data-tool-detail-id="legacy"] a')).toBeNull()
  })

  it('distinguishes a selected weak candidate, a missed fragment with readable text, and fetch failures', async () => {
    const base = { card: 'web', target: 'example.org', provider: null, description: null, truncated: false, output: null } as const
    const url = 'https://example.org/#missing'
    const weak: ChatAgentToolNode = {
      ...readTool('weak', 'completed'),
      toolName: 'lexora_web_search',
      presentation: { ...base, operation: 'search', result: { partial: false, items: [{
        operation: 'search',
        ok: true,
        query: 'topic',
        provider: 'official',
        quality: 'weak',
        reason: 'repeated',
        attempted: [{ provider: 'google', code: null, quality: 'weak', reason: 'off_topic' }, { provider: 'bing', code: 'WEB_EMPTY_CONTENT' }],
        sources: [{ title: 'Guide', url }],
      }] } },
    }
    const page = { operation: 'fetch', provider: 'tavily', mode: 'remote', outputTruncated: false, acquisitionIncomplete: false } as const
    const fragment: ChatAgentToolNode = {
      ...readTool('fragment', 'completed'),
      toolName: 'lexora_web_fetch',
      presentation: { ...base, operation: 'fetch', result: { partial: false, items: [{
        ...page,
        ok: true,
        title: 'Guide',
        url,
        anchorFound: false,
        excerpt: 'Page introduction',
        attempted: [{ provider: 'local', code: 'WEB_EMPTY_CONTENT' }],
      }] } },
    }
    const codes = ['WEB_SECTION_INVALID', 'WEB_OFFSET_INVALID', 'WEB_PAGE_NOT_FOUND', 'WEB_PAGE_SHELL'] as const
    const failures: ChatAgentToolNode = {
      ...readTool('errors', 'failed'),
      toolName: 'lexora_web_fetch',
      presentation: { ...base, operation: 'fetch', result: { partial: false, items: codes.map(code => ({ ...page, ok: false, title: '', url: null, code })) } },
    }
    const { root, developerToolsEnabled } = mountTurn([weak, fragment, failures])
    developerToolsEnabled.value = true
    root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!.click()
    await nextTick()
    const button = (id: string) => root.querySelector<HTMLButtonElement>(`[data-tool-call-id="${id}"] button`)!
    expect(button('weak').querySelector('.buddy-chat-tool__status')).toBeNull()
    expect(root.querySelector('.buddy-chat-activity-group__issues')?.textContent).toContain('1 项异常')
    button('weak').click()
    await nextTick()
    const weakDetails = root.querySelector('[data-tool-detail-id="weak"]')!
    expect(weakDetails.textContent).toContain('搜索重复')
    expect(weakDetails.textContent).not.toMatch(/弱候选|站点检索|google|bing/)
    expect(button('fragment').getAttribute('aria-label')).toBe('读取网页 · Guide · example.org')
    button('fragment').click()
    await nextTick()
    const detail = root.querySelector('[data-tool-detail-id="fragment"]')!
    expect(detail.textContent).not.toMatch(/local|tavily|未获取到可读正文/)
    expect(detail.textContent).toContain('有 1 个指定片段未找到')
    expect(detail.textContent).not.toContain('未找到匹配内容')
    expect(detail.querySelector('blockquote')?.textContent).toContain('Page introduction')
    button('errors').click()
    await nextTick()
    const errors = root.querySelector('[data-tool-detail-id="errors"]')?.textContent
    expect(errors).not.toContain('WEB_')
    for (const label of ['章节无效', '续读位置无效', '找不到该网页', '仅加载了网页框架'])
      expect(errors).toContain(label)
  })

  it('groups fragments by page, deduplicates title-prefixed excerpts and keeps query variants and links distinct', async () => {
    const page = { operation: 'fetch', ok: true, title: 'Guide', mode: 'http', provider: 'local', acquisitionIncomplete: false, outputTruncated: false } as const
    const url = 'https://docs.example.org/article?v=1'
    const urls = [`${url}#start`, `${url}#missing`, `${url}#end`, 'https://docs.example.org/article?v=2']
    const { root } = mountTurn([{
      ...readTool('fragments', 'completed'),
      toolName: 'lexora_web_fetch',
      presentation: {
        card: 'web',
        operation: 'fetch',
        target: 'docs.example.org',
        provider: null,
        description: null,
        truncated: false,
        output: null,
        result: { partial: false, items: [
          { ...page, url: urls[0]!, excerpt: 'First', anchorFound: true },
          { ...page, url: urls[1]!, excerpt: '# Guide First', anchorFound: false },
          { ...page, url: urls[2]!, excerpt: 'Second', anchorFound: true },
          { ...page, title: 'Updates', url: urls[3]!, excerpt: 'First' },
        ] },
      },
    }])
    const header = await expandProcess(root)
    expect(header.getAttribute('aria-label')).toContain('Guide, Updates · docs.example.org')
    const detail = root.querySelector('[data-tool-detail-id="fragments"]')!
    expect([...detail.querySelectorAll('blockquote')].map(node => node.textContent)).toEqual(['First', 'Second', 'First'])
    expect([...detail.querySelectorAll('a')].map(node => node.href)).toEqual([urls[0], urls[2], urls[3]])
    expect(detail.textContent?.match(/Guide/g)).toHaveLength(1)
    expect(detail.textContent?.match(/有 1 个指定片段未找到/g)).toHaveLength(1)
  })

  it('shows three search sources initially without treating more available sources as an error', async () => {
    const sources = Array.from({ length: 5 }, (_, index) => ({ title: `Result ${index}`, url: `https://example.org/${index}` }))
    const { root } = mountTurn([{
      ...readTool('results', 'completed'),
      toolName: 'lexora_web_search',
      presentation: {
        card: 'web',
        operation: 'search',
        target: 'topic · example.org',
        provider: null,
        description: null,
        truncated: false,
        output: null,
        result: { partial: false, items: [{ operation: 'search', ok: true, query: 'topic', provider: 'google', sources }] },
      },
    }])
    const header = await expandProcess(root)
    expect(header.textContent).toContain('topic')
    expect(header.textContent).toContain('example.org')
    const detail = root.querySelector('[data-tool-detail-id="results"]')!
    const more = detail.querySelector('button')!
    expect(detail.querySelectorAll('a')).toHaveLength(3)
    expect(more.textContent).toContain('显示其余 2 条')
    more.click()
    await nextTick()
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(detail.querySelectorAll('a')).toHaveLength(5)
    more.click()
    await nextTick()
    expect(detail.querySelectorAll('a')).toHaveLength(3)
  })

  it('keeps details usable when a disclosure is reopened before its leave transition finishes', async () => {
    const { root } = mountTurn([readTool('one', 'completed'), readTool('two', 'completed')])
    const header = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    header.click()
    await nextTick()
    root.querySelector<HTMLButtonElement>('.buddy-chat-tool__header')!.click()
    await nextTick()
    header.click()
    await nextTick()
    header.click()
    await nextTick()
    await vi.waitFor(() => {
      expect(root.querySelectorAll('.buddy-chat-tool')).toHaveLength(2)
      expect(root.querySelectorAll('.buddy-chat-tool-details')).toHaveLength(1)
      expect(root.querySelector('.buddy-chat-activity-group__content')?.hasAttribute('inert')).toBe(false)
    })
    expect(root.querySelector('.buddy-chat-tool__header')?.getAttribute('aria-expanded')).toBe('true')
  })
})

describe('current status and historical activity', () => {
  it('keeps per-tool loading feedback when a preparing call becomes an expanded parallel group', async () => {
    const preparing = readTool('first', 'preparing')
    const parallel = readTool('second', 'running')
    const pending = readTool('pending', 'awaiting_approval')
    const failed = readTool('failed', 'failed')
    const { root, turn } = mountTurn([preparing])
    const header = await expandProcess(root)
    expect(header.getAttribute('aria-label')).toContain('准备')
    turn.value = { ...turn.value, nodes: [{ ...preparing, status: 'running' }, parallel, pending, failed] }
    await nextTick()
    const content = root.querySelector('.buddy-chat-activity-group__content')!
    expect(root.querySelector('.buddy-chat-activity-group__header')).toBe(header)
    const first = content.querySelector('[data-tool-call-id="first"]')!
    expect(first.querySelector('.buddy-chat-tool__status')?.textContent).toContain('运行中')
    expect(first.querySelector('.buddy-chat-tool__status .buddy-chat-activity-spinner')).not.toBeNull()
    expect(content.querySelector('[data-tool-call-id="second"] .buddy-chat-activity-spinner')).not.toBeNull()
    expect(content.querySelector('[data-tool-call-id="pending"] .buddy-chat-tool__status')?.textContent).toContain('等待批准')
    expect(content.querySelector('[data-tool-call-id="pending"] .buddy-chat-activity-spinner')).toBeNull()
    expect(content.querySelector('[data-tool-call-id="failed"] .buddy-chat-activity-spinner')).toBeNull()
    expect(content.querySelectorAll('.buddy-chat-activity-spinner')).toHaveLength(2)
    expect(content.querySelector('.buddy-shimmer-text--continuous')).toBeNull()
    turn.value = { ...turn.value, nodes: [{ ...preparing, status: 'completed' }, { ...parallel, status: 'cancelled' }, pending, failed] }
    await nextTick()
    expect(content.querySelector('.buddy-chat-activity-spinner')).toBeNull()
    expect(content.querySelector('[data-tool-call-id="first"]')).toBe(first)
  })

  it('keeps the accumulated header and open output while reasoning starts and finishes', async () => {
    const history = [readTool('one', 'completed'), readTool('two', 'completed')]
    const { root, turn } = mountTurn(history)
    const group = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    const icon = group.querySelector('.buddy-chat-activity-row__icon')
    expect(icon).not.toBeNull()
    group.click()
    await nextTick()
    root.querySelector<HTMLButtonElement>('.buddy-chat-tool__header')!.click()
    await nextTick()
    const output = root.querySelector('.buddy-chat-tool-details')
    const thought: ChatAgentTurnNode = { id: 'new-thought', kind: 'reasoning', messageId: 'reply', contentIndex: 0, status: 'running', text: '**Reviewing the results**' }
    turn.value = { ...turn.value, nodes: [...history, thought] }
    await nextTick()
    expect(group.textContent).toContain('思考 · 读取 1 个文件')
    expect(group.querySelector('.buddy-chat-activity-row__icon')).toBe(icon)
    expect(group.querySelector('.buddy-shimmer-text--continuous')).not.toBeNull()
    expect(group.getAttribute('aria-expanded')).toBe('true')
    expect(root.querySelector('.buddy-chat-tool-details')).toBe(output)
    expect(root.querySelector('.buddy-chat-activity-group .buddy-chat-reasoning-entry__body')).toBeNull()
    const status = root.querySelector('.buddy-chat-run-activity')!
    expect(status.textContent).toContain('正在思考')
    expect(status.textContent).not.toContain('Reviewing the results')
    expect(root.querySelector('.buddy-chat-reasoning-entry__header .buddy-chat-activity-spinner')).not.toBeNull()
    root.querySelector<HTMLButtonElement>('.buddy-chat-reasoning-entry__header')!.click()
    await nextTick()
    const body = root.querySelector('.buddy-chat-reasoning-entry__body')
    expect(body?.textContent).toContain('Reviewing the results')
    expect(root.querySelectorAll('.buddy-chat-reasoning-entry__body')).toHaveLength(1)
    turn.value = { ...turn.value, nodes: [...history, { ...thought, status: 'completed' }], progress: { phase: 'model_responding', toolName: null } }
    await nextTick()
    expect(status.textContent).toContain('正在回复')
    expect(group.textContent?.trim()).toBe('思考 · 读取 1 个文件')
    expect(group.querySelector('.buddy-chat-activity-row__icon')).toBe(icon)
    expect(group.querySelector('.buddy-shimmer-text--continuous')).toBeNull()
    expect(root.querySelector('.buddy-chat-reasoning-entry__header .buddy-chat-activity-spinner')).toBeNull()
    expect(root.querySelector('.buddy-chat-tool-details')).toBe(output)
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBe(body)
  })

  it('shows real empty thinking without empty details and retains the open body through interruption and grouping', async () => {
    const thought: ChatAgentTurnNode = { id: 'thought', kind: 'reasoning', messageId: 'reply', contentIndex: 0, status: 'running', text: '' }
    const { root, turn } = mountTurn([thought])
    const header = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
    expect(header.disabled).toBe(true)
    expect(header.textContent).toBe('正在思考')
    expect(header.querySelector('.buddy-chat-activity-spinner')).not.toBeNull()
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBeNull()
    turn.value = { ...turn.value, nodes: [{ ...thought, text: 'Checking the layout' }] }
    await nextTick()
    expect(header.disabled).toBe(false)
    header.click()
    await nextTick()
    const body = root.querySelector('.buddy-chat-reasoning-entry__body')
    expect(body?.textContent).toContain('Checking the layout')
    turn.value = { ...turn.value, nodes: [{ ...thought, text: 'Checking the layout\n\nMore detail' }, readTool('one', 'running')] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBe(body)
    expect(body?.textContent).toContain('More detail')
    expect(root.querySelector('.buddy-chat-activity-group__header')?.getAttribute('aria-expanded')).toBe('true')
    turn.value = { ...turn.value, status: 'cancelled', nodes: [{ ...thought, status: 'interrupted', text: 'Checking the layout\n\nMore detail' }, readTool('one', 'cancelled')] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-reasoning-entry__body')).toBe(body)
    expect(root.querySelector('.buddy-chat-reasoning-entry__header')?.textContent).toBe('思考已中断')
    expect(header.querySelector('.buddy-chat-activity-spinner')).toBeNull()
    expect(root.querySelector('.buddy-chat-run-activity')).toBeNull()
  })

  it('keeps compaction boundaries and changes its current state into a quiet history record', async () => {
    const history = [readTool('one', 'completed'), readTool('two', 'completed')]
    const { root, turn } = mountTurn(history)
    const group = root.querySelector('.buddy-chat-activity-group')
    const status = root.querySelector('.buddy-chat-run-activity')
    const compaction: ChatAgentTurnNode = { id: 'compact', kind: 'compaction', status: 'running', tokensBefore: null, estimatedTokensAfter: null }
    turn.value = { ...turn.value, nodes: [...history, compaction] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-compaction')).toBeNull()
    expect(root.querySelector('.buddy-chat-run-activity')).toBe(status)
    expect(status?.textContent).toContain('正在整理上下文')
    expect(root.querySelectorAll('.buddy-chat-activity-loader')).toHaveLength(1)
    expect(status?.querySelector('.buddy-chat-run-activity__duration')).not.toBeNull()
    turn.value = { ...turn.value, nodes: [...history, { ...compaction, status: 'completed', tokensBefore: 4000, estimatedTokensAfter: 2000 }, readTool('after', 'completed')], progress: { phase: 'model_requesting', toolName: null } }
    await nextTick()
    expect(root.querySelector('.buddy-chat-activity-group')).toBe(group)
    expect(root.querySelectorAll('.buddy-chat-activity-group')).toHaveLength(2)
    expect(root.querySelector('.buddy-chat-compaction')?.textContent).toContain('上下文已整理')
    expect(root.querySelector('.buddy-chat-compaction')?.textContent).toContain('4,000 → 2,000 tokens')
    expect(root.querySelector('.buddy-chat-compaction .buddy-shimmer-text--continuous')).toBeNull()
    expect(status?.textContent).toContain('等待模型响应')
  })

  it('keeps execution, pending approval and issues visible together without animating waiting groups', async () => {
    const running = readTool('running', 'running')
    const pending = readTool('approval', 'awaiting_approval')
    const { root, turn, stopping } = mountTurn([readTool('failed', 'failed'), running, pending, { id: 'narration', kind: 'text', messageId: 'narration', text: 'Another stage' }, readTool('history-2', 'completed'), readTool('approval-2', 'awaiting_approval')])
    const status = root.querySelector('.buddy-chat-run-activity')!
    const groups = [...root.querySelectorAll('.buddy-chat-activity-group')]
    expect(groups[0]?.getAttribute('data-status')).toBe('running')
    expect(groups[0]?.querySelector('.buddy-chat-activity-group__approval')?.textContent).toContain('1 项待批准')
    expect(groups[0]?.querySelector('.buddy-chat-activity-group__issues')).toBeNull()
    expect(groups[0]?.querySelector('.buddy-shimmer-text--continuous')).toBeNull()
    expect(groups[0]?.querySelector('.buddy-chat-activity-group__header .buddy-chat-activity-spinner')).toBeNull()
    expect(groups[1]?.getAttribute('data-status')).toBe('awaiting_approval')
    expect(groups[1]?.querySelector('.buddy-shimmer-text--continuous')).toBeNull()
    expect(groups[1]?.querySelector('.buddy-chat-activity-spinner')).toBeNull()
    expect(status.textContent).toContain('有操作待批准')
    expect(status.querySelector('.buddy-chat-activity-loader')).toBeNull()
    stopping.value = true
    await nextTick()
    expect(status.textContent).toContain('正在停止')
    expect(groups[0]?.getAttribute('data-status')).toBe('running')
    stopping.value = false
    turn.value = { ...turn.value, nodes: [running, { ...pending, status: 'completed' }] }
    await nextTick()
    expect(root.querySelector('.buddy-chat-activity-group__header .buddy-chat-activity-spinner')).not.toBeNull()
    expect(root.querySelector('.buddy-chat-activity-group__header .buddy-shimmer-text--continuous')).not.toBeNull()
    expect(status.textContent).toContain('正在执行')
    expect(status.textContent).not.toContain('待批准')
  })
})

async function expandProcess(root: HTMLElement) {
  const header = root.querySelector<HTMLButtonElement>('.buddy-chat-activity-group__header')!
  expect(header.getAttribute('aria-expanded')).toBe('false')
  header.click()
  await nextTick()
  return header
}

function mountTurn(nodes: ChatAgentTurnNode[], status: ChatAgentTurn['status'] = 'running', showIdentity = false) {
  const turn = shallowRef<ChatAgentTurn>({ branchId: 'branch', runId: 'run', completedAt: null, finalMessageId: null, nodes, processMessageIds: [], progress: null, reasoningLevel: null, startedAt: '2026-09-09T00:00:00Z', status, triggeringMessageId: 'question', usage: null })
  const developerToolsEnabled = shallowRef(false)
  const stopping = shallowRef(false)
  const links: string[] = []
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup: () => {
      useProvideBuddiesContext({
        api: { onChanged: () => () => {} } as unknown as LocalChatApi['buddies'],
        ready: shallowRef(false),
        modelCatalog: { models: shallowRef([]), providers: shallowRef([]) },
      })
      useProvideDesktopUi({
        developerToolsEnabled,
        language: shallowRef('zh-CN'),
        isDark: shallowRef(false),
        sidebarCollapsed: shallowRef(false),
        userName: shallowRef(''),
        chat: shallowRef({ ...DEFAULT_DESKTOP_CHAT_PREFERENCES, permissionMode: 'policy_approval' }),
      })
      useProvideChatContent({ openWebLink: url => links.push(url), canPreviewFile: () => false, previewFile: () => {}, writeClipboardText: async () => {} })
      return () => h(NMessageProvider, null, { default: () => [
        h(BuddyChatAgentTurn, { language: 'zh-CN', showIdentity, turn: turn.value }),
        h(BuddyChatRunActivity, { language: 'zh-CN', turn: turn.value, stopping: stopping.value }),
      ] })
    },
  })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  return { root, turn, stopping, developerToolsEnabled, links }
}

function readTool(id: string, status: ChatAgentToolNode['status']): ChatAgentToolNode & { presentation: Extract<ChatAgentToolNode['presentation'], { card: 'read' }> } {
  return { id: `tool:${id}`, toolCallId: id, toolName: 'read', kind: 'tool', status, isError: false, description: null, presentation: { card: 'read', path: 'src/Row.vue', lineStart: 1, language: 'vue', description: null, output: 'x'.repeat(64 * 1024), truncated: false } }
}

function panel(id: string, actor: ChatAgentPanelNode['actor'] = 'user', action: ChatAgentPanelNode['action'] = 'open'): ChatAgentPanelNode {
  return { id: `panel:${id}`, kind: 'panel', actor, action, status: 'completed' }
}
