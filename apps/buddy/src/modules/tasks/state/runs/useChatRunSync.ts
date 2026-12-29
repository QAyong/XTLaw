import type { LocalTurnStart } from '@buddy-shared/conversation/chatApi'
import type { LocalConversationTimelinePage } from '@buddy-shared/conversation/conversationApi'
import type { LocalRun, LocalRunEvent } from '@buddy-shared/runs/runApi'
import type { ChatRunSync, ChatRunSyncOptions } from './typing'
import { readRunEventWindow } from '@buddy-shared/runs/readRunEventWindow'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { mergeConversationTimelinePages, timelineItemKey } from '../../model/runs/chatTimelineMerge'
import { useChatRunProjection } from './useChatRunProjection'

const INITIAL_TIMELINE_PAGE_SIZE = 32
const TIMELINE_PAGE_SIZE = 100
const EVENT_WINDOW_CONCURRENCY = 4
const SNAPSHOT_RECONCILIATION_EVENT_TYPES = new Set([
  'approval.requested',
  'approval.resolved',
  'message.completed',
  'output.produced',
  'run.cancelled',
  'run.completed',
  'run.failed',
])

interface ProjectionRequest {
  branchId: string
  conversationId: string
  generation: number
}

interface RefreshFlight {
  dirty: boolean
  snapshot: PromiseWithResolvers<void | { error: unknown }>
  promise: Promise<void>
  request: ProjectionRequest
}

export function useChatRunSync(options: ChatRunSyncOptions): ChatRunSync {
  const projection = useChatRunProjection()
  const detailReads = new Map<string, Promise<void>>()
  let nextDetailRead = Promise.resolve()
  const isLoadingOlderMessages = shallowRef(false)
  const firstPage = shallowRef<'loading' | 'ready' | 'failed'>('loading')
  const isLoadingConversation = computed(() => options.activeConversationId.value !== null && firstPage.value === 'loading')
  const conversationLoadFailed = computed(() => options.activeConversationId.value !== null && firstPage.value === 'failed')
  let loadedBranchId: string | null = null
  let loadedConversationId: string | null = null
  let generation = 0
  let disposed = false
  let refreshFlight: RefreshFlight | null = null
  let refreshTimer: number | null = null
  const changedWindows = new Map<string, string>()
  let runEventCommitFrame: number | null = null
  let pendingRunEvents: LocalRunEvent[] = []

  const stopScopeWatch = watch(
    [options.activeConversationId, options.activeBranchId],
    () => {
      invalidatePendingWork()
      firstPage.value = 'loading'
    },
    { flush: 'sync' },
  )
  onScopeDispose(dispose, true)

  function isActive(conversationId: string, branchId: string): boolean {
    return !disposed
      && conversationId === options.activeConversationId.value
      && branchId === options.activeBranchId.value
  }

  function currentRequest(): ProjectionRequest | null {
    if (!loadedConversationId || !loadedBranchId || !isActive(loadedConversationId, loadedBranchId))
      return null
    return { branchId: loadedBranchId, conversationId: loadedConversationId, generation }
  }

  function isCurrent(request: ProjectionRequest): boolean {
    return request.generation === generation && isActive(request.conversationId, request.branchId)
  }

  function selectProjection(conversationId: string, branchId: string) {
    if (loadedConversationId === conversationId && loadedBranchId === branchId)
      return
    invalidatePendingWork()
    firstPage.value = 'loading'
    projection.clear()
    loadedConversationId = conversationId
    loadedBranchId = branchId
  }

  async function refreshActiveConversation({ waitForEvents = true } = {}): Promise<void> {
    if (disposed)
      return
    const conversationId = options.activeConversationId.value
    const branchId = options.activeBranchId.value
    if (!conversationId || !branchId) {
      clearConversationState()
      return
    }
    selectProjection(conversationId, branchId)
    if (refreshFlight) {
      refreshFlight.dirty = true
      return waitForEvents ? refreshFlight.promise : waitForSnapshot(refreshFlight)
    }
    if (firstPage.value === 'failed')
      firstPage.value = 'loading'
    const flight: RefreshFlight = {
      dirty: false,
      snapshot: Promise.withResolvers<void | { error: unknown }>(),
      promise: Promise.resolve(),
      request: { branchId, conversationId, generation },
    }
    flight.promise = drainRefreshFlight(flight).finally(() => {
      if (refreshFlight === flight)
        refreshFlight = null
    })
    refreshFlight = flight
    return waitForEvents ? flight.promise : waitForSnapshot(flight)
  }

  async function waitForSnapshot(flight: RefreshFlight) {
    const failure = await flight.snapshot.promise
    if (failure)
      throw failure.error
  }

  async function drainRefreshFlight(flight: RefreshFlight): Promise<void> {
    do {
      flight.dirty = false
      await refreshSnapshot(flight)
    } while (flight.dirty && isCurrent(flight.request))
  }

  async function loadEventWindows(page: LocalConversationTimelinePage, request: ProjectionRequest): Promise<void> {
    const read = options.api.conversations.readEventPage
    if (!page.eventWindows)
      return
    const windows = new Map(page.eventWindows.map(window => [window.runId, window]))
    const runs = page.runs.values()
    let stopped = false
    const current = () => !stopped && isCurrent(request)
    async function loadNext() {
      while (current()) {
        const next = runs.next()
        if (next.done)
          return
        await loadWindow(next.value)
      }
    }
    async function loadWindow(run: LocalRun) {
      const window = windows.get(run.id) ?? { runId: run.id, count: 0, throughSequence: 0 }
      if (window.summarized)
        return
      const prior = projection.loadedWindows.get(run.id)
      if (run.errorCode === 'EVENT_LOG_CORRUPTED') {
        projection.commitWindow(window, [], 'quarantined')
        return
      }
      if (prior?.throughSequence === window.throughSequence && prior.count === window.count)
        return
      if (prior && prior.throughSequence > window.throughSequence)
        return
      const append = prior && window.count - prior.count === window.throughSequence - prior.throughSequence
      const afterSequence = append ? prior.throughSequence : 0
      const events = await readRunEventWindow(read, { conversationId: request.conversationId, runId: run.id, throughSequence: window.throughSequence, afterSequence }, current)
      if (!current() || projection.loadedWindows.get(run.id) !== prior)
        return
      if (events.length !== window.count - (append ? prior.count : 0)) {
        const version = `${window.count}:${window.throughSequence}`
        if (changedWindows.get(run.id) === version)
          throw Object.assign(new Error('SOURCE_CHANGED'), { code: 'SOURCE_CHANGED' })
        changedWindows.set(run.id, version)
        scheduleRefresh()
        return
      }
      changedWindows.delete(run.id)
      projection.commitWindow(window, events, append ? 'append' : 'replace')
    }
    // Each run owns its cursor. Share the queue, but keep pages within one run sequential.
    try {
      await Promise.all(Array.from({ length: Math.min(EVENT_WINDOW_CONCURRENCY, page.runs.length) }, loadNext))
    }
    finally {
      stopped = true
    }
  }

  async function refreshSnapshot(flight: RefreshFlight): Promise<void> {
    const { request } = flight
    try {
      const [latest, approvals] = await Promise.all([
        options.api.conversations.listTimeline({
          eventView: 'reading',
          branchId: request.branchId,
          conversationId: request.conversationId,
          limit: INITIAL_TIMELINE_PAGE_SIZE,
        }),
        options.api.approvals.list({ conversationId: request.conversationId, branchId: request.branchId, limit: 100, status: 'pending' }),
      ])
      if (!isCurrent(request))
        return
      let page = latest
      const rememberedStart = projection.getRefreshBoundaryKey()
      while (page.nextCursor) {
        if (!rememberedStart || page.items.some(item => timelineItemKey(item) === rememberedStart))
          break
        const older = await options.api.conversations.listTimeline({
          eventView: 'reading',
          branchId: request.branchId,
          conversationId: request.conversationId,
          cursor: page.nextCursor,
          limit: TIMELINE_PAGE_SIZE,
        })
        if (!isCurrent(request))
          return
        page = mergeConversationTimelinePages(page, older)
      }
      if (isCurrent(request)) {
        projection.applySnapshot(page, approvals)
        flight.snapshot.resolve()
        try {
          await loadEventWindows(page, request)
        }
        catch (error) {
          if (isCurrent(request))
            (options.onEventLoadError ?? options.onError)(error)
        }
        finally {
          if (isCurrent(request))
            firstPage.value = 'ready'
        }
      }
    }
    catch (error) {
      if (isCurrent(request)) {
        flight.snapshot.resolve({ error })
        if (firstPage.value === 'ready')
          options.onError(error)
        else
          firstPage.value = 'failed'
      }
    }
    finally {
      flight.snapshot.resolve()
    }
  }

  let loadingForward = false
  async function readForward(target: { anchorMessageId: string } | { newerCursor: string }, current: () => boolean) {
    const request = currentRequest()
    if (!request || !current())
      return false
    const valid = () => isCurrent(request) && current()
    try {
      const page = await options.api.conversations.listTimeline({
        eventView: 'reading',
        branchId: request.branchId,
        conversationId: request.conversationId,
        ...target,
        limit: 'anchorMessageId' in target ? INITIAL_TIMELINE_PAGE_SIZE : TIMELINE_PAGE_SIZE,
      })
      if (!valid() || !page.items.length)
        return false
      await loadEventWindows(page, request)
      if (!valid())
        return false
      projection.displayPage(page, 'newerCursor' in target)
      return true
    }
    catch (error) {
      if (valid())
        options.onError(error)
      return false
    }
  }

  function showLatest() {
    projection.reading.value = null
  }

  async function seekMessage(id: string, current: () => boolean) {
    if (projection.latest.value.some(item => item.kind === 'message' && item.id === id)) {
      if (current())
        showLatest()
      return current()
    }
    return readForward({ anchorMessageId: id }, current)
  }

  async function loadNewerMessages() {
    const cursor = projection.reading.value?.newer
    if (!cursor || loadingForward)
      return false
    loadingForward = true
    try {
      return await readForward({ newerCursor: cursor }, () => projection.reading.value?.newer === cursor)
    }
    finally { loadingForward = false }
  }

  async function loadOlderMessages(): Promise<boolean> {
    const request = currentRequest()
    const cursor = projection.timelineCursor.value
    if (!request || !cursor || isLoadingOlderMessages.value)
      return false
    isLoadingOlderMessages.value = true
    try {
      const page = await options.api.conversations.listTimeline({
        eventView: 'reading',
        branchId: request.branchId,
        conversationId: request.conversationId,
        cursor,
        limit: TIMELINE_PAGE_SIZE,
      })
      if (!isCurrent(request) || projection.timelineCursor.value !== cursor)
        return false
      await loadEventWindows(page, request)
      return isCurrent(request) && projection.timelineCursor.value === cursor && projection.prependPage(page)
    }
    catch (error) {
      if (isCurrent(request))
        options.onError(error)
      return false
    }
    finally {
      if (isCurrent(request))
        isLoadingOlderMessages.value = false
    }
  }

  const loadActivityDetail: ChatRunSync['loadActivityDetail'] = async (details) => {
    const request = currentRequest()
    if (!request)
      return
    for (const [runId, items] of Map.groupBy(details, detail => detail.runId)) {
      if (!isCurrent(request))
        return
      const window = projection.loadedWindows.get(runId)
      if (!window?.summarized)
        continue
      const wanted = new Set(items.map(detail => detail.sequence))
      const sequences = projection.state.runEventBuckets.value.get(runId)?.events.filter(event => wanted.has(event.sequence) && 'detailDeferred' in event && event.detailDeferred).map(event => event.sequence).sort((a, b) => a - b)
      if (sequences?.length)
        await hydrateDetails(request, runId, sequences)
    }
  }

  function hydrateDetails(request: ProjectionRequest, runId: string, sequences: number[]) {
    const window = projection.loadedWindows.get(runId)
    const current = () => isCurrent(request) && projection.loadedWindows.get(runId) === window
    const key = JSON.stringify([runId, window?.throughSequence, window?.count, sequences])
    const pending = detailReads.get(key)
    if (pending)
      return pending
    const read = nextDetailRead.then(async () => {
      const events: LocalRunEvent[] = []
      for (let index = 0; index < sequences.length && current(); index++) {
        const afterSequence = sequences[index]! - 1
        while (sequences[index + 1] === sequences[index]! + 1)
          index++
        events.push(...await readRunEventWindow(options.api.conversations.readEventPage, {
          conversationId: request.conversationId,
          runId,
          afterSequence,
          throughSequence: sequences[index]!,
        }, current))
      }
      if (!current())
        return
      if (events.length !== sequences.length) {
        scheduleRefresh()
        throw new Error('SOURCE_CHANGED')
      }
      projection.appendEvents(events)
    }).catch((error) => {
      if (isCurrent(request)) {
        options.onError(error)
        throw error
      }
    }).finally(() => {
      if (detailReads.get(key) === read)
        detailReads.delete(key)
    })
    nextDetailRead = read.catch(() => {})
    detailReads.set(key, read)
    return read
  }

  function handleRunEvent(event: LocalRunEvent) {
    const request = currentRequest()
    if (!request)
      return
    if (!projection.hasRun(event.runId)) {
      if (SNAPSHOT_RECONCILIATION_EVENT_TYPES.has(event.type))
        scheduleRefresh()
      return
    }
    pendingRunEvents.push(event)
    if (SNAPSHOT_RECONCILIATION_EVENT_TYPES.has(event.type)) {
      cancelEventFrame()
      commitPendingRunEvents(request)
      scheduleRefresh()
    }
    else if (runEventCommitFrame === null) {
      runEventCommitFrame = window.requestAnimationFrame(() => {
        runEventCommitFrame = null
        commitPendingRunEvents(request)
      })
    }
  }

  function commitPendingRunEvents(request: ProjectionRequest) {
    if (!isCurrent(request) || pendingRunEvents.length === 0)
      return
    const incoming = pendingRunEvents
    pendingRunEvents = []
    if (projection.appendEvents(incoming))
      scheduleRefresh()
  }

  function scheduleRefresh() {
    const request = currentRequest()
    if (!request || refreshTimer !== null)
      return
    refreshTimer = window.setTimeout(() => {
      refreshTimer = null
      if (isCurrent(request))
        void refreshActiveConversation()
    }, 100)
  }

  function applyRunStart(turn: LocalTurnStart) {
    if (!isActive(turn.conversationId, turn.branchId))
      return
    selectProjection(turn.conversationId, turn.branchId)
    projection.upsertRuns([turn.run])
    if (turn.userMessage)
      projection.upsertMessage(turn.userMessage)
    firstPage.value = 'ready'
    scheduleRefresh()
  }

  function applyReplacementTurn(turn: LocalTurnStart, messageId: string, retainMessage: boolean) {
    if (!isActive(turn.conversationId, turn.branchId))
      return
    invalidatePendingWork()
    projection.replaceTurn(turn.run, messageId, retainMessage)
    if (turn.userMessage)
      projection.upsertMessage(turn.userMessage)
    loadedConversationId = turn.conversationId
    loadedBranchId = turn.branchId
    firstPage.value = 'ready'
    scheduleRefresh()
  }

  function upsertRuns(incoming: ReadonlyArray<LocalRun>) {
    const request = currentRequest()
    if (!request)
      return
    const applicable = incoming.filter(run => run.conversationId === request.conversationId
      && (run.branchId === request.branchId || projection.hasRun(run.id)))
    if (applicable.length)
      projection.upsertRuns(applicable)
  }

  function clearConversationState() {
    if (disposed)
      return
    invalidatePendingWork()
    loadedConversationId = null
    loadedBranchId = null
    firstPage.value = 'loading'
    projection.clear()
  }

  function cancelEventFrame() {
    if (runEventCommitFrame !== null)
      window.cancelAnimationFrame(runEventCommitFrame)
    runEventCommitFrame = null
  }

  function invalidatePendingWork() {
    detailReads.clear()
    nextDetailRead = Promise.resolve()
    generation += 1
    changedWindows.clear()
    refreshFlight?.snapshot.resolve()
    refreshFlight = null
    isLoadingOlderMessages.value = false
    pendingRunEvents = []
    cancelEventFrame()
    if (refreshTimer !== null)
      window.clearTimeout(refreshTimer)
    refreshTimer = null
  }

  function dispose() {
    if (disposed)
      return
    disposed = true
    stopScopeWatch()
    invalidatePendingWork()
  }

  return {
    ...projection.state,
    executionRuns: projection.executionRuns,
    cancelRunPresentation: projection.cancelRunPresentation,
    restoreRunPresentation: projection.restoreRunPresentation,
    applyEditedTurn: (turn, messageId) => applyReplacementTurn(turn, messageId, false),
    applyRegeneratedTurn: turn => applyReplacementTurn(turn, turn.run.triggeringMessageId, true),
    applyRunStart,
    clearConversationState,
    dispose,
    handleRunEvent,
    isLoadingOlderMessages,
    isLoadingConversation,
    conversationLoadFailed,
    loadActivityDetail,
    loadOlderMessages,
    loadNewerMessages,
    seekMessage,
    showLatest,
    refreshActiveConversation,
    upsertRuns,
  }
}
