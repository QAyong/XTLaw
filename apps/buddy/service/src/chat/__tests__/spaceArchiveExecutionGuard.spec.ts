import type { Api, Model } from '@earendil-works/pi-ai'
import type { DatabaseSync } from 'node:sqlite'
import type { UserQuestionRequest } from '../../../../shared/questions/userQuestionApi'
import type { ExecutionSettled } from '../../agent/execution/ActiveRunRegistry'
import type { RunEventObservation } from '../../events/RunEventPorts'
import type { RuntimeModelProvider } from '../../providers/resolveInteractiveModelSelection'
import type { ConversationRecord } from '../../storage/conversationRecord'
import type { ChatQueueServiceOptions } from '../ChatQueueService'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBuddyUserContent } from '../../../../shared/conversation/buddyUserContent'
import { historySearchInputSchema, historySearchPageSchema } from '../../../../shared/conversation/historySearchApi'
import { Emitter } from '../../../../shared/events/Emitter'
import { BuddyDefinitionResolver } from '../../buddies/BuddyDefinitionResolver'
import { ConversationMetadataService } from '../../conversations/ConversationMetadataService'
import { ConversationMutationGuard } from '../../conversations/ConversationMutationGuard'
import { searchHistory } from '../../conversations/searchHistory'
import { SpaceService } from '../../spaces/SpaceService'
import { createBuddyRepository } from '../../storage/buddyRepository'
import { createChatQueueRepository } from '../../storage/chatQueueRepository'
import { createCommandRequestRepository } from '../../storage/commandRequestRepository'
import { createComposerDraftRepository } from '../../storage/composerDraftRepository'
import { createConversationMemberRepository } from '../../storage/conversationMemberRepository'
import { createConversationRepository } from '../../storage/conversationRepository'
import { openBuddyDatabase } from '../../storage/database'
import { createRunRepository } from '../../storage/runRepository'
import { createSpaceRepository } from '../../storage/spaceRepository'
import { createTurnRequestRepository } from '../../storage/turnRequestRepository'
import { ChatCommandService } from '../ChatCommandService'
import { ChatQueueService } from '../ChatQueueService'
import { ChatTurnService } from '../ChatTurnService'
import { QueueContinuation } from '../QueueContinuation'
import { TurnRequestService } from '../TurnRequestService'

const NOW = '2026-11-20T08:00:00.000Z'

const databases: DatabaseSync[] = []
const directories: string[] = []
const disposers: Array<() => Promise<unknown>> = []

afterEach(async () => {
  for (const dispose of disposers.splice(0)) {
    try {
      await dispose()
    }
    catch {
      // ignore cleanup failures between isolated fixtures
    }
  }
  for (const database of databases.splice(0)) {
    if (database.isOpen)
      database.close()
  }
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true })
})

describe('space archive execution guards', () => {
  it('blocks creating a task in an archived space from startTurn and queue enqueue without consuming drafts', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-new')
    f.archiveDirect(space.id)
    const draft = f.openDraft('draft-new', { kind: 'space', spaceId: space.id }, 'New task in archived space')

    await expect(f.turns.start({ draftId: draft.draftId, expectedRevision: draft.revision, requestId: 'start-archived' }))
      .rejects
      .toMatchObject({ code: 'SPACE_ARCHIVED' })
    await expect(f.queueService.enqueue({ draftId: draft.draftId, expectedRevision: draft.revision, requestId: 'enqueue-archived' }))
      .rejects
      .toMatchObject({ code: 'SPACE_ARCHIVED' })

    expect(f.countConversationsInSpace(space.id)).toBe(0)
    expect(f.runs.listRecent()).toHaveLength(0)
    expect(f.drafts.findById(draft.draftId)?.revision).toBe(draft.revision)
    expect(f.launch).not.toHaveBeenCalled()
  })

  it('rechecks archive after asynchronous preparation and rolls back staged attachments before persisting a new task', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-race')
    const draft = f.openDraft('draft-race', { kind: 'space', spaceId: space.id }, 'Race turn')
    const stagedEntered = Promise.withResolvers<void>()
    const releaseStaged = Promise.withResolvers<void>()
    const rollback = vi.fn(async () => {})
    const commit = vi.fn(async () => {})
    f.attachments.prepareMessageAttachments.mockImplementationOnce(async () => {
      stagedEntered.resolve()
      await releaseStaged.promise
      return { bindings: [], commit, rollback }
    })

    const pending = f.turns.start({ draftId: draft.draftId, expectedRevision: draft.revision, requestId: 'start-race' })
    await stagedEntered.promise
    f.archiveDirect(space.id)
    releaseStaged.resolve()

    await expect(pending).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })
    expect(rollback).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()
    expect(f.countConversationsInSpace(space.id)).toBe(0)
    expect(f.runs.listRecent()).toHaveLength(0)
    expect(f.drafts.findById(draft.draftId)?.revision).toBe(draft.revision)
    expect(f.launch).not.toHaveBeenCalled()
  })

  it('keeps linearization with SpaceService.archive: a queued run blocks archiving, and archiving blocks later turns', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-linear')
    const activeDraft = f.openDraft('draft-linear-ok', { kind: 'space', spaceId: space.id }, 'First turn while active')
    const started = await f.turns.start({ draftId: activeDraft.draftId, expectedRevision: activeDraft.revision, requestId: 'start-linear-ok' })
    expect(f.launch).toHaveBeenCalledTimes(1)

    await expect(f.spaceService.archive(space.id)).rejects.toMatchObject({ code: 'SPACE_HAS_ACTIVE_RUNS' })
    expect(f.spaces.findById(space.id)?.archivedAt ?? null).toBeNull()

    f.runs.reconcileTerminal(started.runId, 'completed', NOW, null)
    await expect(f.spaceService.archive(space.id)).resolves.toMatchObject({ archivedAt: expect.any(String) })
    const nextDraft = f.openDraft('draft-linear-blocked', { kind: 'conversation_branch', conversationId: started.conversationId, branchId: started.branchId }, 'Follow up after archive')
    await expect(f.turns.start({ draftId: nextDraft.draftId, expectedRevision: nextDraft.revision, requestId: 'start-after-archive' }))
      .rejects
      .toMatchObject({ code: 'SPACE_ARCHIVED' })
    expect(f.launch).toHaveBeenCalledTimes(1)
  })

  it('blocks edit, regenerate, question continuation and slash command runs in an archived space', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-continue')
    const seeded = f.seedConversationWithHistory('task-continue', 'branch-continue', space.id)
    const branchDraft = f.openDraft('draft-follow', { kind: 'conversation_branch', conversationId: seeded.conversationId, branchId: seeded.branchId }, 'Continue after archive')
    f.conversations.create({ id: 'task-compact', branchId: 'branch-compact', spaceId: space.id, title: 'Compact task', approvalPolicy: 'policy', executionProfile: 'workspace_write', createdAt: NOW })
    const commandDraft = f.drafts.open({
      draftId: 'draft-compact',
      scope: { kind: 'conversation_branch', conversationId: 'task-compact', branchId: 'branch-compact' },
      initialContent: { version: 1, panelResourceIds: [], body: [{ type: 'paragraph', content: [{ type: 'prompt_directive', directive: 'slash_command', commandMode: 'action', value: '/compact' }] }] },
      initialExecutionConfig: { approvalPolicy: 'policy', executionProfile: 'workspace_write' },
      initialModelSelection: null,
      now: NOW,
    })
    f.archiveDirect(space.id)

    await expect(f.turns.start({ draftId: branchDraft.draftId, expectedRevision: branchDraft.revision, requestId: 'follow-archived' }))
      .rejects
      .toMatchObject({ code: 'SPACE_ARCHIVED' })
    await expect(f.turns.editUserMessage({ conversationId: seeded.conversationId, draftId: 'unused-edit', expectedRevision: 0, requestId: 'edit-archived', userMessageId: seeded.messageId }))
      .rejects
      .toMatchObject({ code: 'SPACE_ARCHIVED' })
    await expect(f.turns.regenerateAssistant({ conversationId: seeded.conversationId, requestId: 'regen-archived', sourceRunId: seeded.runId }))
      .rejects
      .toMatchObject({ code: 'SPACE_ARCHIVED' })
    await expect(f.turns.continueQuestion({
      id: 'question-archived',
      conversationId: seeded.conversationId,
      branchId: seeded.branchId,
      runId: seeded.runId,
    } as unknown as UserQuestionRequest, f.runs.findById(seeded.runId)!))
      .rejects
      .toMatchObject({ code: 'SPACE_ARCHIVED' })
    await expect(f.commands.execute({ draftId: commandDraft.draftId, expectedRevision: commandDraft.revision, requestId: 'compact-archived' }))
      .rejects
      .toMatchObject({ code: 'SPACE_ARCHIVED' })

    expect(f.runs.findById(seeded.runId)).not.toBeNull()
    expect(f.commandRequests.findByRequestId('compact-archived')).toBeNull()
    expect(f.drafts.findById(commandDraft.draftId)?.revision).toBe(commandDraft.revision)
    expect(f.launch).not.toHaveBeenCalled()
  })

  it('keeps queued work from dispatching or auto-continuing after archive and rejects manual steer cleanly', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-queue')
    f.conversations.create({ id: 'task-queue', branchId: 'branch-queue', spaceId: space.id, title: 'Queue task', approvalPolicy: 'policy', executionProfile: 'workspace_write', createdAt: NOW })
    const draft = f.openDraft('draft-queue', { kind: 'conversation_branch', conversationId: 'task-queue', branchId: 'branch-queue' }, 'Queued message')
    const prepared = await f.turns.prepareStart({ draftId: draft.draftId, expectedRevision: draft.revision, requestId: 'prepare-queued' })
    const queued = f.queueRepository.enqueue(prepared.prepared)
    const runsBefore = f.runs.listRecent().length
    f.archiveDirect(space.id)

    const scope = { conversationId: 'task-queue', branchId: 'branch-queue' }
    expect(await f.queueService.steer({ ...scope, id: queued.id })).toBe('unavailable')
    expect(await f.queueService.reconcile(scope)).toBe(false)

    const continuation = new QueueContinuation({
      queue: f.queueService,
      runner: { onDidSettle: new Emitter<ExecutionSettled>(() => {}).event },
      eventLog: { state: 'open', onDidCommit: new Emitter<never>(() => {}).event } as RunEventObservation,
      runs: f.runs,
    })
    disposers.push(async () => {
      await continuation.dispose()
    })
    continuation.reconcile()
    await vi.waitFor(() => expect(continuation.state).toBe('ready'))

    expect(f.launch).not.toHaveBeenCalled()
    expect(f.runs.listRecent()).toHaveLength(runsBefore)
    expect(f.queueRepository.list(scope)[0]).toMatchObject({ id: queued.id, state: 'waiting' })
  })

  it('rechecks queue enqueue when the space is archived between prepareStart and queue persistence', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-queue-race')
    const draft = f.openDraft('draft-queue-race', { kind: 'space', spaceId: space.id }, 'Queued during archive')
    const realPrepareStart = f.turns.prepareStart.bind(f.turns)
    const rollback = vi.fn(async () => {})
    const racingQueue = new ChatQueueService(f.queueOptions({
      prepareStart: async (input) => {
        const result = await realPrepareStart(input)
        f.archiveDirect(space.id)
        return { prepared: result.prepared, stagedAttachments: { ...result.stagedAttachments, rollback, commit: async () => {} } }
      },
    }))
    disposers.push(async () => {
      racingQueue.dispose()
      await racingQueue.drain()
    })

    await expect(racingQueue.enqueue({ draftId: draft.draftId, expectedRevision: draft.revision, requestId: 'queue-race' }))
      .rejects
      .toMatchObject({ code: 'SPACE_ARCHIVED' })

    expect(rollback).toHaveBeenCalledOnce()
    expect(f.countConversationsInSpace(space.id)).toBe(0)
    expect(f.runs.listRecent()).toHaveLength(0)
    expect(f.database.prepare('SELECT COUNT(*) AS count FROM chat_queue').get()).toEqual({ count: 0 })
  })

  it('blocks moving a task into an archived space including archive during target validation and session invalidation', async () => {
    const f = createFixture()
    const sourceSpace = f.seedSpace('space-source')
    const targetSpace = f.seedSpace('space-target')
    f.conversations.create({ id: 'task-move', branchId: 'branch-move', spaceId: null, title: 'Move me', approvalPolicy: 'policy', executionProfile: 'workspace_write', createdAt: NOW })

    const validateGate = Promise.withResolvers<void>()
    const validateEntered = Promise.withResolvers<void>()
    const metadata = f.metadataService({
      validateTarget: async () => {
        validateEntered.resolve()
        await validateGate.promise
      },
    })
    const firstMove = metadata.moveToSpace({ id: 'task-move', spaceId: targetSpace.id })
    await validateEntered.promise
    f.archiveDirect(targetSpace.id)
    validateGate.resolve()
    await expect(firstMove).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })
    expect(f.conversations.findById('task-move')?.spaceId).toBeNull()

    // Already archived target fails immediately; restoring allows the move again.
    await expect(metadata.moveToSpace({ id: 'task-move', spaceId: targetSpace.id })).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })

    // Race on the final asynchronous step (session invalidation).
    const invalidateGate = Promise.withResolvers<void>()
    const invalidateEntered = Promise.withResolvers<void>()
    const otherTarget = f.seedSpace('space-target-2')
    const lateArchive = f.metadataService({
      validateTarget: async () => {},
      invalidateConversation: async () => {
        invalidateEntered.resolve()
        await invalidateGate.promise
        return { pending: 0, degraded: 0 }
      },
    })
    const secondMove = lateArchive.moveToSpace({ id: 'task-move', spaceId: otherTarget.id })
    await invalidateEntered.promise
    f.archiveDirect(otherTarget.id)
    invalidateGate.resolve()
    await expect(secondMove).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })
    expect(f.conversations.findById('task-move')?.spaceId).toBeNull()

    // Keep an unrelated archived space from blocking moves to an active space.
    f.archiveDirect(sourceSpace.id)
    await expect(metadata.moveToSpace({ id: 'task-move', spaceId: targetSpace.id })).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })
    f.spaces.restore(targetSpace.id, '2026-11-20T09:00:00.000Z', spaceEvent(targetSpace.id, '2026-11-20T09:00:00.000Z'))
    await expect(metadata.moveToSpace({ id: 'task-move', spaceId: targetSpace.id })).resolves.toMatchObject({ spaceId: targetSpace.id })
  })

  it('keeps reading, file search and history search available inside an archived space', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'space-archive-read-')))
    directories.push(root)
    writeFileSync(join(root, 'notes.md'), 'archived space notes content')
    const f = createFixture()
    const created = await f.spaceService.create({
      name: 'Readable Archive',
      memoryScope: 'space_only',
      primaryDirectory: { id: null, root },
      primaryDirectorySelectionVerified: true,
    })
    f.conversations.create({ id: 'task-read', branchId: 'branch-read', spaceId: created.id, title: 'Searchable task', approvalPolicy: 'policy', executionProfile: 'workspace_write', createdAt: NOW })
    f.conversations.createMessage({ id: 'msg-read', conversationId: 'task-read', branchId: 'branch-read', runId: null, role: 'user', content: { text: 'blueheron archive keyword' }, createdAt: NOW })

    const archived = await f.spaceService.archive(created.id)
    expect(archived.archivedAt).toBeTruthy()

    await expect(f.spaceService.searchFiles(created.id, 'notes')).resolves.toEqual([
      expect.objectContaining({ name: 'notes.md', relativePath: 'notes.md' }),
    ])
    expect(f.conversations.listMessagePage('task-read', 'branch-read', { limit: 20 }).items).toEqual([
      expect.objectContaining({ id: 'msg-read' }),
    ])
    expect(f.conversations.findById('task-read')?.spaceId).toBe(created.id)

    const query = historySearchInputSchema.parse({ query: 'blueheron', scope: 'active', spaceId: created.id })
    let page = searchHistory(f.database, query, 'archive-read-test')
    for (let attempt = 0; page.indexing && attempt < 100; attempt++)
      page = searchHistory(f.database, query, 'archive-read-test')
    expect(historySearchPageSchema.parse(page).items).toEqual([
      expect.objectContaining({ kind: 'message', messageId: 'msg-read', conversationId: 'task-read', spaceId: created.id }),
    ])
  })
})

function spaceEvent(spaceId: string, createdAt: string) {
  return { createdAt, eventType: 'space.config.updated' as const, id: `event-${spaceId}-${createdAt}`, payload: {}, spaceId }
}

function createFixture() {
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  databases.push(database)
  const spaces = createSpaceRepository(database)
  const spaceService = new SpaceService(spaces)
  disposers.push(async () => {
    await spaceService.dispose()
  })

  const conversations = createConversationRepository(database)
  const drafts = createComposerDraftRepository(database)
  const runs = createRunRepository(database)
  const buddies = createBuddyRepository(database)
  const members = createConversationMemberRepository(database)
  const turnRequestRepository = createTurnRequestRepository(database)
  const turnRequests = new TurnRequestService(turnRequestRepository)
  disposers.push(async () => {
    turnRequests.dispose()
  })

  const model = (id: string, provider: string): Model<Api> => ({
    api: 'openai-completions',
    baseUrl: 'https://models.example.test',
    contextWindow: 32000,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    id,
    input: ['text'],
    maxTokens: 2048,
    name: id,
    provider,
    reasoning: true,
  })
  const providers: RuntimeModelProvider = {
    getDefaultModel: async () => ({ modelId: 'model', providerId: 'provider', reasoning: null, serviceTier: null }),
    executionModels: {
      getServiceTiers: () => [],
      resolveAvailable: async (input: { modelId: string, providerId: string }) => model(input.modelId, input.providerId),
    },
  }
  const definitions = new BuddyDefinitionResolver({ buddies, members, providers })
  const launch = vi.fn(async (runId: string) => ({ runId, completion: Promise.resolve(runs.findById(runId)!) }))

  const attachments = {
    getInputMetadata: () => [],
    prepareMessageAttachments: vi.fn(async () => ({ bindings: [], commit: async () => {}, rollback: async () => {} })),
    preparePrompt: async () => ({ documentReferences: [], imageReferences: [], prompt: '', records: [] }),
  }
  const turns = new ChatTurnService({
    attachments,
    composerResources: {
      resolveInput: async () => ({ inputs: [], validate: () => {}, commit: async () => {}, rollback: async () => {} }),
    },
    conversationLifecycle: { isDeleting: () => false },
    conversations,
    definitions,
    drafts,
    getDefaultBuddyId: () => 'default',
    inputValidation: { validate: async () => {} },
    providers,
    runInputs: { findByRunId: () => null },
    runner: { cancel: async () => true },
    runs,
    skills: { materializeForSpace: async () => [] },
    spaces,
    turnLauncher: { launch },
    turnRequests: turnRequestRepository,
  })
  disposers.push(async () => {
    await turns.dispose()
  })

  const queueRepository = createChatQueueRepository(database)
  const commands = new ChatCommandService({
    commands: createCommandRequestRepository(database),
    conversationLifecycle: { isDeleting: conversations.isDeleted },
    conversations,
    drafts,
    runs,
    spaces,
    turnLauncher: { launch },
  })
  disposers.push(async () => {
    await commands.dispose()
  })
  const commandRequests = createCommandRequestRepository(database)

  const queueOptions = (overrides: Partial<ChatQueueServiceOptions['turns']> = {}): ChatQueueServiceOptions => ({
    eventLog: { state: 'open' },
    getRunPermissionCeiling: () => undefined,
    launcher: { launch },
    queue: queueRepository,
    requests: turnRequests,
    runInputs: { findByRunId: () => null },
    runs,
    runner: {
      followUp: vi.fn(() => true),
      hasActiveExecution: () => false,
      hasDegradedCleanup: () => false,
      isStopping: false,
      steer: vi.fn(() => true),
    },
    spaces,
    turns: {
      cancel: runId => turns.cancel(runId),
      prepareStart: input => turns.prepareStart(input),
      refreshQueuedInput: input => turns.refreshQueuedInput(input),
      validatePreparedInput: (input, validateSkills) => turns.validatePreparedInput(input, validateSkills),
      ...overrides,
    },
  })
  const queueService = new ChatQueueService(queueOptions())
  disposers.push(async () => {
    queueService.dispose()
    await queueService.drain()
  })

  const seedSpace = (id: string) => spaces.create({
    additionalDirectories: [],
    createdAt: NOW,
    id,
    memoryScope: 'space_only',
    name: id,
    primaryDirectory: null,
  })
  const archiveDirect = (spaceId: string) => spaces.archive(spaceId, NOW, spaceEvent(spaceId, NOW))
  const openDraft = (draftId: string, scope: Parameters<typeof drafts.open>[0]['scope'], text: string) => drafts.open({
    draftId,
    initialContent: createBuddyUserContent(text),
    initialExecutionConfig: { approvalPolicy: 'policy', executionProfile: 'workspace_write' },
    initialModelSelection: null,
    now: NOW,
    scope,
  })
  const seedConversationWithHistory = (conversationId: string, branchId: string, spaceId: string) => {
    conversations.create({ approvalPolicy: 'policy', branchId, createdAt: NOW, executionProfile: 'workspace_write', id: conversationId, spaceId, title: conversationId })
    const messageId = `${conversationId}-message`
    const runId = `${conversationId}-run`
    conversations.createMessage({ branchId, content: { text: 'original message' }, createdAt: NOW, conversationId, id: messageId, role: 'user', runId: null })
    runs.create({
      approvalPolicy: 'policy',
      branchId,
      completedAt: NOW,
      conversationId,
      executionProfile: 'workspace_write',
      id: runId,
      model: 'model',
      piSessionFile: `/fixture/${runId}.jsonl`,
      provider: 'provider',
      purpose: 'chat',
      startedAt: NOW,
      status: 'completed',
      triggeringMessageId: messageId,
    })
    return { branchId, conversationId, messageId, runId }
  }
  const metadataService = (overrides: {
    validateTarget?: (conversation: ConversationRecord, spaceId: string) => Promise<void>
    invalidateConversation?: (conversationId: string) => Promise<{ pending: number, degraded: number }>
  } = {}) => {
    const mutations = new ConversationMutationGuard()
    return new ConversationMetadataService({
      repository: conversations,
      resolveModelSelection: async selection => selection,
      sessions: {
        invalidateConversation: overrides.invalidateConversation ?? (async () => ({ degraded: 0, pending: 0 })),
      },
      spaces,
      spaceMoves: {
        hasActiveExecution: () => false,
        hasPendingMessages: () => false,
        mutations,
        validateTarget: overrides.validateTarget ?? (async () => {}),
      },
    })
  }

  return {
    archiveDirect,
    attachments,
    commandRequests,
    commands,
    conversations,
    countConversationsInSpace: (spaceId: string) => Number((database.prepare('SELECT COUNT(*) AS count FROM conversations WHERE space_id = ?').get(spaceId) as { count: number }).count),
    database,
    drafts,
    launch,
    metadataService,
    openDraft,
    queueOptions,
    queueRepository,
    queueService,
    runs,
    seedConversationWithHistory,
    seedSpace,
    spaceService,
    spaces,
    turns,
  }
}
