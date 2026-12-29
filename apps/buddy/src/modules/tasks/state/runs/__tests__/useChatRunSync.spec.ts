import type { LocalChatApi } from '@buddy-electron/shared/localChatApi'
import type { LocalConversationTimelineItem, LocalConversationTimelinePage, LocalMessage } from '@buddy-shared/conversation/conversationApi'
import type { LocalApproval } from '@buddy-shared/permissions/approvalApi'
import type { LocalRun, LocalRunEvent } from '@buddy-shared/runs/runApi'
import { deferred } from '@buddy-tests/deferred'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, ref, watch } from 'vue'

import { projectPersistedChatTranscriptRows } from '../../../model/transcript/chatPersistedTranscriptRows'
import { projectChatTranscript } from '../../../model/transcript/chatTranscriptProjection'
import { useChatRunProjection } from '../useChatRunProjection'
import { useChatRunSync } from '../useChatRunSync'

describe('useChatRunSync', () => {
  it('presents a queued run as running from activity even if a queued snapshot arrives later', () => {
    const projection = useChatRunProjection()
    const queued = { ...run('queued-run', 'conversation-a'), status: 'queued' as const }
    const other = { ...run('other-run', 'conversation-a'), status: 'queued' as const }
    const createdAt = '2026-09-03T00:00:01.000Z'
    projection.upsertRuns([queued, other])
    projection.appendEvents([{ createdAt, runId: queued.id, sequence: 1, type: 'run.progress', payload: { phase: 'idle' } }])
    expect(projection.state.runs.value.find(item => item.id === queued.id)?.status).toBe('queued')

    projection.appendEvents([{ createdAt, runId: queued.id, sequence: 2, type: 'run.started', payload: {} }])
    projection.applySnapshot({ ...timelinePage([], null), runs: [queued, other] }, [])
    expect(projection.state.runs.value.find(item => item.id === queued.id)).toMatchObject({ status: 'running', startedAt: createdAt })
    expect(projection.state.runs.value.find(item => item.id === other.id)?.status).toBe('queued')
    expect(projection.executionRuns.value.find(item => item.id === queued.id)?.status).toBe('queued')

    projection.cancelRunPresentation(queued.id)
    projection.appendEvents([{ createdAt, runId: queued.id, sequence: 3, type: 'message.started', payload: { messageId: 'late' } }])
    expect(projection.state.runs.value.find(item => item.id === queued.id)?.status).toBe('cancelled')
    projection.upsertRuns([{ ...queued, completedAt: createdAt, status: 'failed' }])
    expect(projection.state.runs.value.find(item => item.id === queued.id)?.status).toBe('failed')
  })
  it('publishes the committed input immediately and reconciles it without duplicates or lost attachments', async () => {
    stubAnimationFrameWindow()
    const message = {
      ...timelineMessage('accepted', 'conversation-a', 'branch-conversation-a', 1),
      attachments: [{ attachmentId: 'file-1', kind: 'text' as const, mimeType: 'text/plain', name: 'report.txt', nameSource: 'file' as const, previewUrl: null, sizeBytes: 3 }],
      content: { text: 'confirmed input', resourceSnapshots: [{ resourceId: 'resource-1', attachmentId: 'file-1' }] },
    }
    let published = false
    const api = createApi({ listTimeline: async () => timelinePage(published ? [message] : [], null) })
    const sync = useChatRunSync({ activeBranchId: ref('branch-conversation-a'), activeConversationId: ref('conversation-a'), api, onError: (error) => {
      throw error
    } })
    try {
      sync.applyRunStart({ branchId: message.branchId, conversationId: message.conversationId, draftReceipt: null, run: { ...run('accepted-run', 'conversation-a'), triggeringMessageId: message.id }, runId: 'accepted-run', userMessage: message })
      expect(sync.messages.value).toEqual([message])
      expect(sync.isLoadingConversation.value).toBe(false)
      published = true
      await sync.refreshActiveConversation()
      expect(sync.messages.value).toEqual([message])
    }
    finally { sync.dispose() }
  })

  it.each(['before', 'during'] as const)('keeps unseen history when an input is accepted %s the refresh', async (timing) => {
    stubAnimationFrameWindow()
    const items = Array.from({ length: 103 }, (_, index) => ({
      ...timelineMessage(`message-${index}`, 'conversation-a', 'branch-conversation-a', 0),
      createdAt: new Date(Date.UTC(2026, 7, 14, 0, 0, index)).toISOString(),
    }))
    const latest = deferred<LocalConversationTimelinePage>()
    let published = false
    const api = createApi({
      listTimeline: async input => !published
        ? timelinePage([items[0]!], null)
        : input.cursor
          ? timelinePage(items.slice(0, 3), null)
          : latest.promise,
    })
    const sync = useChatRunSync({
      activeBranchId: ref('branch-conversation-a'),
      activeConversationId: ref('conversation-a'),
      api,
      onError: (error) => { throw error },
    })
    try {
      await sync.refreshActiveConversation()
      expect(sync.messages.value).toHaveLength(1)
      expect(sync.hasOlderMessages.value).toBe(false)
      published = true
      const refreshing = timing === 'during' ? sync.refreshActiveConversation() : null
      const accepted = items.at(-1)!
      sync.applyRunStart({
        branchId: accepted.branchId,
        conversationId: accepted.conversationId,
        draftReceipt: null,
        run: { ...run('accepted-run', 'conversation-a'), triggeringMessageId: accepted.id },
        runId: 'accepted-run',
        userMessage: accepted,
      })
      expect(sync.messages.value).toContainEqual(accepted)

      latest.resolve(timelinePage(items.slice(3), 'before-message-3'))
      await (refreshing ?? sync.refreshActiveConversation())
      expect(sync.messages.value).toHaveLength(items.length)
      expect(new Set(sync.messages.value.map(message => message.id))).toEqual(new Set(items.map(message => message.id)))
      expect(sync.hasOlderMessages.value).toBe(false)
      await sync.refreshActiveConversation()
      expect(sync.messages.value).toHaveLength(items.length)
    }
    finally {
      sync.dispose()
    }
  })

  it('refreshes scoped child approvals without adding private child events to the transcript', async () => {
    vi.useFakeTimers()
    stubAnimationFrameWindow()
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-conversation-a')
    const approval: LocalApproval = {
      id: 'child-approval',
      runId: 'child-run',
      toolCallId: 'child-write',
      kind: 'write',
      status: 'pending',
      summary: 'Write the output',
      payload: { card: 'paths', access: 'write', toolName: 'write', allowForTurn: true, grant: { owner: 'conversation', root: '/output' }, targets: [{ path: '/output/report.txt', zone: 'outside' }] },
      createdAt: '2026-08-14T00:00:01.000Z',
      resolvedAt: null,
    }
    let pending = false
    let published = false
    const api = createApi({ listTimeline: async input => timelinePage([
      timelineMessage('question', input.conversationId, input.branchId!, 1),
      ...(published && input.branchId === 'branch-conversation-a'
        ? [{
            ...timelineMessage('public-answer', input.conversationId, input.branchId, 2),
            runId: 'child-run',
            role: 'assistant' as const,
            content: { text: 'Published actor answer' },
          }]
        : []),
    ], null, [run('run-a', input.conversationId)]) })
    vi.mocked(api.approvals.list).mockImplementation(async scope => pending && scope?.conversationId === 'conversation-a' && scope.branchId === 'branch-conversation-a' ? [approval] : [])
    const sync = useChatRunSync({
      activeConversationId,
      activeBranchId,
      api,
      onError: (error) => {
        throw error
      },
    })
    try {
      await sync.refreshActiveConversation()
      expect(sync.approvals.value).toEqual([])
      pending = true
      sync.handleRunEvent({ ...event('child-run', 1), type: 'approval.requested' })
      await vi.advanceTimersByTimeAsync(100)
      expect(sync.approvals.value).toEqual([approval])
      expect(sync.runs.value.map(run => run.id)).toEqual(['run-a'])
      expect(sync.runEventBuckets.value.has('child-run')).toBe(false)
      published = true
      sync.handleRunEvent({ ...event('child-run', 2), type: 'message.completed', payload: { content: { text: 'Private event body' } } })
      await vi.advanceTimersByTimeAsync(100)
      expect(sync.messages.value.at(-1)?.content).toEqual({ text: 'Published actor answer' })
      expect(sync.runEventBuckets.value.has('child-run')).toBe(false)
      expect(JSON.stringify(sync.messages.value)).not.toContain('Private event body')
      activeBranchId.value = 'another-branch'
      await sync.refreshActiveConversation()
      expect(sync.approvals.value).toEqual([])
      activeBranchId.value = 'branch-conversation-a'
      await sync.refreshActiveConversation()
      expect(sync.approvals.value).toEqual([approval])
      pending = false
      sync.handleRunEvent({ ...event('child-run', 2), type: 'approval.resolved' })
      await vi.advanceTimersByTimeAsync(100)
      expect(sync.approvals.value).toEqual([])
      expect(sync.runEventBuckets.value.has('child-run')).toBe(false)
    }
    finally {
      sync.dispose()
      vi.useRealTimers()
    }
  })

  it('stops presentation immediately while retaining execution ownership and reconciles the final result', async () => {
    const running = run('run-a', 'conversation-a')
    const initialEvents: LocalRunEvent[] = [
      { ...event(running.id, 1), type: 'message.started', payload: { messageId: 'answer' } },
      { ...event(running.id, 2), type: 'message.delta', payload: { messageId: 'answer', delta: 'Visible answer', phase: 'answer' } },
    ]
    const question = timelineMessage(running.triggeringMessageId, running.conversationId, running.branchId, 1)
    let page = timelinePage([question], null, [running], initialEvents)
    const sync = useChatRunSync({ activeBranchId: ref(running.branchId), activeConversationId: ref(running.conversationId), api: createApi({ listTimeline: async () => page }), onError: vi.fn() })
    try {
      await sync.refreshActiveConversation()
      sync.cancelRunPresentation(running.id)
      expect(sync.runs.value[0]).toMatchObject({ status: 'cancelled', errorCode: 'RUN_CANCELLED' })
      expect(sync.executionRuns.value[0]?.status).toBe('running')
      expect(sync.messages.value.find(message => message.id === 'answer')?.content).toEqual({ text: 'Visible answer' })
      const rows = projectChatTranscript({ timelineItems: sync.timelineItems.value, runs: sync.runs.value, runEvents: sync.runEventBuckets.value.get(running.id)?.events, outputs: [] }).rows
      expect(rows.some(row => row.kind === 'activity')).toBe(false)
      const answer = rows.find(row => row.kind === 'message' && row.message.id === 'answer')
      expect(answer?.kind === 'message' ? answer.streaming : true).toBeUndefined()

      page = timelinePage([question], null, [running], [
        ...initialEvents,
        { ...event(running.id, 3), type: 'message.delta', payload: { messageId: 'answer', delta: ' late text', phase: 'answer' } },
      ])
      await sync.refreshActiveConversation()
      expect(sync.runs.value[0]?.status).toBe('cancelled')
      expect(sync.messages.value.find(message => message.id === 'answer')?.content).toEqual({ text: 'Visible answer' })

      const final = { ...timelineMessage('answer', running.conversationId, running.branchId, 2, 'assistant'), runId: running.id, content: { text: 'Final saved answer' } }
      page = timelinePage([question, final], null, [{ ...running, status: 'cancelled', completedAt: '2026-08-14T00:00:03.000Z' }])
      await sync.refreshActiveConversation()
      expect(sync.executionRuns.value[0]?.status).toBe('cancelled')
      expect(sync.messages.value.find(message => message.id === 'answer')?.content).toEqual(final.content)
    }
    finally { sync.dispose() }
  })

  it('restores authoritative presentation if the cancellation request fails', async () => {
    const running = run('run-a', 'conversation-a')
    const sync = useChatRunSync({ activeBranchId: ref(running.branchId), activeConversationId: ref(running.conversationId), api: createApi({}), onError: vi.fn() })
    try {
      await sync.refreshActiveConversation()
      sync.cancelRunPresentation(running.id)
      expect(sync.runs.value[0]?.status).toBe('cancelled')
      sync.restoreRunPresentation(running.id)
      expect(sync.runs.value[0]?.status).toBe('running')
    }
    finally { sync.dispose() }
  })

  it.each(['skipped', 'failed'] as const)('refreshes an automatic action on an older page when it becomes %s', async (status) => {
    const action: Extract<LocalConversationTimelineItem, { kind: 'extension-action' }> = {
      kind: 'extension-action',
      id: 'automatic',
      conversationId: 'task',
      branchId: 'branch',
      sourceMessageId: null,
      extensionId: 'tests.action',
      extensionName: 'Action',
      actionId: 'tests.action.run',
      title: 'Run',
      trigger: 'task:input:committed',
      status: 'running',
      message: null,
      createdAt: '2026-09-29T00:00:00.000Z',
      completedAt: null,
    }
    const manual = { ...action, id: 'manual', trigger: 'user' as const, status: 'skipped' as const }
    const latest = timelineMessage('latest', 'task', 'branch', 2)
    let completed = false
    const api = createApi({ listTimeline: async input => input.cursor
      ? timelinePage([{ ...action, status: completed ? status : 'running' }, manual], null)
      : timelinePage([latest], 'older') })
    const sync = useChatRunSync({ activeBranchId: ref('branch'), activeConversationId: ref('task'), api, onError: (error) => {
      throw error
    } })
    try {
      await sync.refreshActiveConversation()
      await sync.loadOlderMessages()
      expect(sync.timelineItems.value.find(item => item.id === action.id)).toMatchObject({ status: 'running' })
      expect(projectPersistedChatTranscriptRows(sync.timelineItems.value, [])).toHaveLength(2)
      expect(JSON.stringify(projectPersistedChatTranscriptRows(sync.timelineItems.value, []))).toContain('"id":"automatic"')
      completed = true
      await sync.refreshActiveConversation()
      expect(sync.timelineItems.value.find(item => item.id === action.id)).toMatchObject({ status })
      const rows = projectPersistedChatTranscriptRows(sync.timelineItems.value, [])
      expect(JSON.stringify(rows).includes('"id":"automatic"')).toBe(status === 'failed')
      expect(JSON.stringify(rows)).toContain('"id":"manual"')
      expect(sync.messages.value).toEqual([latest])
      expect(sync.hasOlderMessages.value).toBe(false)
    }
    finally { sync.dispose() }
  })

  it('publishes the latest page on task return and loads older history separately', async () => {
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-conversation-a')
    const older = timelineMessage('older-a', 'conversation-a', activeBranchId.value!, 1)
    const latest = timelineMessage('latest-a', 'conversation-a', activeBranchId.value!, 2)
    const pending = deferred<LocalConversationTimelinePage>()
    let restore = false
    const api = createApi({ listTimeline: async (input) => {
      if (input.conversationId === 'conversation-b')
        return timelinePage([timelineMessage('latest-b', 'conversation-b', 'branch-conversation-b', 1)], null)
      if (input.cursor)
        return restore ? pending.promise : timelinePage([older], null)
      return timelinePage([restore ? { ...latest, content: { text: 'updated while away' } } : latest], 'older')
    } })
    const sync = useChatRunSync({ activeBranchId, activeConversationId, api, onError: vi.fn() })
    try {
      await sync.refreshActiveConversation()
      await sync.loadOlderMessages()
      expect(sync.timelineItems.value.map(item => item.id)).toEqual(['older-a', 'latest-a'])
      activeConversationId.value = 'conversation-b'
      activeBranchId.value = 'branch-conversation-b'
      expect(sync.isLoadingConversation.value).toBe(true)
      await sync.refreshActiveConversation()
      expect(sync.messages.value.map(item => item.id)).toEqual(['latest-b'])
      restore = true
      activeConversationId.value = 'conversation-a'
      activeBranchId.value = 'branch-conversation-a'
      await sync.refreshActiveConversation()
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.messages.value.map(item => item.content)).toEqual([{ text: 'updated while away' }])
      expect(sync.hasOlderMessages.value).toBe(true)
      const loadingOlder = sync.loadOlderMessages()
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.isLoadingOlderMessages.value).toBe(true)
      expect(sync.timelineItems.value.map(item => item.id)).toEqual(['latest-a'])
      pending.resolve(timelinePage([older], null))
      await loadingOlder
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.messages.value.map(item => item.content)).toEqual([{ text: 'older-a' }, { text: 'updated while away' }])
      expect(sync.hasOlderMessages.value).toBe(false)
    }
    finally {
      sync.dispose()
    }
  })

  it('does not let a stale snapshot overwrite the newly active conversation', async () => {
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-conversation-a')
    const stalePage = deferred<LocalConversationTimelinePage>()
    const api = createApi({
      listTimeline: async input => input.conversationId === 'conversation-a'
        ? stalePage.promise
        : timelinePage([timelineMessage('message-b', 'conversation-b', input.branchId!, 1)], null, [run('run-b', 'conversation-b')], [event('run-b', 1)]),
    })
    const sync = useChatRunSync({
      activeBranchId,
      activeConversationId,
      api,
      onError: vi.fn(),
    })

    const staleRefresh = sync.refreshActiveConversation()
    await vi.waitUntil(() => vi.mocked(api.conversations.listTimeline).mock.calls.length === 1)
    activeConversationId.value = 'conversation-b'
    activeBranchId.value = 'branch-conversation-b'
    await sync.refreshActiveConversation()
    stalePage.resolve(timelinePage([timelineMessage('message-a', 'conversation-a', 'branch-conversation-a', 1)], null, [run('run-a', 'conversation-a')], [event('run-a', 1)]))
    await staleRefresh

    expect(sync.messages.value.map(message => message.conversationId)).toEqual(['conversation-b'])
    expect(sync.runs.value.map(run => run.id)).toEqual(['run-b'])
    expect([...sync.runEventBuckets.value.keys()]).toEqual(['run-b'])
    sync.dispose()
  })

  it('accepts global notifications only for runs owned by the active conversation', async () => {
    const animationFrames = stubAnimationFrameWindow()
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-conversation-a')
    const api = createApi({})
    const sync = useChatRunSync({
      activeBranchId,
      activeConversationId,
      api,
      onError: vi.fn(),
    })
    await sync.refreshActiveConversation()

    sync.handleRunEvent(event('run-other', 1))
    sync.handleRunEvent(event('run-a', 1))
    animationFrames.flush()
    sync.handleRunEvent(event('run-a', 2))
    activeConversationId.value = 'conversation-b'
    activeBranchId.value = 'branch-conversation-b'
    sync.handleRunEvent(event('run-a', 3))
    animationFrames.flush()

    expect(sync.runEventBuckets.value.get('run-a')?.events.map(item => item.sequence)).toEqual([1])
    sync.dispose()
  })

  it('retains a completed reply while steering continues the same running turn', async () => {
    vi.useFakeTimers()
    const animationFrames = stubAnimationFrameWindow()
    const activeRun = run('run-a', 'conversation-a')
    const initial = timelineMessage('message-conversation-a', 'conversation-a', activeRun.branchId, 1)
    const reply = {
      ...timelineMessage('assistant-a', 'conversation-a', activeRun.branchId, 2, 'assistant'),
      content: { text: '你好' },
      runId: activeRun.id,
    }
    let items: ReadonlyArray<LocalConversationTimelineItem> = [initial]
    const api = createApi({ listTimeline: async () => timelinePage(items, null, [activeRun]) })
    const sync = useChatRunSync({
      activeBranchId: ref(activeRun.branchId),
      activeConversationId: ref(activeRun.conversationId),
      api,
      onError: vi.fn(),
    })

    try {
      await sync.refreshActiveConversation()
      items = [initial, reply]
      sync.handleRunEvent({
        ...event(activeRun.id, 1),
        payload: { messageId: reply.id, role: 'assistant', phase: 'final_answer', content: reply.content },
        type: 'message.completed',
      })
      sync.handleRunEvent({
        ...event(activeRun.id, 2),
        payload: { messageId: 'assistant-continuation', delta: '继续任务', phase: 'final_answer' },
        type: 'message.delta',
      })
      animationFrames.flush()
      await vi.advanceTimersByTimeAsync(100)

      expect(sync.messages.value).toContainEqual(reply)
      expect(sync.runs.value[0]?.status).toBe('running')
      expect(sync.runEventBuckets.value.get(activeRun.id)?.events.at(-1)?.payload)
        .toMatchObject({ messageId: 'assistant-continuation', delta: '继续任务' })
    }
    finally {
      sync.dispose()
      vi.useRealTimers()
    }
  })

  it('refreshes the timeline when a streamed event sequence has a gap', async () => {
    vi.useFakeTimers()
    const animationFrames = stubAnimationFrameWindow()
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-conversation-a')
    let requestCount = 0
    const api = createApi({
      listTimeline: async () => {
        requestCount += 1
        return timelinePage(
          [timelineMessage('message-a', 'conversation-a', 'branch-conversation-a', 1)],
          null,
          [run('run-a', 'conversation-a')],
          requestCount === 1
            ? [event('run-a', 1), event('run-a', 2)]
            : [event('run-a', 1), event('run-a', 2), event('run-a', 3), event('run-a', 4)],
        )
      },
    })
    const sync = useChatRunSync({
      activeBranchId,
      activeConversationId,
      api,
      onError: vi.fn(),
    })

    try {
      await sync.refreshActiveConversation()
      vi.mocked(api.conversations.listTimeline).mockClear()

      sync.handleRunEvent({ ...event('run-a', 4), type: 'message.delta' })
      animationFrames.flush()
      await vi.advanceTimersByTimeAsync(100)

      expect(api.conversations.listTimeline).toHaveBeenCalledTimes(1)
      expect(sync.runEventBuckets.value.get('run-a')?.events.map(event => event.sequence))
        .toEqual([1, 2, 3, 4])
    }
    finally {
      sync.dispose()
      vi.useRealTimers()
    }
  })

  it('keeps streamed updates incremental without losing another run’s events', async () => {
    vi.useFakeTimers()
    const animationFrames = stubAnimationFrameWindow()
    const api = createApi({
      listTimeline: async () => timelinePage(
        [timelineMessage('message-a', 'conversation-a', 'branch-conversation-a', 1)],
        null,
        [run('run-a', 'conversation-a'), { ...run('run-b', 'conversation-a'), status: 'completed' as const }],
        [event('run-a', 1), event('run-b', 1)],
      ),
    })
    const sync = useChatRunSync({
      activeBranchId: ref<string | null>('branch-conversation-a'),
      activeConversationId: ref<string | null>('conversation-a'),
      api,
      onError: vi.fn(),
    })

    try {
      await sync.refreshActiveConversation()
      sync.handleRunEvent({ ...event('run-a', 2), type: 'tool.updated' })
      sync.handleRunEvent({ ...event('run-a', 3), type: 'message.delta' })
      animationFrames.flush()
      await vi.advanceTimersByTimeAsync(500)

      expect(api.conversations.listTimeline).toHaveBeenCalledTimes(1)
      expect(sync.runEventBuckets.value.get('run-a')?.events.map(item => item.sequence)).toEqual([1, 2, 3])
      expect(sync.runEventBuckets.value.get('run-b')?.events).toEqual([event('run-b', 1)])
    }
    finally {
      sync.dispose()
      vi.useRealTimers()
    }
  })

  it('retains refresh requests received while a snapshot is in flight', async () => {
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-conversation-a')
    const firstPage = deferred<LocalConversationTimelinePage>()
    let requestCount = 0
    const api = createApi({
      listTimeline: async () => {
        requestCount += 1
        if (requestCount === 1)
          return firstPage.promise
        return timelinePage([
          timelineMessage('message-new', 'conversation-a', 'branch-conversation-a', 2),
        ], null, [run('run-a', 'conversation-a')])
      },
    })
    const sync = useChatRunSync({
      activeBranchId,
      activeConversationId,
      api,
      onError: vi.fn(),
    })

    const firstRefresh = sync.refreshActiveConversation()
    await vi.waitUntil(() => vi.mocked(api.conversations.listTimeline).mock.calls.length === 1)
    const secondRefresh = sync.refreshActiveConversation()
    firstPage.resolve(timelinePage([
      timelineMessage('message-old', 'conversation-a', 'branch-conversation-a', 1),
    ], null, [run('run-a', 'conversation-a')]))
    await Promise.all([firstRefresh, secondRefresh])

    expect(sync.messages.value.map(item => item.id)).toEqual(['message-old', 'message-new'])
    sync.dispose()
  })

  it('starts a fresh snapshot when the same scope resets during an older flight', async () => {
    vi.stubGlobal('window', { clearTimeout, setTimeout })
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-conversation-a')
    const stalePage = deferred<LocalConversationTimelinePage>()
    let requestCount = 0
    const api = createApi({
      listTimeline: async () => {
        requestCount += 1
        if (requestCount === 2)
          return stalePage.promise
        const messageId = requestCount === 1 ? 'message-old' : 'message-replacement'
        return timelinePage([
          timelineMessage(messageId, 'conversation-a', 'branch-conversation-a', requestCount),
        ], null, [run('run-a', 'conversation-a')])
      },
    })
    const sync = useChatRunSync({
      activeBranchId,
      activeConversationId,
      api,
      onError: vi.fn(),
    })

    try {
      await sync.refreshActiveConversation()
      const staleRefresh = sync.refreshActiveConversation()
      await vi.waitUntil(() => vi.mocked(api.conversations.listTimeline).mock.calls.length === 2)
      sync.applyEditedTurn({
        branchId: 'branch-conversation-a',
        conversationId: 'conversation-a',
        draftReceipt: null,
        userMessage: null,
        run: run('run-replacement', 'conversation-a'),
        runId: 'run-replacement',
      }, 'message-old')
      await sync.refreshActiveConversation()
      stalePage.resolve(timelinePage([
        timelineMessage('message-stale', 'conversation-a', 'branch-conversation-a', 2),
      ], null, [run('run-a', 'conversation-a')]))
      await staleRefresh

      expect(api.conversations.listTimeline).toHaveBeenCalledTimes(3)
      expect(sync.messages.value.map(item => item.id)).toEqual(['message-replacement'])
    }
    finally {
      sync.dispose()
    }
  })

  it('lets a snapshot-only refresh finish while an existing refresh loads run events', async () => {
    const active = run('run-a', 'conversation-a')
    const message = timelineMessage('message-a', active.conversationId, active.branchId, 1)
    const pageRequested = deferred<void>()
    const eventPage = deferred<{ events: LocalRunEvent[], nextSequence: null }>()
    const api = createApi({ listTimeline: async () => ({
      ...timelinePage([message], null, [active]),
      eventWindows: [{ runId: active.id, throughSequence: 1, count: 1 }],
    }) })
    api.conversations.readEventPage = () => {
      pageRequested.resolve()
      return eventPage.promise
    }
    const onError = vi.fn()
    const sync = useChatRunSync({ activeBranchId: ref(active.branchId), activeConversationId: ref(active.conversationId), api, onError })
    const fullRefresh = sync.refreshActiveConversation()
    try {
      await pageRequested.promise
      const snapshot = sync.refreshActiveConversation({ waitForEvents: false })
      const pendingFullRefresh = Symbol('pending')
      const snapshotOutcome = await Promise.race([
        snapshot,
        new Promise<typeof pendingFullRefresh>(resolve => setImmediate(() => resolve(pendingFullRefresh))),
      ])
      expect(snapshotOutcome).toBeUndefined()
      expect(sync.messages.value.map(item => item.id)).toEqual([message.id])
      expect(sync.runEventBuckets.value.get(active.id)?.events ?? []).toEqual([])
      expect(sync.isLoadingConversation.value).toBe(true)
      eventPage.resolve({ events: [event(active.id, 1)], nextSequence: null })
      await fullRefresh
      expect(sync.isLoadingConversation.value).toBe(false)
    }
    finally {
      eventPage.resolve({ events: [event(active.id, 1)], nextSequence: null })
      await fullRefresh
      sync.dispose()
    }
    expect(onError).not.toHaveBeenCalled()
  })

  it('keeps the live tail separate during a jump and joins forward pages without gaps or duplicate boundaries', async () => {
    const row = (index: number) => timelineMessage(String(index), 'a', 'branch-a', index)
    let published = false
    const api = createApi({ listTimeline: async (input) => {
      if (input.anchorMessageId === '1')
        return { ...timelinePage([row(1), row(2)], null), newerCursor: 'next' }
      if (input.newerCursor === 'next')
        return { ...timelinePage([row(2), row(3), row(4)], 'older'), newerCursor: 'end' }
      return timelinePage(published ? [row(4), row(5)] : [row(4)], 'older')
    } })
    const sync = useChatRunSync({
      activeBranchId: ref('branch-a'),
      activeConversationId: ref('a'),
      api,
      onError: (error) => {
        throw error
      },
    })
    try {
      await sync.refreshActiveConversation()
      await sync.seekMessage('1', () => true)
      expect(sync.hasNewerMessages.value).toBe(true)
      expect(sync.hasOlderMessages.value).toBe(false)
      published = true
      await sync.refreshActiveConversation()
      expect(sync.latestItemId.value).toBe('5')
      expect(sync.messages.value.map(message => message.id)).toEqual(['1', '2'])
      await sync.loadNewerMessages()
      expect(sync.messages.value.map(message => message.id)).toEqual(['1', '2', '3', '4', '5'])
      expect(sync.hasOlderMessages.value).toBe(false)
      expect(sync.hasNewerMessages.value).toBe(false)
    }
    finally { sync.dispose() }
  })

  it('hydrates only the expanded event and retains the result across unchanged snapshots', async () => {
    const gate = deferred<void>()
    const summary = { ...event('a', 7), type: 'message.block.completed', detailDeferred: true as const, payload: { kind: 'reasoning', messageId: 'answer', contentIndex: 0 } }
    const detail = { ...event('a', 7), type: summary.type, payload: { ...summary.payload, content: 'details' } }
    const api = createApi({ listTimeline: async () => ({
      ...timelinePage([], null, [{ ...run('a', 'a'), status: 'completed' }], [summary]),
      eventWindows: [{ runId: 'a', count: 3, throughSequence: 10, summarized: true }],
    }) })
    const reads: number[][] = []
    api.conversations.readEventPage = async ({ afterSequence, throughSequence }) => {
      reads.push([afterSequence, throughSequence])
      await gate.promise
      return { events: [detail], nextSequence: null }
    }
    const sync = useChatRunSync({ activeBranchId: ref('branch-a'), activeConversationId: ref('a'), api, onError: vi.fn() })
    try {
      await sync.refreshActiveConversation()
      expect(sync.runEventBuckets.value.get('a')?.events).toEqual([summary])
      expect(reads).toEqual([])
      const opening = sync.loadActivityDetail([{ runId: 'a', sequence: 7 }])
      const reopened = sync.loadActivityDetail([{ runId: 'a', sequence: 7 }])
      gate.resolve()
      await Promise.all([opening, reopened])
      await sync.refreshActiveConversation()
      await sync.loadActivityDetail([{ runId: 'a', sequence: 7 }])
      expect(sync.runEventBuckets.value.get('a')?.events).toEqual([detail])
      expect(reads).toEqual([[6, 7]])
    }
    finally { sync.dispose() }
  })

  it('hydrates interrupted reasoning in bounded pages and preserves intervening whitespace', async () => {
    const payload = { kind: 'reasoning', messageId: 'answer', contentIndex: 0 }
    const details = ['hello', ' ', 'world'].map((delta, index) => ({
      ...event('a', index + 1),
      type: 'message.block.delta',
      payload: { ...payload, delta },
    }))
    const summaries = details.map(item => ({ ...item, detailDeferred: true as const, payload }))
    const api = createApi({ listTimeline: async () => ({
      ...timelinePage([], null, [{ ...run('a', 'a'), status: 'cancelled' }], summaries),
      eventWindows: [{ runId: 'a', count: 3, throughSequence: 3, summarized: true }],
    }) })
    const pages: number[][] = []
    api.conversations.readEventPage = async ({ afterSequence, throughSequence }) => {
      pages.push([afterSequence, throughSequence])
      const end = Math.min(afterSequence + 2, throughSequence)
      return { events: details.slice(afterSequence, end), nextSequence: end < throughSequence ? end : null }
    }
    const sync = useChatRunSync({ activeBranchId: ref('branch-a'), activeConversationId: ref('a'), api, onError: vi.fn() })
    try {
      await sync.refreshActiveConversation()
      await sync.loadActivityDetail(summaries.toReversed())
      expect(sync.runEventBuckets.value.get('a')?.events).toEqual(details)
      expect(pages).toEqual([[0, 3], [2, 3]])
    }
    finally { sync.dispose() }
  })

  it('keeps loading until the active event window replays and isolates late events across quick switches', async () => {
    const activeConversationId = ref('a')
    const activeBranchId = ref('branch-a')
    const gates = { a: deferred<void>(), b: deferred<void>() }
    const started = { a: deferred<void>(), b: deferred<void>() }
    const api = createApi({ listTimeline: async ({ conversationId: id }) => ({
      ...timelinePage([timelineMessage(`answer-${id}`, id, `branch-${id}`, 2, 'assistant')], null, [run(id, id)]),
      eventWindows: [{ runId: id, count: 1, throughSequence: 1 }],
    }) })
    api.conversations.readEventPage = async ({ runId }) => {
      const id = runId as keyof typeof gates
      started[id].resolve()
      await gates[id].promise
      return { events: [event(runId, 1)], nextSequence: null }
    }
    const onError = vi.fn()
    const sync = useChatRunSync({ activeBranchId, activeConversationId, api, onError })
    try {
      const stale = sync.refreshActiveConversation()
      await vi.waitUntil(() => sync.messages.value[0]?.id === 'answer-a')
      expect(sync.isLoadingConversation.value).toBe(true)
      activeConversationId.value = 'b'
      activeBranchId.value = 'branch-b'
      await sync.refreshActiveConversation({ waitForEvents: false })
      await started.b.promise
      gates.a.resolve()
      await stale
      expect(sync.messages.value[0]?.id).toBe('answer-b')
      expect(sync.isLoadingConversation.value).toBe(true)
      expect(sync.runEventBuckets.value.has('a')).toBe(false)
      gates.b.resolve()
      await vi.waitUntil(() => !sync.isLoadingConversation.value)
      expect(sync.runEventBuckets.value.get('b')?.events).toEqual([event('b', 1)])
      expect(onError).not.toHaveBeenCalled()
    }
    finally {
      gates.a.resolve()
      gates.b.resolve()
      sync.dispose()
    }
  })

  it.each([true, false])('keeps the transcript visible when a changed event window retries (recovered: %s)', async (recover) => {
    vi.useFakeTimers()
    stubAnimationFrameWindow()
    const active = run('run-a', 'conversation-a')
    const api = createApi({ listTimeline: async () => ({
      ...timelinePage([timelineMessage('answer', active.conversationId, active.branchId, 2, 'assistant')], null, [active]),
      eventWindows: [{ runId: active.id, count: 1, throughSequence: 1 }],
    }) })
    const events = [event(active.id, 1)]
    api.conversations.readEventPage = vi.fn()
      .mockResolvedValueOnce({ events: [], nextSequence: null })
      .mockResolvedValue({ events: recover ? events : [], nextSequence: null })
    const onError = vi.fn()
    const sync = useChatRunSync({ activeBranchId: ref(active.branchId), activeConversationId: ref(active.conversationId), api, onError })
    try {
      await sync.refreshActiveConversation()
      expect(sync.isLoadingConversation.value).toBe(false)
      await vi.runAllTimersAsync()
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.messages.value[0]?.id).toBe('answer')
      if (recover)
        expect(sync.runEventBuckets.value.get(active.id)?.events).toEqual(events)
      else
        expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'SOURCE_CHANGED' }))
    }
    finally {
      sync.dispose()
      vi.useRealTimers()
    }
  })

  it('keeps the transcript and clears loading when initial event detail reads fail, then recovers on refresh', async () => {
    const active = run('run-a', 'conversation-a')
    const message = timelineMessage('message-a', active.conversationId, active.branchId, 1)
    const events = [event(active.id, 1)]
    const detailError = new Error('EVENT_DETAIL_UNAVAILABLE')
    const api = createApi({ listTimeline: async () => ({
      ...timelinePage([message], null, [active]),
      eventWindows: [{ runId: active.id, throughSequence: 1, count: 1 }],
    }) })
    api.conversations.readEventPage = vi.fn()
      .mockRejectedValueOnce(detailError)
      .mockResolvedValue({ events, nextSequence: null })
    const onError = vi.fn()
    const sync = useChatRunSync({
      activeBranchId: ref(active.branchId),
      activeConversationId: ref(active.conversationId),
      api,
      onError,
    })
    try {
      await sync.refreshActiveConversation()

      expect(sync.messages.value.map(item => item.id)).toEqual([message.id])
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.conversationLoadFailed.value).toBe(false)
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError).toHaveBeenCalledWith(detailError)
      expect(sync.runEventBuckets.value.get(active.id)?.events ?? []).toEqual([])

      await sync.refreshActiveConversation()

      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.conversationLoadFailed.value).toBe(false)
      expect(sync.messages.value.map(item => item.id)).toEqual([message.id])
      expect(sync.runEventBuckets.value.get(active.id)?.events).toEqual(events)
      expect(api.conversations.readEventPage).toHaveBeenCalledTimes(2)
      expect(onError).toHaveBeenCalledTimes(1)
    }
    finally {
      sync.dispose()
    }
  })

  it('loads only the missing suffix and retains a terminal run until its compacted page arrives', async () => {
    stubAnimationFrameWindow()
    const active = run('run-a', 'conversation-a')
    let sequences = [1, 2]
    let compacted = false
    const started = deferred<void>()
    const gate = deferred<void>()
    const api = createApi({ listTimeline: async () => ({
      ...timelinePage([], null, [compacted ? { ...active, status: 'completed' } : active]),
      eventWindows: [{ runId: active.id, throughSequence: sequences.at(-1)!, count: sequences.length }],
    }) })
    const cursors: number[] = []
    api.conversations.readEventPage = async (input) => {
      cursors.push(input.afterSequence)
      if (compacted) {
        started.resolve()
        await gate.promise
      }
      const events = sequences.filter(n => n > input.afterSequence).map(n => event(active.id, n))
      return { events, nextSequence: null }
    }
    const errors: unknown[] = []
    const sync = useChatRunSync({ activeBranchId: ref(active.branchId), activeConversationId: ref(active.conversationId), api, onError: error => errors.push(error) })
    try {
      await sync.refreshActiveConversation()
      await sync.refreshActiveConversation()
      sequences.push(3)
      await sync.refreshActiveConversation()
      expect(errors).toEqual([])
      expect(cursors).toEqual([0, 2])
      compacted = true
      sequences = [2, 4]
      const refresh = sync.refreshActiveConversation()
      await started.promise
      expect(sync.runEventBuckets.value.get(active.id)?.events.map(row => row.sequence)).toEqual([1, 2, 3])
      gate.resolve()
      await refresh
      expect(sync.runEventBuckets.value.get(active.id)?.events.map(row => row.sequence)).toEqual([2, 4])
    }
    finally {
      gate.resolve()
      sync.dispose()
    }
  })

  it('resolves a snapshot refresh before paged events when no refresh is already running', async () => {
    const active = run('run-a', 'conversation-a')
    const eventsReady = deferred<void>()
    const api = createApi({ listTimeline: async () => ({
      ...timelinePage([], null, [active]),
      eventWindows: [{ runId: active.id, throughSequence: 1, count: 1 }],
    }) })
    api.conversations.readEventPage = async () => {
      await eventsReady.promise
      return { events: [event(active.id, 1)], nextSequence: null }
    }
    const sync = useChatRunSync({
      activeBranchId: ref(active.branchId),
      activeConversationId: ref(active.conversationId),
      api,
      onError: vi.fn(),
    })
    try {
      await sync.refreshActiveConversation({ waitForEvents: false })
      expect(sync.isLoadingConversation.value).toBe(true)
      expect(sync.runs.value.map(item => item.id)).toEqual([active.id])
      expect(sync.runEventBuckets.value.get(active.id)?.events.map(row => row.sequence) ?? []).toEqual([])
      eventsReady.resolve()
      await sync.refreshActiveConversation()
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.runEventBuckets.value.get(active.id)?.events.map(row => row.sequence)).toEqual([1])
    }
    finally {
      eventsReady.resolve()
      sync.dispose()
    }
  })

  it('bounds concurrent runs, advances independent cursors and waits for the slowest window', async () => {
    const runs = Array.from({ length: 6 }, (_, i) => run(`run-${i}`, 'conversation-a'))
    const gates = runs.map(() => deferred<void>())
    const calls: string[] = []
    const api = createApi({
      listTimeline: async () => ({
        ...timelinePage([], null, runs),
        eventWindows: runs.map(({ id }) => ({ runId: id, throughSequence: 2, count: 2 })),
      }),
    })
    api.conversations.readEventPage = async ({ runId, afterSequence }) => {
      calls.push(`${runId}:${afterSequence}`)
      if (!afterSequence)
        await gates[runs.findIndex(r => r.id === runId)]!.promise
      return { events: [event(runId, afterSequence + 1)], nextSequence: afterSequence ? null : 1 }
    }
    const sync = useChatRunSync({ activeBranchId: ref(runs[0]!.branchId), activeConversationId: ref('conversation-a'), api, onError: vi.fn() })
    try {
      await sync.refreshActiveConversation({ waitForEvents: false })
      expect(calls).toEqual(['run-0:0', 'run-1:0', 'run-2:0', 'run-3:0'])
      gates[2]!.resolve()
      await vi.waitFor(() => expect(calls.slice(4)).toEqual(['run-2:1', 'run-4:0']))
      expect(sync.isLoadingConversation.value).toBe(true)
      const done = sync.refreshActiveConversation()
      gates.forEach(gate => gate.resolve())
      await done
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(calls).toHaveLength(12)
      for (const { id } of runs)
        expect(sync.runEventBuckets.value.get(id)?.events.map(item => item.sequence)).toEqual([1, 2])
    }
    finally {
      gates.forEach(gate => gate.resolve())
      sync.dispose()
    }
  })

  it('keeps loading covered until running run events load while skipping summarized windows', async () => {
    const completed = { ...run('run-done', 'conversation-a'), status: 'completed' as const }
    const running = run('run-active', 'conversation-a')
    const message = timelineMessage('message-a', running.conversationId, running.branchId, 1, 'assistant')
    const summaryEvent = { ...event(completed.id, 1), type: 'tool.started' }
    const toolEvent = { ...event(running.id, 1), type: 'tool.started' }
    const eventsReady = deferred<void>()
    const api = createApi({
      listTimeline: async () => ({
        ...timelinePage([message], null, [completed, running]),
        runEvents: [summaryEvent],
        eventWindows: [
          { runId: completed.id, throughSequence: 1, count: 1, summarized: true as const },
          { runId: running.id, throughSequence: 1, count: 1 },
        ],
      }),
    })
    api.conversations.readEventPage = vi.fn(async () => {
      await eventsReady.promise
      return { events: [toolEvent], nextSequence: null }
    })
    const sync = useChatRunSync({ activeBranchId: ref(running.branchId), activeConversationId: ref(running.conversationId), api, onError: vi.fn() })
    const readyWithEvents: boolean[] = []
    const stop = watch(sync.isLoadingConversation, (loading) => {
      if (!loading)
        readyWithEvents.push(sync.runEventBuckets.value.get(running.id)?.events.includes(toolEvent) ?? false)
    }, { flush: 'sync' })
    try {
      await sync.refreshActiveConversation({ waitForEvents: false })
      expect(sync.isLoadingConversation.value).toBe(true)
      expect(sync.runEventBuckets.value.get(completed.id)?.events).toEqual([summaryEvent])
      expect(sync.runEventBuckets.value.get(running.id)?.events ?? []).toEqual([])
      eventsReady.resolve()
      await sync.refreshActiveConversation()
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.runEventBuckets.value.get(running.id)?.events).toEqual([toolEvent])
      expect(readyWithEvents).toEqual([true])
      expect(api.conversations.readEventPage).toHaveBeenCalledTimes(1)
      expect(api.conversations.readEventPage).toHaveBeenCalledWith(expect.objectContaining({ runId: running.id }))
    }
    finally {
      eventsReady.resolve()
      stop()
      sync.dispose()
    }
  })

  it('does not commit an in-flight event page after the conversation changes', async () => {
    const active = run('run-a', 'conversation-a')
    const other = run('run-b', 'conversation-b')
    const gate = deferred<void>()
    let started = false
    const activeConversationId = ref<string | null>(active.conversationId)
    const activeBranchId = ref<string | null>(active.branchId)
    const api = createApi({
      listTimeline: async input => input.conversationId === active.conversationId
        ? {
            ...timelinePage([], null, [active]),
            eventWindows: [{ runId: active.id, throughSequence: 1, count: 1 }],
          }
        : {
            ...timelinePage([], null, [other]),
            eventWindows: [{ runId: other.id, throughSequence: 1, count: 1 }],
          },
    })
    api.conversations.readEventPage = async (input) => {
      if (input.runId === active.id) {
        started = true
        await gate.promise
      }
      return { events: [event(input.runId, 1)], nextSequence: null }
    }
    const sync = useChatRunSync({ activeBranchId, activeConversationId, api, onError: vi.fn() })
    try {
      const stale = sync.refreshActiveConversation()
      await vi.waitUntil(() => started)
      activeConversationId.value = other.conversationId
      activeBranchId.value = other.branchId
      gate.resolve()
      await stale
      await sync.refreshActiveConversation()
      expect(sync.runEventBuckets.value.has(active.id)).toBe(false)
      expect(sync.runEventBuckets.value.get(other.id)?.events.map(row => row.sequence)).toEqual([1])
    }
    finally {
      gate.resolve()
      sync.dispose()
    }
  })

  it('replaces compacted events when an active run becomes terminal', async () => {
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-conversation-a')
    let requestCount = 0
    const api = createApi({
      listTimeline: async () => {
        requestCount += 1
        const active = run('run-a', 'conversation-a')
        const currentRun = requestCount === 1
          ? active
          : { ...active, completedAt: '2026-08-14T00:00:03.000Z', status: 'completed' as const }
        return timelinePage(
          [timelineMessage('message-a', 'conversation-a', 'branch-conversation-a', 1)],
          null,
          [currentRun],
          requestCount === 1
            ? [event('run-a', 1), event('run-a', 2)]
            : [event('run-a', 3)],
        )
      },
    })
    const sync = useChatRunSync({
      activeBranchId,
      activeConversationId,
      api,
      onError: vi.fn(),
    })

    await sync.refreshActiveConversation()
    await sync.refreshActiveConversation()

    expect(sync.runEventBuckets.value.get('run-a')?.events.map(item => item.sequence)).toEqual([3])
    sync.dispose()
  })

  it('refreshes the final message when a terminal event follows a stale terminal snapshot', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { clearTimeout, setTimeout })
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-conversation-a')
    const activeRun = run('run-a', 'conversation-a')
    const completedRun = {
      ...activeRun,
      completedAt: '2026-08-14T00:00:03.000Z',
      status: 'completed' as const,
    }
    let requestCount = 0
    const api = createApi({
      listTimeline: async () => {
        requestCount += 1
        return timelinePage([
          timelineMessage('message-a', 'conversation-a', 'branch-conversation-a', 1),
          ...(requestCount >= 3
            ? [timelineMessage(
                'assistant-a',
                'conversation-a',
                'branch-conversation-a',
                3,
                'assistant',
              )]
            : []),
        ], null, [requestCount === 1 ? activeRun : completedRun])
      },
    })
    const sync = useChatRunSync({
      activeBranchId,
      activeConversationId,
      api,
      onError: vi.fn(),
    })

    try {
      await sync.refreshActiveConversation()
      await sync.refreshActiveConversation()
      expect(sync.messages.value.map(item => item.id)).toEqual(['message-a'])

      sync.handleRunEvent({ ...event('run-a', 2), type: 'run.completed' })
      await vi.advanceTimersByTimeAsync(100)

      expect(api.conversations.listTimeline).toHaveBeenCalledTimes(3)
      expect(sync.messages.value.map(item => item.id)).toEqual(['message-a', 'assistant-a'])
    }
    finally {
      sync.dispose()
      vi.useRealTimers()
    }
  })

  it('merges older pages and tail refreshes without losing history, events or cursor progress', async () => {
    let refreshed = false
    const api = createApi({
      listTimeline: async input => input.cursor
        ? timelinePage([
            timelineMessage('message-1', 'conversation-a', 'branch-conversation-a', 1),
            compaction('compact-1', 'conversation-a', 'branch-conversation-a', 2),
            timelineMessage('message-2', 'conversation-a', 'branch-conversation-a', 3),
            timelineMessage('message-3', 'conversation-a', 'branch-conversation-a', 4),
          ], null, [], [event('run-a', 1)])
        : timelinePage([
            timelineMessage('message-3', 'conversation-a', 'branch-conversation-a', 4),
            timelineMessage('message-4', 'conversation-a', 'branch-conversation-a', 5),
            ...(refreshed ? [timelineMessage('message-5', 'conversation-a', 'branch-conversation-a', 6)] : []),
          ], 'cursor-before-message-3', [run('run-a', 'conversation-a')], [event('run-a', refreshed ? 3 : 2)]),
    })
    const sync = useChatRunSync({
      activeBranchId: ref('branch-conversation-a'),
      activeConversationId: ref('conversation-a'),
      api,
      onError: vi.fn(),
    })

    try {
      await sync.refreshActiveConversation()
      expect(sync.hasOlderMessages.value).toBe(true)
      await expect(sync.loadOlderMessages()).resolves.toBe(true)
      expect(sync.messages.value.map(item => item.id))
        .toEqual(['message-1', 'message-2', 'message-3', 'message-4'])
      expect(sync.timelineItems.value.map(item => `${item.kind}:${item.id}`)).toEqual([
        'message:message-1',
        'compaction:compact-1',
        'message:message-2',
        'message:message-3',
        'message:message-4',
      ])
      expect(sync.runEventBuckets.value.get('run-a')?.events.map(item => item.sequence)).toEqual([1, 2])
      expect(sync.hasOlderMessages.value).toBe(false)

      refreshed = true
      await sync.refreshActiveConversation()

      expect(sync.messages.value.map(item => item.id))
        .toEqual(['message-1', 'message-2', 'message-3', 'message-4', 'message-5'])
      expect(sync.runEventBuckets.value.get('run-a')?.events.map(item => item.sequence)).toEqual([1, 2, 3])
      expect(sync.hasOlderMessages.value).toBe(false)
    }
    finally {
      sync.dispose()
    }
  })

  it.each([
    { mutation: 'edit', outcome: 'success' },
    { mutation: 'edit', outcome: 'failure' },
    { mutation: 'regenerate', outcome: 'success' },
    { mutation: 'regenerate', outcome: 'failure' },
  ] as const)('keeps the $mutation branch visible across background refresh $outcome and trims its replaced history', async ({ mutation, outcome }) => {
    vi.stubGlobal('window', { clearTimeout, setTimeout })
    const activeConversationId = ref<string | null>('conversation-a')
    const activeBranchId = ref<string | null>('branch-a')
    const pending = deferred<LocalConversationTimelinePage>()
    const ancestorRun = { ...run('ancestor-run', 'conversation-a'), branchId: 'branch-a', triggeringMessageId: 'message-1', status: 'completed' as const }
    const sourceRun = { ...ancestorRun, id: 'source-run', triggeringMessageId: 'message-2' }
    const events: LocalRunEvent[] = [ancestorRun, sourceRun].map(run => ({ ...event(run.id, 1), type: 'context.usage.updated' }))
    const changes = [ancestorRun, sourceRun].map(run => ({ changeSetId: `changes-${run.id}`, conversationId: run.conversationId, coverage: 'complete' as const, fileCount: 1, runId: run.id, status: 'completed' as const, updatedAt: run.startedAt }))
    const outputs = [ancestorRun, sourceRun].map(run => ({
      createdAt: run.startedAt,
      runId: run.id,
      sourceToolCallId: `tool-${run.id}`,
      artifacts: [{ artifactId: `artifact-${run.id}`, conversationId: run.conversationId, createdAt: run.startedAt, updatedAt: run.startedAt, runId: run.id, sourceToolCallId: `tool-${run.id}`, sourceArtifactId: null, kind: 'file' as const, mimeType: 'text/plain', name: 'report.txt', path: `/workspace/${run.id}/report.txt`, previewUrl: null, sizeBytes: 1 }],
    }))
    const retained = [
      timelineMessage('message-1', 'conversation-a', 'branch-a', 1),
      { ...timelineMessage('ancestor-answer', 'conversation-a', 'branch-a', 2, 'assistant'), runId: ancestorRun.id },
      { ...timelineMessage('public-child-answer', 'conversation-a', 'branch-a', 2, 'assistant'), runId: 'child-run' },
      compaction('compact-before', 'conversation-a', 'branch-a', 2),
    ]
    const trailingTool = { ...timelineMessage('trailing-tool', 'conversation-a', 'branch-a', 2, 'tool'), runId: ancestorRun.id }
    const originalInput = timelineMessage('message-2', 'conversation-a', 'branch-a', 3)
    const editedInput = timelineMessage('message-edited', 'conversation-a', 'branch-replacement', 6)
    const api = createApi({
      listTimeline: async input => input.branchId === 'branch-a'
        ? {
            ...timelinePage([
              ...retained,
              trailingTool,
              originalInput,
              compaction('compact-after', 'conversation-a', 'branch-a', 4),
              { ...timelineMessage('assistant-1', 'conversation-a', 'branch-a', 5, 'assistant'), runId: sourceRun.id },
            ], null, [ancestorRun, sourceRun], events),
            changeSets: changes,
            outputs,
          }
        : pending.promise,
    })
    const onError = vi.fn()
    const sync = useChatRunSync({ activeBranchId, activeConversationId, api, onError })
    try {
      await sync.refreshActiveConversation()
      expect(sync.isLoadingConversation.value).toBe(false)

      const ancestorBucket = sync.runEventBuckets.value.get(ancestorRun.id)
      activeBranchId.value = 'branch-replacement'
      const turn = {
        branchId: 'branch-replacement',
        conversationId: 'conversation-a',
        draftReceipt: null,
        userMessage: mutation === 'edit' ? editedInput : null,
        run: {
          ...run('run-replacement', 'conversation-a'),
          branchId: 'branch-replacement',
          triggeringMessageId: mutation === 'edit' ? editedInput.id : originalInput.id,
        },
        runId: 'run-replacement',
      }
      if (mutation === 'edit')
        sync.applyEditedTurn(turn, originalInput.id)
      else
        sync.applyRegeneratedTurn(turn)
      const expected = mutation === 'edit' ? [...retained, editedInput] : [...retained, trailingTool, originalInput]
      expect(sync.timelineItems.value).toEqual(expected)
      expect(sync.runs.value).toEqual([ancestorRun, turn.run])
      expect(sync.runEventBuckets.value.get(ancestorRun.id)).toBe(ancestorBucket)
      expect(sync.runEventBuckets.value.has(sourceRun.id)).toBe(false)
      sync.handleRunEvent({ ...event('child-run', 1), type: 'message.completed', payload: { content: { text: 'Private child event' } } })
      expect(sync.runEventBuckets.value.has('child-run')).toBe(false)
      expect(sync.runSignalEvents.value).toEqual([events[0]])
      expect(sync.runOutputs.value).toEqual([outputs[0]])
      expect(sync.changeSets.value).toEqual([changes[0]])
      expect(sync.isLoadingConversation.value).toBe(false)

      const refreshing = sync.refreshActiveConversation()
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.timelineItems.value).toEqual(expected)
      const error = new Error('Background refresh unavailable')
      if (outcome === 'success')
        pending.resolve({ ...timelinePage(expected, null, [ancestorRun, turn.run], [events[0]!]), outputs: [outputs[0]!], changeSets: [changes[0]!] })
      else
        pending.reject(error)
      await refreshing
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.timelineItems.value).toEqual(expected)
      expect(onError.mock.calls).toEqual(outcome === 'success' ? [] : [[error]])
      expect(sync.runs.value).toEqual([ancestorRun, turn.run])
      expect(sync.runSignalEvents.value).toEqual([events[0]])
      expect(sync.runOutputs.value).toEqual([outputs[0]])
      expect(sync.changeSets.value).toEqual([changes[0]])

      activeBranchId.value = 'branch-other'
      expect(sync.isLoadingConversation.value).toBe(true)
    }
    finally {
      sync.dispose()
    }
  })

  it('retains the loaded history range while rebasing pagination onto a regenerated branch', async () => {
    stubAnimationFrameWindow()
    const activeBranchId = ref('branch-a')
    const items = Array.from({ length: 203 }, (_, index) => ({
      ...timelineMessage(`message-${index}`, 'conversation-a', 'branch-a', 0),
      createdAt: new Date(Date.UTC(2026, 7, 14, 0, 0, index)).toISOString(),
    }))
    const latest = deferred<LocalConversationTimelinePage>()
    const earlier = deferred<LocalConversationTimelinePage>()
    const api = createApi({ listTimeline: async (input) => {
      if (input.branchId === 'branch-a')
        return input.cursor ? timelinePage(items.slice(4, 104), 'parent-before-4') : timelinePage(items.slice(104), 'parent-before-104')
      if (!input.cursor)
        return latest.promise
      if (input.cursor === 'replacement-before-103')
        return earlier.promise
      if (input.cursor === 'replacement-before-3')
        return timelinePage(items.slice(0, 3), null)
      throw new Error('Pagination reused a cursor from another branch')
    } })
    const onError = vi.fn()
    const sync = useChatRunSync({ activeBranchId, activeConversationId: ref('conversation-a'), api, onError })
    try {
      await sync.refreshActiveConversation()
      await sync.loadOlderMessages()
      expect(sync.timelineItems.value).toEqual(items.slice(4))
      activeBranchId.value = 'branch-replacement'
      const nextRun = { ...run('run-replacement', 'conversation-a'), branchId: activeBranchId.value, triggeringMessageId: items.at(-1)!.id }
      sync.applyRegeneratedTurn({ branchId: activeBranchId.value, conversationId: 'conversation-a', draftReceipt: null, userMessage: null, runId: nextRun.id, run: nextRun })
      expect(sync.hasOlderMessages.value).toBe(true)
      expect(sync.timelineItems.value).toEqual(items.slice(4))
      expect(await sync.loadOlderMessages()).toBe(false)

      const refreshing = sync.refreshActiveConversation()
      latest.resolve(timelinePage(items.slice(103), 'replacement-before-103', [nextRun]))
      await vi.waitUntil(() => vi.mocked(api.conversations.listTimeline).mock.calls.some(([input]) => input.cursor === 'replacement-before-103'))
      expect(sync.isLoadingConversation.value).toBe(false)
      expect(sync.hasOlderMessages.value).toBe(true)
      expect(sync.timelineItems.value).toEqual(items.slice(4))
      earlier.resolve(timelinePage(items.slice(3, 103), 'replacement-before-3'))
      await refreshing
      expect(sync.timelineItems.value).toEqual(items.slice(3))
      expect(await sync.loadOlderMessages()).toBe(true)
      expect(sync.timelineItems.value).toEqual(items)
      expect(sync.hasOlderMessages.value).toBe(false)
      expect(onError).not.toHaveBeenCalled()
    }
    finally { sync.dispose() }
  })

  it('ignores a failed snapshot after disposal and retains the last projection', async () => {
    const pending = deferred<LocalConversationTimelinePage>()
    const initial = timelinePage([timelineMessage('saved', 'conversation-a', 'branch-a', 1)], null)
    const api = createApi({ listTimeline: async () => initial })
    const errors: unknown[] = []
    const sync = useChatRunSync({
      activeBranchId: ref('branch-a'),
      activeConversationId: ref('conversation-a'),
      api,
      onError: error => errors.push(error),
    })
    await sync.refreshActiveConversation()
    vi.mocked(api.conversations.listTimeline).mockReturnValue(pending.promise)
    const refresh = sync.refreshActiveConversation()
    const queuedRefresh = sync.refreshActiveConversation()
    sync.dispose()
    pending.reject(new Error('Late snapshot unavailable'))
    await Promise.all([refresh, queuedRefresh])
    await sync.refreshActiveConversation()
    expect(sync.messages.value.map(item => item.id)).toEqual(['saved'])
    expect(errors).toEqual([])
    expect(api.conversations.listTimeline).toHaveBeenCalledTimes(2)
  })

  it.each(['success', 'failure'] as const)('ignores an older page %s after disposal', async (outcome) => {
    const pending = deferred<LocalConversationTimelinePage>()
    const api = createApi({
      listTimeline: async input => input.cursor
        ? pending.promise
        : timelinePage([timelineMessage('tail', 'conversation-a', 'branch-a', 2)], 'older'),
    })
    const errors: unknown[] = []
    const sync = useChatRunSync({
      activeBranchId: ref('branch-a'),
      activeConversationId: ref('conversation-a'),
      api,
      onError: error => errors.push(error),
    })
    await sync.refreshActiveConversation()
    const older = sync.loadOlderMessages()
    sync.dispose()
    if (outcome === 'success')
      pending.resolve(timelinePage([timelineMessage('late', 'conversation-a', 'branch-a', 1)], null))
    else
      pending.reject(new Error('Late page unavailable'))
    await expect(older).resolves.toBe(false)
    expect(sync.messages.value.map(item => item.id)).toEqual(['tail'])
    expect(sync.hasOlderMessages.value).toBe(true)
    expect(sync.isLoadingOlderMessages.value).toBe(false)
    expect(errors).toEqual([])
  })

  it('does not reuse a request after navigating away and back before another refresh', async () => {
    const pending = deferred<LocalConversationTimelinePage>()
    const activeConversationId = ref('conversation-a')
    const activeBranchId = ref('branch-a')
    const api = createApi({ listTimeline: async () => pending.promise })
    const sync = useChatRunSync({ activeBranchId, activeConversationId, api, onError: vi.fn() })
    const stale = sync.refreshActiveConversation()
    activeConversationId.value = 'conversation-b'
    activeBranchId.value = 'branch-b'
    activeConversationId.value = 'conversation-a'
    activeBranchId.value = 'branch-a'
    vi.mocked(api.conversations.listTimeline).mockResolvedValue(
      timelinePage([timelineMessage('current', 'conversation-a', 'branch-a', 2)], null),
    )
    await sync.refreshActiveConversation()
    pending.resolve(timelinePage([timelineMessage('stale', 'conversation-a', 'branch-a', 1)], null))
    await stale
    expect(sync.messages.value.map(item => item.id)).toEqual(['current'])
    sync.dispose()
  })

  it('keeps a new branch page loading when an old page settles', async () => {
    const oldPage = deferred<LocalConversationTimelinePage>()
    const newPage = deferred<LocalConversationTimelinePage>()
    const activeBranchId = ref('branch-a')
    const api = createApi({
      listTimeline: async input => input.cursor
        ? (input.branchId === 'branch-a' ? oldPage.promise : newPage.promise)
        : timelinePage([timelineMessage(input.branchId!, 'conversation-a', input.branchId!, 2)], 'older'),
    })
    const sync = useChatRunSync({ activeBranchId, activeConversationId: ref('conversation-a'), api, onError: vi.fn() })
    await sync.refreshActiveConversation()
    const oldLoad = sync.loadOlderMessages()
    activeBranchId.value = 'branch-b'
    await sync.refreshActiveConversation()
    const newLoad = sync.loadOlderMessages()
    oldPage.resolve(timelinePage([timelineMessage('stale', 'conversation-a', 'branch-a', 1)], null))
    await expect(oldLoad).resolves.toBe(false)
    expect(sync.messages.value.map(item => item.id)).toEqual(['branch-b'])
    expect(sync.isLoadingOlderMessages.value).toBe(true)
    newPage.resolve(timelinePage([timelineMessage('older-b', 'conversation-a', 'branch-b', 1)], null))
    await expect(newLoad).resolves.toBe(true)
    expect(sync.messages.value.map(item => item.id)).toEqual(['older-b', 'branch-b'])
    expect(sync.isLoadingOlderMessages.value).toBe(false)
    sync.dispose()
  })

  it('releases pending events, scheduled refresh and late responses with its Vue scope', async () => {
    vi.useFakeTimers()
    const animationFrames = stubAnimationFrameWindow()
    const pending = deferred<LocalConversationTimelinePage>()
    const scope = effectScope()
    const api = createApi({})
    const sync = scope.run(() => useChatRunSync({
      activeBranchId: ref('branch-conversation-a'),
      activeConversationId: ref('conversation-a'),
      api,
      onError: vi.fn(),
    }))!
    try {
      await sync.refreshActiveConversation()
      sync.handleRunEvent({ ...event('run-a', 1), type: 'run.completed' })
      sync.handleRunEvent({ ...event('run-a', 2), type: 'message.delta' })
      vi.mocked(api.conversations.listTimeline).mockReturnValue(pending.promise)
      const refresh = sync.refreshActiveConversation()
      scope.stop()
      animationFrames.flush()
      pending.resolve(timelinePage([timelineMessage('late', 'conversation-a', 'branch-conversation-a', 1)], null))
      await refresh
      sync.handleRunEvent(event('run-a', 3))
      sync.upsertRuns([run('after-dispose', 'conversation-a')])
      await vi.advanceTimersByTimeAsync(500)
      expect(sync.messages.value.map(item => item.id)).toEqual(['message-conversation-a'])
      expect(sync.runs.value.map(item => item.id)).toEqual(['run-a'])
      expect(sync.runEventBuckets.value.get('run-a')?.events.map(item => item.sequence)).toEqual([1])
      expect(api.conversations.listTimeline).toHaveBeenCalledTimes(2)
    }
    finally {
      scope.stop()
      vi.useRealTimers()
    }
  })

  it('updates runs in the current lineage without inserting results from another branch or task', async () => {
    const ancestorRun = { ...run('ancestor', 'conversation-a'), branchId: 'branch-parent' }
    const api = createApi({
      listTimeline: async () => timelinePage([], null, [ancestorRun]),
    })
    const sync = useChatRunSync({
      activeBranchId: ref('branch-child'),
      activeConversationId: ref('conversation-a'),
      api,
      onError: vi.fn(),
    })
    await sync.refreshActiveConversation()
    sync.upsertRuns([
      { ...ancestorRun, status: 'completed' },
      { ...run('other-branch', 'conversation-a'), branchId: 'branch-other' },
      run('other-task', 'conversation-b'),
    ])
    expect(sync.runs.value.map(item => [item.id, item.status])).toEqual([['ancestor', 'completed']])
    sync.dispose()
  })
})

function createApi(options: {
  listTimeline?: LocalChatApi['conversations']['listTimeline']
}) {
  return {
    approvals: {
      list: vi.fn(async () => []),
    },
    conversations: {
      listTimeline: vi.fn(async (input: Parameters<LocalChatApi['conversations']['listTimeline']>[0]) => options.listTimeline?.(input) ?? timelinePage([
        timelineMessage(
          `message-${input.conversationId}`,
          input.conversationId,
          input.branchId ?? `branch-${input.conversationId}`,
          1,
        ),
      ], null, [run(input.conversationId === 'conversation-a' ? 'run-a' : 'run-b', input.conversationId)])),
    },
  } as unknown as LocalChatApi
}

function timelinePage(
  items: ReadonlyArray<LocalConversationTimelineItem>,
  nextCursor: string | null,
  runs: ReadonlyArray<LocalRun> = [],
  runEvents: ReadonlyArray<LocalRunEvent> = [],
): LocalConversationTimelinePage {
  return { changeSets: [], items, nextCursor, outputs: [], runEvents, runs }
}

function timelineMessage(
  id: string,
  conversationId: string,
  branchId: string,
  second: number,
  role: LocalMessage['role'] = 'user',
): Extract<LocalConversationTimelineItem, { kind: 'message' }> {
  return {
    kind: 'message',
    attachments: [],
    branchId,
    content: { text: id },
    conversationId,
    createdAt: `2026-08-14T00:00:${second.toString().padStart(2, '0')}.000Z`,
    id,
    role,
    runId: null,
  }
}

function compaction(
  id: string,
  conversationId: string,
  branchId: string,
  second: number,
): Extract<LocalConversationTimelineItem, { kind: 'compaction' }> {
  const createdAt = `2026-08-14T00:00:${second.toString().padStart(2, '0')}.000Z`
  return {
    branchId,
    completedAt: createdAt,
    conversationId,
    createdAt,
    errorCode: null,
    estimatedTokensAfter: 700,
    id,
    kind: 'compaction',
    status: 'completed',
    tokensBefore: 1400,
  }
}

function run(id: string, conversationId: string): LocalRun {
  return {
    buddyId: 'default',
    branchId: `branch-${conversationId}`,
    completedAt: null,
    conversationId,
    errorCode: null,
    approvalPolicy: 'policy' as const,
    executionProfile: 'workspace_write',
    id,
    modelId: 'model-1',
    providerId: 'provider-1',
    purpose: 'chat',
    reasoningLevel: null,
    startedAt: '2026-08-14T00:00:00.000Z',
    status: 'running',
    triggeringMessageId: `message-${conversationId}`,
  }
}

function event(runId: string, sequence: number): LocalRunEvent {
  return {
    createdAt: '2026-08-14T00:00:01.000Z',
    payload: {},
    runId,
    sequence,
    type: 'run.started',
  }
}

function stubAnimationFrameWindow() {
  const callbacks = new Map<number, FrameRequestCallback>()
  let nextFrameId = 0
  vi.stubGlobal('window', {
    cancelAnimationFrame(frameId: number) {
      callbacks.delete(frameId)
    },
    clearTimeout,
    requestAnimationFrame(callback: FrameRequestCallback) {
      const frameId = ++nextFrameId
      callbacks.set(frameId, callback)
      return frameId
    },
    setTimeout,
  })
  return {
    flush() {
      const pending = [...callbacks.values()]
      callbacks.clear()
      for (const callback of pending)
        callback(0)
    },
  }
}
