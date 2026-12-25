import type { BrowserPasswordOptions } from '@buddy-shared/browser/browserInteraction'
import type { BuddyI18nKey } from '@/i18n/buddyI18n'

export function browserPasswordTitle(mode?: BrowserPasswordOptions['mode']): BuddyI18nKey {
  switch (mode) {
    case 'login': return 'desktop.context.browserLoginRequired'
    case 'otp': return 'desktop.context.browserOtpRequired'
    default: return 'desktop.context.browserPasswordRequired'
  }
}
