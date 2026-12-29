import type { ChatAgentActivityGroup } from './chatAgentActivities'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { translateBuddy } from '@/i18n/buddyI18n'
import { summarizeChatActivity, summarizeChatActivityCounts } from './chatActivitySummary'
import { summarizeGroup } from './chatAgentActivities'
import { describeChatTool, getChatToolWaitPhase, isChatToolActive } from './chatToolDisplay'
import { isChatToolInputPhase } from './chatToolInput'

export function chatActivityHeading(group: ChatAgentActivityGroup, language: BuddyLocale, compactProgress = false) {
  const { nodes, icon } = group
  if (group.reasoningCount === nodes.length) {
    const key = group.status === 'interrupted'
      ? 'desktop.chat.processReasoningInterrupted'
      : !group.closed && group.status === 'running' ? 'desktop.chat.processReasoningRunning' : 'desktop.chat.processReasoning'
    return { label: translateBuddy(language, key), icon }
  }

  const current = nodes.length === 1
    ? nodes[0]
    : !group.closed && nodes.findLast(node => node.kind === 'reasoning' ? node.status === 'running' : isChatToolActive(node))
  if (!current)
    return summarizeChatActivity(group, language)

  // Count only settled work. Parallel calls and streamed arguments aren't finished operations.
  const settled = nodes.filter(node => node.kind === 'tool' && node !== current && node.status === 'completed' && !node.isError)
  const previous = settled.length ? summarizeChatActivityCounts(summarizeGroup(group.id, settled, true), language, 2) : ''
  if (current.kind === 'reasoning')
    return { label: [previous, translateBuddy(language, 'desktop.chat.processReasoningRunning')].filter(Boolean).join(' · '), icon }

  const display = describeChatTool(current, language)
  const card = current.presentation.card
  let target = ''
  if (card === 'read' || card === 'diff')
    target = display.target
  else if (isChatToolInputPhase(current.status) && ['read', 'write', 'edit'].includes(current.toolName))
    target = display.target.replaceAll('\\', '/').split('/').at(-1) ?? ''
  else if (card === 'web')
    target = display.fullTarget
  else if (current.invocation)
    target = current.invocation.title
  let operation = display.label
  if (compactProgress && !group.closed && isChatToolActive(current) && !getChatToolWaitPhase(current) && current.status !== 'awaiting_approval') {
    if (current.toolName === 'write')
      operation = translateBuddy(language, 'desktop.chat.activityWritingFile')
    else if (current.toolName === 'edit')
      operation = translateBuddy(language, 'desktop.chat.activityEditingFile')
  }
  return { label: [previous, operation, target].filter(Boolean).join(' · '), icon }
}
