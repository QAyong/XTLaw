import type { DatabaseSync } from 'node:sqlite'
import type { RuntimeRequestHandler } from '../../../../shared/runtime/rpcPeer'
import type { RuntimeRequestRegistrar } from '../../rpc/runtimeRequest'
import type { RegisterConversationRpcOptions } from '../registerConversationRpc'
import { afterEach, describe, expect, it } from 'vitest'
import { conversationResponseSchemas } from '../../../../shared/conversation/conversationApi'
import { RunEventCorruptionError } from '../../events/RunEventFailure'
import { RunEventProjector } from '../../events/RunEventProjector'
import { createBuddyRepository } from '../../storage/buddyRepository'
import { createConversationArchiveRepository } from '../../storage/conversationArchiveRepository'
import { createConversationRepository } from '../../storage/conversationRepository'
import { openBuddyDatabase } from '../../storage/database'
import { createRunRepository } from '../../storage/runRepository'
import { ConversationMetadataService } from '../ConversationMetadataService'
import { registerConversationRpc } from '../registerConversationRpc'
import { registerConversationTreeRpc } from '../registerConversationTreeRpc'

const databases: DatabaseSync[] = []

afterEach(() => {
  for (const database of databases.splice(0))
    database.close()
})

describe('registerConversationRpc', () => {
  it('validates and serves message search through the local RPC', async () => {
    const database = openBuddyDatabase({ databasePath: ':memory:' })
    databases.push(database)
    const conversations = createConversationRepository(database)
    const harness = createRpcHarness()
    registerConversationRpc({ ...emptyConversationDependencies(database, conversations), rpc: harness.rpc })
    await expect(harness.invoke('conversations.searchHistory', { query: '   ' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(harness.invoke('conversations.searchHistory', { query: '合同' })).resolves.toMatchObject({ items: [], total: 0, indexing: false })
  })

  it('persists explicit model selection without resolved token limits and rejects invalid reads', async () => {
    const database = openBuddyDatabase({ databasePath: ':memory:' })
    databases.push(database)
    const conversations = createConversationRepository(database)
    conversations.create({
      branchId: 'branch-1',
      createdAt: '2026-08-27T00:00:00.000Z',
      approvalPolicy: 'policy' as const,
      executionProfile: 'workspace_write',
      id: 'conversation-1',
      spaceId: null,
      title: 'Original title',
    })
    const harness = createRpcHarness()
    registerConversationRpc({
      ...emptyConversationDependencies(database, conversations),
      rpc: harness.rpc,
      metadata: new ConversationMetadataService({
        repository: conversations,
        resolveModelSelection: async selection => ({ ...selection, contextWindow: 128_000, maxTokens: 16_384 }),
        sessions: { invalidateConversation: async () => ({ pending: 0, degraded: 0 }) },
      }),
    })

    const modelSelection = {
      modelId: 'model-1',
      providerId: 'provider-1',
      reasoning: 'high' as const,
      serviceTier: 'priority' as const,
    }
    await expect(harness.invoke('conversations.setModelSelection', {
      conversationId: 'conversation-1',
      modelSelection,
    })).resolves.toMatchObject({ modelSelection })
    const storedSelection = database.prepare(`
      SELECT model_selection_json, model_selection_source FROM conversation_members WHERE conversation_id = ? AND actor_id = 'default'
    `).get('conversation-1') as { model_selection_json: string, model_selection_source: string }
    expect(JSON.parse(storedSelection.model_selection_json)).toEqual(modelSelection)
    expect(storedSelection.model_selection_source).toBe('explicit')

    conversations.markDeleted('conversation-1', '2026-08-27T00:05:00.000Z')
    await expect(harness.invoke('conversations.get', {
      conversationId: 'conversation-1',
    })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(harness.invoke('conversations.list', { unexpected: true }))
      .rejects
      .toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('projects attachments, public actor replies, root events and artifacts while paging through the root input', async () => {
    const database = openBuddyDatabase({ databasePath: ':memory:' })
    databases.push(database)
    const conversations = createConversationRepository(database)
    conversations.create({
      branchId: 'branch-1',
      createdAt: '2026-08-27T00:00:00.000Z',
      approvalPolicy: 'policy' as const,
      executionProfile: 'workspace_write',
      id: 'conversation-1',
      spaceId: null,
      title: 'Timeline',
    })
    conversations.createMessage({
      branchId: 'branch-1',
      content: { attachmentIds: ['attachment-1'], text: 'Inspect this' },
      conversationId: 'conversation-1',
      createdAt: '2026-08-27T00:01:00.000Z',
      id: 'message-user',
      role: 'user',
      runId: null,
    })
    const run = {
      branchId: 'branch-1',
      completedAt: '2026-08-27T00:03:00.000Z',
      contextWindow: 128_000,
      conversationId: 'conversation-1',
      errorCode: null,
      executionContext: null,
      approvalPolicy: 'policy' as const,
      executionProfile: 'workspace_write' as const,
      id: 'run-1',
      maxTokens: 16_384,
      model: 'model-1',
      piSessionFile: '/private/session.jsonl',
      provider: 'provider-1',
      purpose: 'chat' as const,
      startedAt: '2026-08-27T00:01:00.000Z',
      status: 'completed' as const,
      triggeringMessageId: 'message-user',
    }
    const runs = createRunRepository(database)
    runs.create(run)
    conversations.createMessage({
      branchId: 'branch-1',
      content: { text: 'Done' },
      conversationId: 'conversation-1',
      createdAt: '2026-08-27T00:02:00.000Z',
      id: 'message-assistant',
      role: 'assistant',
      runId: 'run-1',
    })
    conversations.createMessage({
      branchId: 'branch-1',
      content: { text: 'Stored tool result' },
      conversationId: 'conversation-1',
      createdAt: '2026-08-27T00:01:30.000Z',
      id: 'message-tool',
      role: 'tool',
      runId: 'run-1',
    })
    const actor = createBuddyRepository(database).create({ kind: 'actor', name: 'Supporting actor' })
    const child = runs.create({ ...run, id: 'actor-child', buddyId: actor.id, rootRunId: run.id, parentRunId: run.id, executionKind: 'actor_child', triggeringMessageId: 'private-child-task', piSessionFile: null })
    new RunEventProjector(database).project([{ runId: child.id, sequence: 1, type: 'message.completed', createdAt: '2026-08-27T00:02:40.000Z', payload: { messageId: 'public-child-answer', role: 'assistant', stopReason: 'completed', content: { text: 'Public supporting actor answer' } } }])
    const toolEvent = {
      createdAt: '2026-08-27T00:01:30.000Z',
      payload: { isError: false, toolCallId: 'tool-1', toolName: 'read' },
      runId: 'run-1',
      sequence: 1,
      type: 'tool.completed',
    }
    const outputEvent = {
      createdAt: '2026-08-27T00:02:30.000Z',
      payload: {
        artifactIds: ['artifact-1'],
        sourceToolCallId: 'tool-1',
        sourceToolName: 'lexora_image_generate',
      },
      runId: 'run-1',
      sequence: 2,
      type: 'output.produced',
    }
    const harness = createRpcHarness()
    registerConversationRpc({
      ...emptyConversationDependencies(database, conversations),
      artifacts: {
        listForConversation: () => [{
          conversationId: 'conversation-1',
          createdAt: '2026-08-27T00:02:20.000Z',
          currentPath: '/private/diagram.png',
          directoryGrantId: 'workspace-1',
          directoryRoot: '/private',
          id: 'artifact-1',
          kind: 'file',
          mimeType: 'image/png',
          name: 'diagram.png',
          relativePath: 'diagram.png',
          sizeBytes: 42,
          sourceArtifactId: null,
          updatedAt: '2026-08-27T00:02:20.000Z',
        }],
      },
      attachments: {
        listForConversation: () => [{
          conversationId: 'conversation-1',
          createdAt: '2026-08-27T00:00:30.000Z',
          draftId: null,
          id: 'attachment-1',
          messageId: 'message-user',
          mimeType: 'application/json',
          name: 'input.json',
          sizeBytes: 24,
          storedPath: '/private/input.json',
        }],
      },
      eventLog: { verifyRun: async () => {}, listForRuns: runIds => runIds.includes(run.id) ? [toolEvent, outputEvent] : [] },
      rpc: harness.rpc,
      runInputs: {
        findByRunId: () => ({
          attachmentIds: ['attachment-1'],
          contextItems: [],
          createdAt: '2026-08-27T00:01:00.000Z',
          prompt: 'Inspect this',
          reasoning: 'high',
          runId: 'run-1',
          serviceTier: null,
        }),
      },
      runs,
    })

    const timeline = await harness.invoke('conversations.listTimeline', {
      conversationId: 'conversation-1',
      limit: 2,
    }) as Record<string, unknown>
    expect(conversationResponseSchemas.timelinePage.safeParse(timeline).success).toBe(true)
    expect(timeline).toMatchObject({
      items: [
        {
          attachments: [{
            attachmentId: 'attachment-1',
            kind: 'text',
            mimeType: 'application/json',
            name: 'input.json',
            previewUrl: null,
            sizeBytes: 24,
          }],
          id: 'message-user',
        },
        { attachments: [], id: 'message-tool' },
        { attachments: [], id: 'message-assistant' },
        { attachments: [], id: 'public-child-answer', runId: child.id, content: { text: 'Public supporting actor answer' } },
      ],
      outputs: [{
        artifacts: [{
          artifactId: 'artifact-1',
          kind: 'file',
          name: 'diagram.png',
          path: '/private/diagram.png',
          previewUrl: null,
        }],
        runId: 'run-1',
        sourceToolCallId: 'tool-1',
      }],
      nextCursor: null,
      runEvents: [toolEvent, outputEvent],
      runs: [{
        id: 'run-1',
        modelId: 'model-1',
        providerId: 'provider-1',
        reasoningLevel: 'high',
      }],
    })
    expect(timeline).not.toHaveProperty('runs.0.piSessionFile')
    expect(conversations.listMessages('conversation-1', 'branch-1').map(message => message.id))
      .toEqual(['message-user', 'message-tool', 'message-assistant', 'public-child-answer'])
    expect(conversations.findMessageById('private-child-task')).toBeNull()
    const append = database.prepare('INSERT INTO run_events(run_id,sequence,event_type,payload_json,created_at) VALUES (?,?,?,?,?)')
    const presentation = { card: 'generic', description: null, argumentNames: [], output: 'tool details', truncated: false }
    append.run(run.id, 1, 'tool.completed', JSON.stringify({ ...toolEvent.payload, presentation }), toolEvent.createdAt)
    append.run(run.id, 2, 'output.produced', JSON.stringify(outputEvent.payload), outputEvent.createdAt)
    append.run(run.id, 3, 'message.block.completed', JSON.stringify({ kind: 'reasoning', messageId: 'message-assistant', contentIndex: 0, content: 'reasoning details' }), outputEvent.createdAt)
    append.run(run.id, 4, 'message.block.delta', JSON.stringify({ kind: 'reasoning', messageId: 'interrupted', contentIndex: 0, delta: ' ' }), outputEvent.createdAt)
    append.run(run.id, 5, 'session.recovery.degraded', JSON.stringify({ missingAttachmentCount: 2 }), outputEvent.createdAt)
    const outline = await harness.invoke('conversations.listOutline', { conversationId: run.conversationId, branchId: run.branchId })
    expect(outline).toMatchObject([
      { id: 'message-user', sender: { kind: 'user', deviceId: null, source: 'unknown' } },
      { id: 'message-assistant', triggeringMessageId: 'message-user', sender: { kind: 'assistant' } },
      { id: 'public-child-answer', triggeringMessageId: 'message-user', sender: { kind: 'assistant', actorId: actor.id } },
    ])
    const reading = await harness.invoke('conversations.listTimeline', { conversationId: run.conversationId, eventView: 'reading', limit: 2 })
    expect(reading).toMatchObject({
      eventWindows: [{ runId: run.id, throughSequence: 5, count: 5, summarized: true }],
      items: [{ id: 'message-user' }, { id: 'message-assistant' }, { id: 'public-child-answer' }],
      outputs: [{ runId: run.id, artifacts: [{ artifactId: 'artifact-1' }] }],
      runEvents: [
        { sequence: 1, detailDeferred: true, payload: { presentation: { card: 'generic', output: null } } },
        { sequence: 3, detailDeferred: true, payload: { kind: 'reasoning', contentIndex: 0 } },
        { sequence: 4, detailDeferred: true, payload: { kind: 'reasoning', messageId: 'interrupted' } },
        { sequence: 5, type: 'session.recovery.degraded', payload: { missingAttachmentCount: 2 } },
      ],
    })
    expect(JSON.stringify(reading)).not.toMatch(/tool details|reasoning details|Stored tool result/)
    database.prepare('UPDATE runs SET root_run_id = id WHERE id = ?').run(child.id)
    await expect(harness.invoke('conversations.listTimeline', { conversationId: 'conversation-1', limit: 2 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })
})

it('reads archived details, models, members and usage without permitting writes or exposing deleted history', async () => {
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  databases.push(database)
  const now = '2026-11-07T00:00:00.000Z'
  const conversations = createConversationRepository(database)
  const runs = createRunRepository(database)
  conversations.create({ id: 'archived', branchId: 'archived-branch', createdAt: now, approvalPolicy: 'policy', executionProfile: 'workspace_write', spaceId: null, title: 'Archived detail' })
  conversations.createMessage({ id: 'input', conversationId: 'archived', branchId: 'archived-branch', role: 'user', runId: null, createdAt: now, content: { text: 'Original question' } })
  runs.create({ id: 'historical-run', conversationId: 'archived', branchId: 'archived-branch', triggeringMessageId: 'input', provider: 'fixture', model: 'model', purpose: 'chat', status: 'completed', startedAt: now, completedAt: now, approvalPolicy: 'policy', executionProfile: 'workspace_write', piSessionFile: null })
  conversations.createMessage({ id: 'answer', conversationId: 'archived', branchId: 'archived-branch', role: 'assistant', runId: 'historical-run', createdAt: now, content: { text: 'Archived answer' } })
  database.prepare(`INSERT INTO usage_records (id, run_id, source_entry_id, provider, model, purpose, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, total_tokens, input_cost, output_cost, cache_read_cost, cache_write_cost, total_cost, created_at)
    VALUES ('usage', 'historical-run', 'answer', 'fixture', 'model', 'chat', 10, 20, 0, 0, 30, 0, 0, 0, 0, 0, ?)`).run(now)
  createConversationArchiveRepository(database).archive('archived', now)
  const harness = createRpcHarness()
  const dependencies = emptyConversationDependencies(database, conversations)
  registerConversationRpc({ ...dependencies, rpc: harness.rpc })
  registerConversationTreeRpc({ ...dependencies, rpc: harness.rpc, database, conversations, runs })
  const scope = { conversationId: 'archived' }
  await expect(harness.invoke('conversations.list', {})).resolves.toEqual([])
  await expect(harness.invoke('conversations.list', { filter: { query: 'Archived' } })).resolves.toEqual([])
  await expect(harness.invoke('conversations.get', scope)).resolves.toMatchObject({ id: 'archived', archivedAt: now })
  await expect(harness.invoke('conversations.listBranches', scope)).resolves.toMatchObject([{ id: 'archived-branch' }])
  await expect(harness.invoke('conversations.listMessages', scope)).resolves.toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: 'answer' })]) })
  await expect(harness.invoke('conversations.listTimeline', scope)).resolves.toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: 'answer' })]) })
  const outlineScope = { ...scope, branchId: 'archived-branch' }
  await expect(harness.invoke('conversations.listOutline', outlineScope)).resolves.toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'answer', text: 'Archived answer', triggeringMessageId: 'input' }),
  ]))
  await expect(harness.invoke('conversations.listMembers', scope)).resolves.toMatchObject([{ actorId: 'default' }])
  await expect(harness.invoke('conversations.getModelControls', scope)).resolves.toMatchObject({ next: { actorId: 'default', isMember: true } })
  await expect(harness.invoke('conversations.getTree', scope)).resolves.toMatchObject({ nodes: expect.arrayContaining([expect.objectContaining({ runId: 'historical-run', metadata: expect.objectContaining({ usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 } }) })]) })
  await expect(harness.invoke('conversations.getNodeDetail', { ...scope, kind: 'answer', runId: 'historical-run' })).resolves.toMatchObject({ items: [{ id: 'answer' }] })
  await expect(harness.invoke('conversations.rename', { ...scope, title: 'Must not change' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  await expect(harness.invoke('conversations.setModelSelection', { ...scope, modelSelection: null })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  expect(conversations.findById('archived')?.title).toBe('Archived detail')
  await expect(harness.invoke('conversations.listTimeline', { ...scope, eventView: 'paged' })).resolves.toMatchObject({
    eventWindows: [],
    items: expect.arrayContaining([expect.objectContaining({ id: 'answer' })]),
    runEvents: [],
  })
  conversations.markDeleted('archived', now)
  for (const method of ['get', 'listBranches', 'listMessages', 'listTimeline', 'listMembers', 'getModelControls', 'getTree'])
    await expect(harness.invoke(`conversations.${method}`, scope)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  await expect(harness.invoke('conversations.listOutline', outlineScope)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  await expect(harness.invoke('conversations.listTimeline', { ...scope, eventView: 'paged' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  await expect(harness.invoke('conversations.getNodeDetail', { ...scope, kind: 'answer', runId: 'historical-run' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
})

it('returns an event snapshot for a paged timeline and keeps inline events', async () => {
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  databases.push(database)
  const now = '2026-11-20T00:00:00.000Z'
  const conversations = createConversationRepository(database)
  const runs = createRunRepository(database)
  conversations.create({ id: 'conversation', branchId: 'branch', createdAt: now, approvalPolicy: 'policy', executionProfile: 'workspace_write', spaceId: null, title: 'Paged history' })
  conversations.createMessage({ id: 'question', conversationId: 'conversation', branchId: 'branch', role: 'user', runId: null, createdAt: now, content: { text: 'Question' } })
  for (const id of ['good', 'bad']) {
    runs.create({ id, conversationId: 'conversation', branchId: 'branch', triggeringMessageId: 'question', provider: 'fixture', model: 'model', purpose: 'chat', status: 'completed', startedAt: now, completedAt: now, approvalPolicy: 'policy', executionProfile: 'workspace_write', piSessionFile: null })
    conversations.createMessage({ id: `${id}-answer`, conversationId: 'conversation', branchId: 'branch', role: 'assistant', runId: id, createdAt: now, content: { text: id } })
  }
  const insertEvent = database.prepare('INSERT INTO run_events (run_id, sequence, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
  insertEvent.run('good', 1, 'run.progress', JSON.stringify({ phase: 'responding' }), now)
  insertEvent.run('good', 2, 'output.produced', JSON.stringify({ artifactIds: ['artifact-1'], sourceToolCallId: 'tool-1', sourceToolName: 'read' }), now)
  insertEvent.run('bad', 1, 'output.produced', JSON.stringify({ artifactIds: ['secret'], sourceToolCallId: 'hidden', sourceToolName: 'read' }), now)
  const verified: unknown[][] = []
  const listed: string[][] = []
  const harness = createRpcHarness()
  registerConversationRpc({
    ...emptyConversationDependencies(database, conversations),
    artifacts: {
      listForConversation: () => [{
        conversationId: 'conversation',
        createdAt: now,
        currentPath: '/private/diagram.png',
        directoryGrantId: 'workspace-1',
        directoryRoot: '/private',
        id: 'artifact-1',
        kind: 'file',
        mimeType: 'image/png',
        name: 'diagram.png',
        relativePath: 'diagram.png',
        sizeBytes: 42,
        sourceArtifactId: null,
        updatedAt: now,
      }],
    },
    eventLog: {
      getRecoveryFailures: () => [{ code: 'EVENT_LOG_CORRUPTED', conversationId: 'conversation', runId: 'bad' }],
      listForRuns: (runIds) => {
        listed.push([...runIds])
        return runIds.includes('good')
          ? [{
              createdAt: now,
              payload: { phase: 'responding' },
              runId: 'good',
              sequence: 1,
              type: 'run.progress',
            }]
          : []
      },
      async verifyRun(...args) {
        verified.push(args)
        if (args[0] === 'bad')
          throw new RunEventCorruptionError('bad')
      },
    },
    rpc: harness.rpc,
    runs,
  })
  const inline = conversationResponseSchemas.timelinePage.parse(await harness.invoke('conversations.listTimeline', { conversationId: 'conversation' }))
  expect(inline.eventWindows).toBeUndefined()
  expect(inline.runEvents.map(event => event.runId)).toEqual(['good'])
  expect(listed).toEqual([['bad', 'good']])
  const paged = conversationResponseSchemas.timelinePage.parse(await harness.invoke('conversations.listTimeline', {
    conversationId: 'conversation',
    eventView: 'paged',
  }))
  expect(paged.runEvents).toEqual([])
  expect(paged.eventWindows).toEqual([{ runId: 'good', throughSequence: 2, count: 2 }])
  expect(paged.outputs).toMatchObject([{ runId: 'good', sourceToolCallId: 'tool-1' }])
  expect(paged.runs.find(run => run.id === 'bad')?.errorCode).toBe('EVENT_LOG_CORRUPTED')
  expect(JSON.stringify(paged)).not.toContain('secret')
  expect(listed).toHaveLength(1)
  expect(verified.every(args => args.length === 1)).toBe(true)
  expect(verified.flat()).toEqual(expect.arrayContaining(['good', 'bad']))
})

it('bounds paged timeline message content without shrinking an inline page', async () => {
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  databases.push(database)
  const conversations = createConversationRepository(database)
  conversations.create({ id: 'conversation', branchId: 'branch', createdAt: '2026-11-20T00:00:00.000Z', approvalPolicy: 'policy', executionProfile: 'workspace_write', spaceId: null, title: 'Large messages' })
  const text = 'x'.repeat(300_000)
  for (const [index, id] of ['first', 'second', 'third'].entries())
    conversations.createMessage({ id, conversationId: 'conversation', branchId: 'branch', role: 'user', runId: null, createdAt: `2026-11-20T00:00:0${index}.000Z`, content: { text } })
  const harness = createRpcHarness()
  registerConversationRpc({ ...emptyConversationDependencies(database, conversations), rpc: harness.rpc })
  const inline = conversationResponseSchemas.timelinePage.parse(await harness.invoke('conversations.listTimeline', { conversationId: 'conversation' }))
  const paged = conversationResponseSchemas.timelinePage.parse(await harness.invoke('conversations.listTimeline', { conversationId: 'conversation', eventView: 'paged' }))
  expect(inline.items.map(item => item.id)).toEqual(['first', 'second', 'third'])
  expect(inline.eventWindows).toBeUndefined()
  expect(paged.items.map(item => item.id)).toEqual(['third'])
  expect(paged.nextCursor).toEqual(expect.any(String))
  expect(paged.eventWindows).toEqual([])
  expect(paged.runEvents).toEqual([])
})

it('checks newly exposed history when repairing a stale projection changes the current page', async () => {
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  databases.push(database)
  const conversations = createConversationRepository(database)
  const runs = createRunRepository(database)
  const now = '2026-11-02T00:00:00.000Z'
  conversations.create({ id: 'history', branchId: 'branch', createdAt: now, approvalPolicy: 'policy', executionProfile: 'workspace_write', spaceId: null, title: 'History' })
  for (const [id, createdAt] of [['bad', '2026-11-02T00:01:00.000Z'], ['stale', '2026-11-02T00:02:00.000Z']] as const) {
    runs.create({ id, conversationId: 'history', branchId: 'branch', triggeringMessageId: 'input', provider: 'fixture', model: 'model', purpose: 'chat', status: 'completed', startedAt: createdAt, completedAt: createdAt, approvalPolicy: 'policy', executionProfile: 'workspace_write', piSessionFile: null })
    conversations.createMessage({ id: `${id}-message`, conversationId: 'history', branchId: 'branch', role: 'assistant', runId: id, createdAt, content: { text: id } })
  }
  const harness = createRpcHarness()
  registerConversationRpc({
    ...emptyConversationDependencies(database, conversations),
    rpc: harness.rpc,
    eventLog: {
      listForRuns: () => [],
      async verifyRun(runId) {
        if (runId === 'stale')
          database.prepare('DELETE FROM messages WHERE id = ?').run('stale-message')
        else
          throw new RunEventCorruptionError(runId)
      },
    },
  })
  await expect(harness.invoke('conversations.listMessages', { conversationId: 'history', limit: 1 }))
    .rejects
    .toMatchObject({ code: 'EVENT_LOG_CORRUPTED' })
  expect(conversations.findMessageById('stale-message')).toBeNull()
  expect(conversations.findMessageById('bad-message')?.content).toEqual({ text: 'bad' })
})

function emptyConversationDependencies(
  database: DatabaseSync,
  conversations: ReturnType<typeof createConversationRepository>,
): Omit<RegisterConversationRpcOptions, 'rpc'> {
  return {
    database,
    artifacts: {
      listForConversation: () => [],
    },
    attachments: { listForConversation: () => [] },
    changes: { listSummariesForRuns: () => [] },
    conversations,
    deleteConversation: () => Promise.resolve(false),
    eventLog: { verifyRun: async () => {}, listForRuns: () => [] },
    isDeleting: () => false,
    metadata: new ConversationMetadataService({ repository: conversations, resolveModelSelection: selection => Promise.resolve(selection), sessions: { invalidateConversation: () => Promise.resolve({ pending: 0, degraded: 0 }) } }),
    runInputs: { findByRunId: () => null },
    runs: { listForTimeline: () => [] },
  }
}

function createRpcHarness() {
  const handlers = new Map<string, RuntimeRequestHandler>()
  const rpc: RuntimeRequestRegistrar = {
    onRequest(method, handler) {
      handlers.set(method, handler)
      return () => handlers.delete(method)
    },
  }
  return {
    async invoke(method: string, params: unknown) {
      const handler = handlers.get(method)
      if (!handler)
        throw new Error(`Missing handler: ${method}`)
      return await handler(params)
    },
    rpc,
  }
}
