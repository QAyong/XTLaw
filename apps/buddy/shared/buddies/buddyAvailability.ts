import type { BuddySummary } from './buddyApi'

export function isBuddyNpcBindable(buddy: BuddySummary): boolean {
  return buddy.kind === 'npc' && !buddy.deletedAt && buddy.enabled
}
