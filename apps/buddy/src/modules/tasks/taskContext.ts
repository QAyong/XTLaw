import type { LexoraDesktopApi } from '@buddy-electron/shared/desktopApi'
import type { BrowserSource } from '@buddy-shared/browser/session'
import type { HistorySearchHit } from '@buddy-shared/conversation/historySearchApi'
import type { Ref } from 'vue'
import type { TaskCapability, TaskIndex, TaskResourcePanel } from './contracts'
import type { ConversationExport } from './state/conversations/conversationExport'
import type { DesktopBrowserGuestSurfaceHost } from '@/platform/browser/browserGuestSurface'
import { createInjectionState } from '@vueuse/core'

export interface TaskEnvironment {
  chatFind: Ref<{ viewId: string } | null>
  searchHistory: TaskIndex['history']['search']
  openSearchHit: (hit: HistorySearchHit, query: string) => Promise<boolean>
  browser: LexoraDesktopApi['browser']
  preferredBrowserSource?: Readonly<Ref<BrowserSource>>
  browserGuests: DesktopBrowserGuestSurfaceHost
  clipboard: LexoraDesktopApi['clipboard']
  conversationExport: ConversationExport
  notificationTarget: Readonly<Ref<{ conversationId: string, messageId: string, query?: string } | null>>
  completeNotificationReveal?: (conversationId: string, messageId: string, result?: 'opened' | 'cancelled') => void
  resources: TaskResourcePanel
}

export interface TaskContext extends Omit<TaskEnvironment, 'notificationTarget'> {
  startTask?: (spaceId?: string | null) => Promise<void>
  notificationTargetMessageId: Readonly<Ref<string | null>>
  tasks: TaskCapability
}

const [useProvideTaskEnvironment, injectTaskEnvironment] = createInjectionState((context: TaskEnvironment) => context)
export { useProvideTaskEnvironment }
export function useTaskEnvironment(): TaskEnvironment {
  const context = injectTaskEnvironment()
  if (!context)
    throw new Error('Task environment is unavailable')
  return context
}

const [useProvideTaskContext, injectTaskContext] = createInjectionState(
  (context: TaskContext) => context,
)

export { useProvideTaskContext }

export function useTaskContext(): TaskContext {
  const context = injectTaskContext()
  if (!context)
    throw new Error('Task context is unavailable')
  return context
}
