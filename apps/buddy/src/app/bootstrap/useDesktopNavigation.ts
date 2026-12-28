import type { DesktopOpenTarget, DesktopOpenTargetResult } from '@buddy-electron/shared/desktopApi'
import type { DesktopSiteNotification } from '@buddy-electron/shared/siteFeed'
import type { HistorySearchHit } from '@buddy-shared/conversation/historySearchApi'
import type { LocalRun } from '@buddy-shared/runs/runApi'
import type { Ref } from 'vue'
import type { RouteLocationRaw, Router } from 'vue-router'
import type { NotificationCenterStore } from '@/modules/notifications'
import type { DesktopNotification } from '@/modules/notifications/contracts'
import type { TaskSession } from '@/modules/tasks/contracts'
import { onScopeDispose, readonly, shallowRef, watch } from 'vue'
import { desktopRouteLocations } from '@/shared/navigation/desktopRoutes'

interface DesktopNavigationOptions {
  router: Router
  ready: Promise<void>
  isReady?: () => boolean
  session: Pick<TaskSession, 'activeTaskId' | 'spaceId' | 'navigationVersion' | 'startTask'> & {
    openTask: (conversationId: string, signal: AbortSignal, branchId?: string) => Promise<void>
  }
  activeViewId: Readonly<Ref<string | null>>
  activeBranchId: Readonly<Ref<string | null>>
  notifications: Pick<NotificationCenterStore, 'markSeen'>
  openUpdate: () => Promise<void>
  showSiteNotice: (notification: DesktopSiteNotification) => void
  getRun: (runId: string) => Promise<RunTarget | null>
  activateRunBranch: (run: RunTarget) => Promise<boolean>
  onError: (error: unknown) => void
}

type RunTarget = Pick<LocalRun, 'conversationId' | 'branchId' | 'triggeringMessageId'>

export function useDesktopNavigation(options: DesktopNavigationOptions) {
  const { router, session } = options
  const notificationTarget = shallowRef<{ conversationId: string, messageId: string, query?: string } | null>(null)
  let pending: { controller: AbortController, taskId: string | null, spaceId?: string, version: number } | null = null
  let disposed = false
  let finishReveal: ((result: DesktopOpenTargetResult) => void) | null = null

  function cancel() {
    finishReveal?.('cancelled')
    finishReveal = null
    pending?.controller.abort()
    pending = null
    notificationTarget.value = null
  }

  watch([options.activeViewId, options.activeBranchId], () => {
    if (notificationTarget.value?.query)
      cancel()
  }, { flush: 'sync' })
  const stopNavigationGuard = router.beforeEach((to) => {
    if (to.path !== router.resolve(desktopRouteLocations.tasks()).path)
      cancel()
  })
  watch([session.activeTaskId, session.spaceId], ([taskId, spaceId]) => {
    if (options.isReady?.() === false)
      return
    if (pending && session.navigationVersion() !== pending.version && (taskId !== pending.taskId || (pending.spaceId !== undefined && spaceId !== pending.spaceId)))
      cancel()
  })
  onScopeDispose(() => {
    disposed = true
    cancel()
    stopNavigationGuard()
  })

  async function navigate(location: RouteLocationRaw) {
    cancel()
    if (disposed)
      return
    try {
      await router.push(location)
    }
    catch (error) {
      if (!disposed)
        options.onError(error)
    }
  }

  function completeNotificationReveal(conversationId: string, messageId: string, result: 'opened' | 'cancelled' = 'opened') {
    if (notificationTarget.value?.conversationId !== conversationId || notificationTarget.value.messageId !== messageId)
      return
    finishReveal?.(result)
    finishReveal = null
    notificationTarget.value = null
  }

  async function openTaskTarget(conversationId: string, runId?: string, waitForReveal = false) {
    return openWorkspace({ taskId: conversationId }, async (signal) => {
      const version = session.navigationVersion()
      const stopLookup = runId ? watch([session.activeTaskId, options.activeBranchId, options.activeViewId], cancel, { flush: 'sync' }) : undefined
      const run = runId ? await options.getRun(runId).finally(stopLookup) : null
      if (signal.aborted || version !== session.navigationVersion())
        return 'cancelled'
      await session.openTask(conversationId, signal, run?.conversationId === conversationId ? run.branchId : undefined)
      if (signal.aborted || session.activeTaskId.value !== conversationId)
        return 'cancelled'
      if (!runId)
        return 'opened'
      if (run?.conversationId !== conversationId)
        throw new Error('DESKTOP_NOTIFICATION_TARGET_UNAVAILABLE')
      const activated = await options.activateRunBranch(run)
      if (signal.aborted || session.activeTaskId.value !== conversationId)
        return 'cancelled'
      if (!activated)
        throw new Error('DESKTOP_NOTIFICATION_BRANCH_UNAVAILABLE')
      const reveal = Promise.withResolvers<DesktopOpenTargetResult>()
      finishReveal = reveal.resolve
      notificationTarget.value = { conversationId, messageId: run.triggeringMessageId }
      return waitForReveal ? reveal.promise : 'opened'
    })
  }

  async function openTask(conversationId: string, runId?: string) {
    await openTaskTarget(conversationId, runId)
  }

  async function openSearchHit(hit: HistorySearchHit, query: string): Promise<boolean> {
    const result = await openWorkspace({ taskId: hit.conversationId }, async (signal) => {
      await session.openTask(hit.conversationId, signal, hit.kind === 'message' ? hit.branchId : undefined)
      if (signal.aborted || session.activeTaskId.value !== hit.conversationId)
        return 'cancelled'
      if (hit.kind === 'message') {
        const normalizedQuery = query.trim()
        notificationTarget.value = {
          conversationId: hit.conversationId,
          messageId: hit.messageId,
          ...(normalizedQuery ? { query: normalizedQuery } : {}),
        }
      }
      return 'opened'
    })
    return result === 'opened'
  }

  async function openSpace(spaceId: string) {
    await openWorkspace({ taskId: null, spaceId }, async () => {
      await session.startTask(spaceId)
      return 'opened'
    })
  }

  async function openWorkspace(target: { taskId: string | null, spaceId?: string }, activate: (signal: AbortSignal) => Promise<DesktopOpenTargetResult>): Promise<DesktopOpenTargetResult> {
    cancel()
    if (disposed)
      return 'cancelled'
    const controller = new AbortController()
    pending = { ...target, controller, version: session.navigationVersion() }
    try {
      await router.push(desktopRouteLocations.tasks())
      await options.ready
      if (controller.signal.aborted)
        return 'cancelled'
      if (options.isReady?.() === false)
        throw new Error('DESKTOP_NOTIFICATION_NOT_READY')
      return await activate(controller.signal)
    }
    catch (error) {
      if (controller.signal.aborted)
        return 'cancelled'
      options.onError(error)
      return 'failed'
    }
  }

  async function openNotification(notification: DesktopNotification) {
    if (notification.action.type === 'open-app-update') {
      try {
        await options.openUpdate()
      }
      catch (error) {
        options.onError(error)
      }
      return
    }
    if (notification.kind === 'site.notice') {
      void options.notifications.markSeen(notification)
      options.showSiteNotice(notification)
      return
    }
    if (notification.action.type === 'open-model-settings') {
      void options.notifications.markSeen(notification)
      return navigate(desktopRouteLocations.settings('models'))
    }
    const result = await openTaskTarget(notification.action.conversationId, notification.action.runId, true)
    if (result === 'opened')
      void options.notifications.markSeen(notification)
    return result
  }

  function openTarget(target: DesktopOpenTarget) {
    return openTaskTarget(target.conversationId, target.runId, true)
  }

  return { navigate, notificationTarget: readonly(notificationTarget), completeNotificationReveal, openNotification, openSpace, openTarget, openTask, openSearchHit }
}

export type DesktopNavigation = ReturnType<typeof useDesktopNavigation>
