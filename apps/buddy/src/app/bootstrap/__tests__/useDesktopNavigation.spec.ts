import type { DesktopSiteNotification } from '@buddy-electron/shared/siteFeed'
import type { HistorySearchHit } from '@buddy-shared/conversation/historySearchApi'
import type { LocalNotification } from '@buddy-shared/notifications/notificationApi'
import type { DesktopNotification } from '@/modules/notifications/contracts'
import { deferred } from '@buddy-tests/deferred'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { DESKTOP_ROUTE_NAMES } from '@/shared/navigation/desktopRoutes'
import { useDesktopNavigation } from '../useDesktopNavigation'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

async function fixture(ready = Promise.resolve(), isReady?: () => boolean) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { name: DESKTOP_ROUTE_NAMES.tasks, path: '/tasks', component: {} },
    { name: DESKTOP_ROUTE_NAMES.settingsApp, path: '/settings/app', component: {} },
    { name: DESKTOP_ROUTE_NAMES.settingsModels, path: '/settings/models', component: {} },
  ] })
  await router.push('/tasks')
  const activeTaskId = shallowRef<string | null>(null)
  const spaceId = shallowRef<string | null>(null)
  let version = 0
  const select = (id: string | null, space: string | null = null) => {
    version += 1
    activeTaskId.value = id
    spaceId.value = space
  }
  const markSeen = vi.fn(async (_value: DesktopNotification) => true)
  const getRun = vi.fn(async (id: string) => ({ conversationId: id, branchId: `branch-${id}`, triggeringMessageId: `message-${id}` }))
  const activeBranchId = shallowRef<string | null>(null)
  const activateRunBranch = vi.fn(async (run: { branchId: string }) => {
    activeBranchId.value = run.branchId
    return true
  })
  const openTask = vi.fn(async (id: string, signal?: AbortSignal, _branchId?: string) => {
    if (!signal?.aborted)
      select(id)
  })
  const errors: unknown[] = []
  const showSiteNotice = vi.fn((_notification: DesktopSiteNotification) => {})
  const scope = effectScope()
  scopes.push(scope)
  const navigation = scope.run(() => useDesktopNavigation({
    router,
    ready,
    isReady,
    activeViewId: activeTaskId,
    activeBranchId,
    getRun,
    activateRunBranch,
    notifications: { markSeen },
    openUpdate: async () => {},
    showSiteNotice,
    onError: error => errors.push(error),
    session: { activeTaskId, spaceId, navigationVersion: () => version, openTask, startTask: async id => select(null, id) },
  }))!
  return { activeBranchId, activateRunBranch, activeTaskId, errors, getRun, markSeen, navigation, openTask, showSiteNotice, router, scope, select }
}

function notification(id: string): LocalNotification {
  return {
    id,
    revision: '1',
    attention: 'unseen',
    audience: 'device',
    lifecycle: 'resolved',
    origin: 'local-runtime',
    occurredAt: '2026-09-08T00:00:00.000Z',
    resolvedAt: '2026-09-08T00:00:00.000Z',
    kind: 'automation.run.completed',
    action: { type: 'open-conversation', conversationId: id, runId: id },
    payload: { automationId: id, automationName: id, errorCode: null },
  }
}

function taskHit(overrides: Partial<Extract<HistorySearchHit, { kind: 'task' }>> = {}): Extract<HistorySearchHit, { kind: 'task' }> {
  return {
    kind: 'task',
    conversationId: 'conversation-a',
    branchId: 'default-branch-a',
    title: 'Conversation A',
    spaceId: null,
    createdAt: '2026-09-08T00:00:00.000Z',
    matchCount: 1,
    ...overrides,
  }
}

function messageHit(overrides: Partial<Extract<HistorySearchHit, { kind: 'message' }>> = {}): Extract<HistorySearchHit, { kind: 'message' }> {
  return {
    kind: 'message',
    conversationId: 'conversation-a',
    branchId: 'branch-a',
    title: 'Conversation A',
    spaceId: null,
    createdAt: '2026-09-08T00:00:00.000Z',
    matchCount: 1,
    messageId: 'message-a',
    role: 'assistant',
    snippet: 'matching message',
    ...overrides,
  }
}

function siteNotification(itemId: string): DesktopSiteNotification {
  return {
    id: `site.${itemId}`,
    revision: '1',
    attention: 'unseen',
    origin: 'site',
    occurredAt: '2026-09-08T00:00:00.000Z',
    kind: 'site.notice',
    action: { type: 'open-site-link' },
    payload: { itemId, category: 'tutorial', title: itemId, summary: '', body: '' },
  }
}

describe('desktop navigation intent', () => {
  it('shows a website notice in the dialog, marks it seen and leaves the task untouched', async () => {
    const f = await fixture()
    const notice = siteNotification('first-task')
    await f.navigation.openNotification(notice)
    expect(f.showSiteNotice).toHaveBeenCalledWith(notice)
    expect(f.markSeen).toHaveBeenCalledWith(notice)
    expect(f.openTask).not.toHaveBeenCalled()
    expect(f.errors).toEqual([])
  })

  it('marks an automation notification seen only after reveal completes without waiting for mark-seen persistence', async () => {
    const f = await fixture()
    const marking = deferred<boolean>()
    f.markSeen.mockReturnValueOnce(marking.promise)
    const first = f.navigation.openNotification(notification('a'))
    await vi.waitFor(() => expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'a', messageId: 'message-a' }))
    expect(f.markSeen).not.toHaveBeenCalled()
    const second = f.navigation.openNotification(notification('b'))
    await expect(first).resolves.toBe('cancelled')
    await vi.waitFor(() => expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'b', messageId: 'message-b' }))
    expect(f.markSeen).not.toHaveBeenCalled()
    f.navigation.completeNotificationReveal('b', 'message-b')
    await expect(second).resolves.toBe('opened')
    expect(f.markSeen).toHaveBeenCalledTimes(1)
    expect(f.markSeen).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
    marking.resolve(true)
    await nextTick()
    expect(f.activeTaskId.value).toBe('b')
    expect(f.navigation.notificationTarget.value).toBeNull()
  })

  it('keeps only the latest target queued during initialization and activates its branch', async () => {
    const ready = deferred<void>()
    const f = await fixture(ready.promise)
    const a = f.navigation.openTarget({ conversationId: 'a', runId: 'a' })
    const b = f.navigation.openTarget({ conversationId: 'b', runId: 'b' })
    await nextTick()
    expect(f.openTask).not.toHaveBeenCalled()
    ready.resolve()
    await vi.waitFor(() => expect(f.navigation.notificationTarget.value?.conversationId).toBe('b'))
    f.navigation.completeNotificationReveal('b', 'message-b')
    await Promise.all([a, b])
    expect(f.openTask).toHaveBeenCalledTimes(1)
    expect(f.openTask).toHaveBeenCalledWith('b', expect.any(AbortSignal), 'branch-b')
    expect(f.activeTaskId.value).toBe('b')
    expect(f.getRun).toHaveBeenCalledTimes(1)
    expect(f.getRun).toHaveBeenCalledWith('b')
    expect(f.activateRunBranch).toHaveBeenCalledTimes(1)
    expect(f.activateRunBranch).toHaveBeenCalledWith(expect.objectContaining({ branchId: 'branch-b' }))
    expect(f.navigation.notificationTarget.value).toBeNull()
  })

  it('opens the branch from the run after initialization', async () => {
    const ready = deferred<void>()
    const f = await fixture(ready.promise)
    const opening = f.navigation.openTarget({ conversationId: 'run', runId: 'run' })
    await nextTick()
    expect(f.getRun).not.toHaveBeenCalled()
    ready.resolve()
    await vi.waitFor(() => expect(f.navigation.notificationTarget.value?.conversationId).toBe('run'))
    f.navigation.completeNotificationReveal('run', 'message-run')
    await opening
    expect(f.activeTaskId.value).toBe('run')
    expect(f.getRun).toHaveBeenCalledWith('run')
    expect(f.openTask).toHaveBeenCalledWith('run', expect.any(AbortSignal), 'branch-run')
    expect(f.activateRunBranch).toHaveBeenCalledWith(expect.objectContaining({ branchId: 'branch-run' }))
    expect(f.navigation.notificationTarget.value).toBeNull()
  })
  it.each(['route', 'task', 'dispose'])('cancels a queued target after a newer %s operation', async (operation) => {
    const ready = deferred<void>()
    const f = await fixture(ready.promise)
    const opening = f.navigation.openTarget({ conversationId: 'a', runId: 'a' })
    await nextTick()
    if (operation === 'route')
      await f.router.push('/settings/app')
    else if (operation === 'task')
      f.select('manual')
    else
      f.scope.stop()
    await nextTick()
    ready.resolve()
    await opening
    expect(f.activeTaskId.value).toBe(operation === 'task' ? 'manual' : null)
    expect(f.navigation.notificationTarget.value).toBeNull()
    expect(f.errors).toEqual([])
  })

  it('keeps the queued notification across automatic startup restoration', async () => {
    const ready = deferred<void>()
    let initialized = false
    const f = await fixture(ready.promise, () => initialized)
    const opening = f.navigation.openTarget({ conversationId: 'a', runId: 'a' })
    f.select('restored')
    await nextTick()
    initialized = true
    ready.resolve()
    await vi.waitFor(() => expect(f.navigation.notificationTarget.value?.conversationId).toBe('a'))
    f.navigation.completeNotificationReveal('a', 'message-a')
    await opening
    expect(f.activeTaskId.value).toBe('a')
    expect(f.navigation.notificationTarget.value).toBeNull()
  })

  it('keeps a notification target after three seconds while its message is still loading', async () => {
    vi.useFakeTimers()
    try {
      const f = await fixture()
      const opening = f.navigation.openTarget({ conversationId: 'a', runId: 'a' })
      await vi.waitFor(() => expect(f.navigation.notificationTarget.value?.conversationId).toBe('a'))
      await vi.advanceTimersByTimeAsync(5_000)
      expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'a', messageId: 'message-a' })
      f.select('manual')
      await nextTick()
      await expect(opening).resolves.toBe('cancelled')
      expect(f.navigation.notificationTarget.value).toBeNull()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('discards an old run lookup after A to B to A selection', async () => {
    const f = await fixture()
    const run = deferred<{ conversationId: string, branchId: string, triggeringMessageId: string }>()
    f.getRun.mockReturnValueOnce(run.promise)
    const a = f.navigation.openTask('a', 'a')
    await vi.waitFor(() => expect(f.getRun).toHaveBeenCalledWith('a'))
    expect(f.openTask).not.toHaveBeenCalled()
    await f.navigation.openTask('b')
    await f.navigation.openTask('a')
    run.resolve({ conversationId: 'a', branchId: 'old-branch', triggeringMessageId: 'old-message' })
    await a
    expect(f.activeTaskId.value).toBe('a')
    expect(f.navigation.notificationTarget.value).toBeNull()
    expect(f.activeBranchId.value).toBeNull()
  })

  it('reveals the notification message only after its branch has loaded', async () => {
    const f = await fixture()
    const loading = deferred<boolean>()
    f.activateRunBranch.mockImplementationOnce(async (run) => {
      await loading.promise
      f.activeBranchId.value = run.branchId
      return true
    })
    f.activeBranchId.value = 'another-branch'
    const opening = f.navigation.openNotification(notification('a'))
    await vi.waitFor(() => expect(f.activeTaskId.value).toBe('a'))
    expect(f.navigation.notificationTarget.value).toBeNull()
    expect(f.markSeen).not.toHaveBeenCalled()
    loading.resolve(true)
    await vi.waitFor(() => expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'a', messageId: 'message-a' }))
    expect(f.activeBranchId.value).toBe('branch-a')
    expect(f.markSeen).not.toHaveBeenCalled()
    f.navigation.completeNotificationReveal('a', 'message-a')
    await expect(opening).resolves.toBe('opened')
    expect(f.markSeen).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }))
  })

  it('does not highlight or mark seen when branch activation is unavailable', async () => {
    const f = await fixture()
    f.activeBranchId.value = 'running-branch'
    f.activateRunBranch.mockResolvedValueOnce(false)
    await expect(f.navigation.openNotification(notification('a'))).resolves.toBe('failed')
    expect(f.activeBranchId.value).toBe('running-branch')
    expect(f.navigation.notificationTarget.value).toBeNull()
    expect(f.markSeen).not.toHaveBeenCalled()
  })

  it('does not mark seen when notification reveal is cancelled', async () => {
    const f = await fixture()
    const opening = f.navigation.openNotification(notification('a'))
    await vi.waitFor(() => expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'a', messageId: 'message-a' }))
    f.navigation.completeNotificationReveal('a', 'message-a', 'cancelled')
    await expect(opening).resolves.toBe('cancelled')
    expect(f.markSeen).not.toHaveBeenCalled()
  })

  it('does not highlight an old branch after a newer navigation', async () => {
    const f = await fixture()
    const loading = deferred<boolean>()
    f.activateRunBranch.mockReturnValueOnce(loading.promise)
    const opening = f.navigation.openNotification(notification('a'))
    await vi.waitFor(() => expect(f.activateRunBranch).toHaveBeenCalled())
    await f.navigation.openTask('b')
    loading.resolve(true)
    await expect(opening).resolves.toBe('cancelled')
    expect(f.activeTaskId.value).toBe('b')
    expect(f.navigation.notificationTarget.value).toBeNull()
    expect(f.markSeen).not.toHaveBeenCalled()
  })

  it('aborts a pending task lookup when the user leaves the task route', async () => {
    const f = await fixture()
    const load = deferred<void>()
    let signal: AbortSignal | undefined
    f.openTask.mockImplementationOnce(async (id, currentSignal) => {
      signal = currentSignal
      await load.promise
      if (!signal?.aborted)
        f.select(id)
    })
    const opening = f.navigation.openTask('a')
    await vi.waitFor(() => expect(signal).toBeDefined())
    await f.router.push('/settings/models')
    load.resolve()
    await opening
    expect(signal?.aborted).toBe(true)
    expect(f.activeTaskId.value).toBeNull()
    expect(f.router.currentRoute.value.path).toBe('/settings/models')
  })

  describe('openSearchHit', () => {
    it('opens a message hit on its branch with query metadata and no run lookup', async () => {
      const f = await fixture()
      f.activeBranchId.value = 'default-branch'
      await expect(f.navigation.openSearchHit(
        messageHit({ conversationId: 'conversation-a', branchId: 'branch-old', messageId: 'message-old' }),
        'needle',
      )).resolves.toBe(true)

      expect(f.openTask).toHaveBeenCalledTimes(1)
      expect(f.openTask).toHaveBeenCalledWith('conversation-a', expect.any(AbortSignal), 'branch-old')
      expect(f.activeTaskId.value).toBe('conversation-a')
      expect(f.activeBranchId.value).toBe('default-branch')
      expect(f.navigation.notificationTarget.value).toEqual({
        conversationId: 'conversation-a',
        messageId: 'message-old',
        query: 'needle',
      })
      expect(f.getRun).not.toHaveBeenCalled()
      expect(f.activateRunBranch).not.toHaveBeenCalled()
      expect(f.errors).toEqual([])

      f.navigation.completeNotificationReveal('conversation-a', 'message-old')
      expect(f.navigation.notificationTarget.value).toBeNull()
    })

    it('opens a title hit normally without overriding its default branch, targeting a message or running a lookup', async () => {
      const f = await fixture()
      f.activeBranchId.value = 'branch-keep'
      await expect(f.navigation.openSearchHit(
        taskHit({ conversationId: 'task-title', branchId: 'branch-from-hit' }),
        'needle',
      )).resolves.toBe(true)

      expect(f.openTask).toHaveBeenCalledTimes(1)
      expect(f.openTask).toHaveBeenCalledWith('task-title', expect.any(AbortSignal), undefined)
      expect(f.activeTaskId.value).toBe('task-title')
      expect(f.activeBranchId.value).toBe('branch-keep')
      expect(f.navigation.notificationTarget.value).toBeNull()
      expect(f.getRun).not.toHaveBeenCalled()
      expect(f.activateRunBranch).not.toHaveBeenCalled()
      expect(f.errors).toEqual([])
    })

    it('omits query from the reveal target when the search query is blank', async () => {
      const f = await fixture()
      await expect(f.navigation.openSearchHit(messageHit(), '   ')).resolves.toBe(true)
      expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'conversation-a', messageId: 'message-a' })
    })

    it('keeps only the latest queued search hit across initialization', async () => {
      const ready = deferred<void>()
      const f = await fixture(ready.promise)
      const first = f.navigation.openSearchHit(messageHit({ conversationId: 'a', branchId: 'branch-a', messageId: 'message-a' }), 'first')
      const second = f.navigation.openSearchHit(messageHit({ conversationId: 'b', branchId: 'branch-b', messageId: 'message-b' }), 'second')
      await nextTick()
      ready.resolve()

      await expect(first).resolves.toBe(false)
      await expect(second).resolves.toBe(true)
      expect(f.openTask).toHaveBeenCalledTimes(1)
      expect(f.openTask).toHaveBeenCalledWith('b', expect.any(AbortSignal), 'branch-b')
      expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'b', messageId: 'message-b', query: 'second' })
      expect(f.getRun).not.toHaveBeenCalled()
    })

    it.each(['route', 'task', 'dispose'])('returns false when a queued search hit is cancelled by a newer %s operation', async (operation) => {
      const ready = deferred<void>()
      const f = await fixture(ready.promise)
      const opening = f.navigation.openSearchHit(messageHit({ conversationId: 'queued-a' }), 'needle')
      await nextTick()
      if (operation === 'route')
        await f.router.push('/settings/app')
      else if (operation === 'task')
        f.select('manual')
      else
        f.scope.stop()
      await nextTick()
      ready.resolve()

      await expect(opening).resolves.toBe(false)
      expect(f.openTask).not.toHaveBeenCalled()
      expect(f.navigation.notificationTarget.value).toBeNull()
      expect(f.errors).toEqual([])
    })

    it('does not let a superseded message hit overwrite a newer search target when its open resolves late', async () => {
      const f = await fixture()
      const firstLoad = deferred<void>()
      let firstSignal: AbortSignal | undefined
      f.openTask.mockImplementationOnce(async (_id, signal) => {
        firstSignal = signal
        await firstLoad.promise
      })

      const first = f.navigation.openSearchHit(messageHit({ conversationId: 'a', branchId: 'branch-a', messageId: 'message-a' }), 'first')
      await vi.waitFor(() => expect(firstSignal).toBeDefined())
      const second = f.navigation.openSearchHit(messageHit({ conversationId: 'b', branchId: 'branch-b', messageId: 'message-b' }), 'second')
      await expect(second).resolves.toBe(true)
      expect(firstSignal?.aborted).toBe(true)

      firstLoad.resolve()
      await expect(first).resolves.toBe(false)
      expect(f.activeTaskId.value).toBe('b')
      expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'b', messageId: 'message-b', query: 'second' })
      expect(f.errors).toEqual([])
    })

    it('aborts an in-flight search open and returns false when the user selects another task', async () => {
      const f = await fixture()
      const load = deferred<void>()
      let signal: AbortSignal | undefined
      f.openTask.mockImplementationOnce(async (id, currentSignal) => {
        signal = currentSignal
        await load.promise
        if (!signal?.aborted)
          f.select(id)
      })

      const opening = f.navigation.openSearchHit(messageHit({ conversationId: 'a' }), 'needle')
      await vi.waitFor(() => expect(signal).toBeDefined())
      f.select('manual')
      await nextTick()
      load.resolve()

      await expect(opening).resolves.toBe(false)
      expect(signal?.aborted).toBe(true)
      expect(f.activeTaskId.value).toBe('manual')
      expect(f.navigation.notificationTarget.value).toBeNull()
      expect(f.errors).toEqual([])
    })

    it('returns false without setting a target when opening the branch fails or does not activate the conversation', async () => {
      const f = await fixture()
      f.openTask.mockRejectedValueOnce(new Error('TASK_BRANCH_UNAVAILABLE'))
      await expect(f.navigation.openSearchHit(messageHit({ branchId: 'missing-branch' }), 'needle')).resolves.toBe(false)
      expect(f.navigation.notificationTarget.value).toBeNull()
      expect(f.errors).toHaveLength(1)

      const inactive = await fixture()
      inactive.openTask.mockImplementationOnce(async () => {})
      await expect(inactive.navigation.openSearchHit(messageHit(), 'needle')).resolves.toBe(false)
      expect(inactive.navigation.notificationTarget.value).toBeNull()
      expect(inactive.errors).toEqual([])
    })

    it('keeps notification reveal intact and cancels an unrevealed notification when a search hit opens', async () => {
      const f = await fixture()
      const notificationOpening = f.navigation.openNotification(notification('n1'))
      await vi.waitFor(() => expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'n1', messageId: 'message-n1' }))

      await expect(f.navigation.openSearchHit(
        messageHit({ conversationId: 's1', branchId: 'search-branch', messageId: 'search-message' }),
        'needle',
      )).resolves.toBe(true)
      await expect(notificationOpening).resolves.toBe('cancelled')
      expect(f.markSeen).not.toHaveBeenCalled()
      expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 's1', messageId: 'search-message', query: 'needle' })
      f.navigation.completeNotificationReveal('s1', 'search-message')
      expect(f.navigation.notificationTarget.value).toBeNull()

      const secondNotification = f.navigation.openNotification(notification('n2'))
      await vi.waitFor(() => expect(f.navigation.notificationTarget.value).toEqual({ conversationId: 'n2', messageId: 'message-n2' }))
      f.navigation.completeNotificationReveal('n2', 'message-n2')
      await expect(secondNotification).resolves.toBe('opened')
      expect(f.markSeen).toHaveBeenCalledTimes(1)
      expect(f.markSeen).toHaveBeenCalledWith(expect.objectContaining({ id: 'n2' }))
      expect(f.getRun).toHaveBeenCalledTimes(2)
      expect(f.getRun).toHaveBeenNthCalledWith(1, 'n1')
      expect(f.getRun).toHaveBeenNthCalledWith(2, 'n2')
    })
  })
})
