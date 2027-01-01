import type { DesktopChatPreferences } from '@buddy-electron/shared/desktopApi'
import type { ComposerMentionShortcuts } from '@buddy-shared/shortcuts/composerMentionShortcut'
import type { Ref } from 'vue'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { createInjectionState } from '@vueuse/core'

export interface DesktopUiContext {
  language: Readonly<Ref<BuddyLocale>>
  developerToolsEnabled?: Readonly<Ref<boolean>>
  isDark: Readonly<Ref<boolean>>
  mentionShortcuts?: Readonly<Ref<ComposerMentionShortcuts>>
  platform?: Readonly<Ref<string>>
  chat: Readonly<Ref<Readonly<DesktopChatPreferences>>>
  sidebarCollapsed: Readonly<Ref<boolean>>
  userName: Readonly<Ref<string>>
}

const [useProvideDesktopUi, injectDesktopUi] = createInjectionState(
  (context: DesktopUiContext) => context,
)

export { injectDesktopUi as useOptionalDesktopUi, useProvideDesktopUi }

export function useDesktopUi(): DesktopUiContext {
  const context = injectDesktopUi()
  if (!context)
    throw new Error('Desktop UI context is unavailable')
  return context
}
