<script setup lang="ts">
import type { ChatAgentActivityGroup } from '../../model/transcript/chatAgentActivities'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { ChevronRight20Regular, ChevronUp20Regular, Thinking20Regular } from '@vicons/fluent'
import { computed, nextTick, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { useOptionalDesktopUi } from '@/shared/ui/desktopUiContext'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { chatActivityHeading } from '../../model/transcript/chatActivityHeading'
import { presentChatActivityLayout } from '../../model/transcript/chatActivityLayout'
import { summarizeChatActivityCounts } from '../../model/transcript/chatActivitySummary'
import { canExpandChatTool, describeChatTool, getChatToolWaitPhase, isChatToolActive, isChatToolIssue } from '../../model/transcript/chatToolDisplay'
import { chatToolInputStatus, isChatToolInputPhase } from '../../model/transcript/chatToolInput'
import { useExecutionTree } from '../../state/runs/chatExecutionContext'
import BuddyChatActivitySpinner from './BuddyChatActivitySpinner.vue'
import BuddyChatDisclosure from './BuddyChatDisclosure.vue'
import BuddyChatReasoningRow from './BuddyChatReasoningRow.vue'
import BuddyChatShimmerText from './BuddyChatShimmerText.vue'
import BuddyChatToolDetails from './BuddyChatToolDetails.vue'
import BuddyChatToolIcon from './BuddyChatToolIcon.vue'
import BuddyChatToolResourceWait from './BuddyChatToolResourceWait.vue'
import BuddyChatToolRow from './BuddyChatToolRow.vue'
import { useChatContent } from './chatContentContext'
import { useChatTranscriptValue } from './chatTranscriptPresentation'

const props = defineProps<{
  group: ChatAgentActivityGroup
  compactProgress?: boolean
  language: BuddyLocale
  openEntries: ReadonlyMap<string, boolean>
}>()
const emit = defineEmits<{ toggleEntry: [id: string], openEntry: [id: string] }>()
const { t } = useBuddyI18n(() => props.language)
const developerToolsEnabled = useOptionalDesktopUi()?.developerToolsEnabled
const actions = useChatContent()
const execution = useExecutionTree()
const open = useChatTranscriptValue(() => `activity-group:${props.group.id}:open`, false)
const highlightedIssue = shallowRef<string | null>(null)
const root = useTemplateRef<HTMLElement>('root')
const content = useTemplateRef<HTMLDivElement>('content')
const header = useTemplateRef<HTMLButtonElement>('header')
const bodyId = useId()
const active = computed(() => !props.group.closed && ['running', 'preparing', 'tool_input_generating'].includes(props.group.status))
const stateLabel = computed(() => {
  switch (props.group.status) {
    case 'tool_input_generating': return t('desktop.chat.progressGeneratingInput')
    case 'tool_input_ready': return t('desktop.chat.progressInputReady')
    case 'running': return t('desktop.chat.processToolRunning')
    case 'preparing': return t('desktop.chat.processToolPreparing')
    case 'resource': return t('desktop.chat.processToolResourceWaiting')
    case 'queued': return t('desktop.chat.processToolQueued')
    case 'interrupted': return t('desktop.chat.processToolInterrupted')
    default: return ''
  }
})
const nodes = computed(() => props.group.nodes)
// Consecutive reasoning fragments share one disclosure in presentChatActivityLayout.
const singleNode = computed(() => nodes.value.length === 1 || props.group.reasoningCount === nodes.value.length ? nodes.value[0] : null)
const singleTool = computed(() => singleNode.value?.kind === 'tool' ? singleNode.value : null)
const singleReasoning = computed(() => singleNode.value?.kind === 'reasoning' ? singleNode.value : null)
const singleToolDisplay = computed(() => singleTool.value ? describeChatTool(singleTool.value, props.language) : null)
const singleToolWaiting = computed(() => singleTool.value ? getChatToolWaitPhase(singleTool.value) : null)
const singleStatus = computed(() => {
  const node = singleTool.value
  if (node && isChatToolInputPhase(node.status))
    return chatToolInputStatus(node.status, undefined, props.language)
  return singleToolDisplay.value?.status ?? ''
})
const singleToolIssue = computed(() => !!singleTool.value && isChatToolIssue(singleTool.value))
const showSingleToolStatus = computed(() => {
  const node = singleTool.value
  return !!node && (singleToolIssue.value || (!props.group.closed && isChatToolActive(node)) || node.status === 'cancelled' || node.status === 'skipped' || node.status === 'denied'
    || node.presentation.card === 'directory-authorization' || node.presentation.card === 'system')
})
const singleExpandable = computed(() => {
  if (singleTool.value)
    return canExpandChatTool(singleTool.value, actions.canPreviewFile)
  if (singleReasoning.value)
    return nodes.value.some(node => node.kind === 'reasoning' && (!!node.deferred || !!node.text.trim()))
  return false
})
const canToggleGroup = computed(() => !singleNode.value || singleExpandable.value)
// Keep one group header and disclosure from the first streamed step through settlement.
const expanded = computed(() => open.value && canToggleGroup.value)
const layout = computed(() => expanded.value
  ? presentChatActivityLayout(nodes.value)
  : { entries: [] as ReturnType<typeof presentChatActivityLayout>['entries'], compact: null })
const showBottomCollapse = computed(() => layout.value.entries.filter(entry => entry.kind !== 'tool-details').length > 8)
const issues = computed(() => props.group.nodes.filter(node => node.kind === 'tool' && isChatToolIssue(node)))
// The run footer already announces transient input and execution phases.
const showStatusText = computed(() => {
  const node = singleTool.value
  if (!showSingleToolStatus.value || !node)
    return false
  return !props.compactProgress || !!singleToolWaiting.value || node.status === 'awaiting_approval'
    || !isChatToolActive(node) || !!node.errorCode
})
const heading = computed(() => chatActivityHeading(props.group, props.language, props.compactProgress))
const headerLabel = computed(() => expanded.value && !singleNode.value
  ? summarizeChatActivityCounts(props.group, props.language, Infinity)
  : heading.value.label)
const headerAriaLabel = computed(() => {
  if (singleTool.value && singleToolDisplay.value) {
    const status = showSingleToolStatus.value ? singleStatus.value : ''
    return [singleToolDisplay.value.label, singleToolDisplay.value.fullTarget, status].filter(Boolean).join(' · ')
  }
  if (singleReasoning.value)
    return heading.value.label
  return [headerLabel.value, stateLabel.value].filter(Boolean).join(' · ')
})

function isEntryOpen(id: string) {
  return expanded.value && (!!singleNode.value || props.openEntries.get(id) === true)
}

watch(() => layout.value.entries.filter(entry => entry.kind !== 'tool-details' && isEntryOpen(entry.id)), (entries, _, onCleanup) => {
  let current = true
  onCleanup(() => current = false)
  for (const entry of entries) {
    if (entry.kind === 'tool-details' || !entry.deferred || !execution)
      continue
    void execution.loadActivityDetail(entry.deferred).catch(() => {
      if (!current || !isEntryOpen(entry.id))
        return
      if (singleNode.value) {
        open.value = false
        highlightedIssue.value = null
        if (props.openEntries.get(entry.id))
          emit('toggleEntry', entry.id)
      }
      else {
        toggleEntry(entry.id)
      }
    })
  }
}, { immediate: true })

watch(singleExpandable, (expandable) => {
  if (!expandable && singleNode.value)
    open.value = false
}, { immediate: true })

function toggleGroup() {
  if (!canToggleGroup.value)
    return
  highlightedIssue.value = null
  open.value = !open.value
  if (singleNode.value) {
    if (open.value)
      emit('openEntry', singleNode.value.id)
    else if (props.openEntries.get(singleNode.value.id))
      emit('toggleEntry', singleNode.value.id)
  }
}

function toggleEntry(id: string) {
  highlightedIssue.value = null
  emit('toggleEntry', id)
}

async function revealNextIssue() {
  const index = issues.value.findIndex(node => node.id === highlightedIssue.value)
  const node = issues.value[(index + 1) % issues.value.length]
  if (node)
    await revealActivity(node.id)
}

async function revealActivity(nodeId: string) {
  const node = props.group.nodes.find(node => node.id === nodeId)
  if (node?.kind !== 'tool')
    return
  highlightedIssue.value = node.id
  if (singleNode.value && !singleExpandable.value) {
    await nextTick()
    if (highlightedIssue.value !== node.id)
      return
    const target = header.value && !header.value.disabled ? header.value : root.value
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'center', behavior: 'instant' })
    return
  }
  open.value = true
  emit('openEntry', node.id)
  await nextTick()
  if (!expanded.value || highlightedIssue.value !== node.id)
    return
  if (singleNode.value) {
    header.value?.focus({ preventScroll: true })
    header.value?.scrollIntoView({ block: 'center', behavior: 'instant' })
    return
  }
  const row = [...(content.value?.querySelectorAll<HTMLElement>('[data-activity-node-id]') ?? [])]
    .find(element => element.dataset.activityNodeId === node.id)
  const target = row?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? row
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'center', behavior: 'instant' })
}

defineExpose({ revealActivity })

function collapseFromBottom() {
  header.value?.focus({ preventScroll: true })
  header.value?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  toggleGroup()
}
</script>

<template>
  <section
    ref="root"
    class="buddy-chat-activity-group is-grouped"
    :data-activity-id="group.id"
    :class="{
      'is-open': expanded,
      'is-active': active,
    }"
    :data-status="group.status"
    tabindex="-1"
  >
    <div class="buddy-chat-activity-group__heading">
      <button ref="header" class="buddy-chat-activity-group__header buddy-chat-activity-row" type="button" :disabled="!canToggleGroup" :aria-expanded="canToggleGroup ? expanded : undefined" :aria-controls="canToggleGroup ? bodyId : undefined" :aria-label="headerAriaLabel" :class="{ 'is-highlighted': singleNode && highlightedIssue === singleNode.id }" @click="toggleGroup">
        <BuddyChatToolIcon v-if="heading.icon !== 'reasoning'" :icon="heading.icon" class="buddy-chat-activity-row__icon" aria-hidden="true" />
        <DesktopIcon v-else :component="Thinking20Regular" class="buddy-chat-activity-row__icon" aria-hidden="true" />
        <BuddyChatShimmerText class="buddy-chat-activity-row__label" :mode="active ? 'continuous' : 'static'">
          {{ headerLabel }}
        </BuddyChatShimmerText>
        <span
          v-if="singleTool && singleToolDisplay && showStatusText"
          class="buddy-chat-activity-group__tool-status"
          :class="{ 'is-issue': singleToolIssue, 'is-failed': singleTool.status === 'failed' }"
        >
          <BuddyChatToolResourceWait v-if="singleToolWaiting === 'resource'" :language="language" :run-id="singleTool.runId" :blocker="singleTool.resourceWait" />
          <span v-else class="buddy-chat-activity-group__tool-status-label">{{ singleStatus }}</span>
        </span>
        <span v-else-if="!singleNode && !group.pendingToolCount && (group.status === 'interrupted' || (!group.closed && (group.status === 'resource' || group.status === 'queued')))" class="buddy-chat-activity-group__status">{{ stateLabel }}</span>
        <span class="buddy-chat-activity-group__toggle" :class="{ 'is-loading': active && !expanded }" aria-hidden="true">
          <BuddyChatActivitySpinner v-if="active && !expanded" />
          <DesktopIcon :component="ChevronRight20Regular" class="buddy-chat-activity-row__chevron" :class="{ 'is-open': expanded, 'is-hidden': !canToggleGroup }" />
        </span>
      </button>
      <span v-if="group.approvalCount && !singleTool" class="buddy-chat-activity-group__approval">{{ t('desktop.chat.activityApprovalCount', { count: group.approvalCount }) }}</span>
      <button v-if="developerToolsEnabled && group.issueCount" class="buddy-chat-activity-group__issues" type="button" @click="revealNextIssue">
        {{ t('desktop.chat.activityIssueCount', { count: group.issueCount }) }}
      </button>
    </div>
    <BuddyChatDisclosure>
      <div v-if="expanded" :id="bodyId" ref="content" class="buddy-chat-activity-group__content">
        <template v-for="entry in layout.entries" :key="entry.id">
          <BuddyChatToolRow
            v-if="entry.kind === 'tool' && !singleTool"
            :node="entry" :language="language" :open="isEntryOpen(entry.id)"
            :compact="layout.compact?.get(entry.id)?.position"
            :compact-target="layout.compact?.get(entry.id)?.target"
            :has-next="layout.compact?.get(entry.id)?.hasNext"
            :highlighted="highlightedIssue === entry.id"
            :shimmer="false"
            @toggle="toggleEntry(entry.id)"
          />
          <BuddyChatDisclosure v-else-if="entry.kind === 'tool-details'">
            <BuddyChatActivitySpinner v-if="entry.node.deferred && isEntryOpen(entry.node.id)" />
            <BuddyChatToolDetails
              v-else-if="isEntryOpen(entry.node.id) && canExpandChatTool(entry.node, actions.canPreviewFile)"
              :data-tool-detail-id="entry.node.toolCallId"
              :data-action-detail-id="entry.node.invocation?.id"
              :error-code="entry.node.errorCode"
              :language="language" :presentation="entry.node.presentation"
              :status="entry.node.status" :tool-name="entry.node.toolName"
            />
          </BuddyChatDisclosure>
          <BuddyChatReasoningRow
            v-else-if="entry.kind === 'reasoning'"
            :hide-header="!!singleReasoning"
            :shimmer="false"
            :node="entry" :language="language" :open="isEntryOpen(entry.id)"
            @toggle="singleReasoning ? collapseFromBottom() : toggleEntry(entry.id)"
          />
        </template>
        <button v-if="showBottomCollapse" class="buddy-chat-activity-group__collapse buddy-chat-activity-row" type="button" @click="collapseFromBottom">
          <DesktopIcon :component="ChevronUp20Regular" class="buddy-chat-activity-row__icon" aria-hidden="true" />
          {{ t('desktop.chat.activityCollapse') }}
        </button>
      </div>
    </BuddyChatDisclosure>
  </section>
</template>

<style scoped lang="scss">
@use './chatActivityRow' as activity;

@include activity.header;

.buddy-chat-activity-group {
  --buddy-shimmer-base: var(--buddy-text-secondary);
  --buddy-shimmer-duration: 3s;
  min-width: 0;

  &:focus {
    outline: none;
  }
}

.buddy-chat-activity-group__heading {
  display: flex;
  align-items: center;
  gap: 6px;
}

.buddy-chat-activity-group__header {
  min-width: 0;

  &.is-highlighted {
    background: var(--buddy-status-warning-surface);
  }
}

.buddy-chat-activity-group__toggle {
  display: grid;
  width: var(--buddy-chat-activity-icon-size);
  height: var(--buddy-chat-activity-icon-size);
  flex: none;
  place-items: center;
}

.buddy-chat-activity-group__toggle > * { grid-area: 1 / 1; }

.buddy-chat-activity-group__toggle > .buddy-chat-activity-spinner {
  visibility: hidden;
  animation-play-state: paused;
}

.buddy-chat-activity-group__header:not(:hover, :focus-visible) .buddy-chat-activity-group__toggle.is-loading {
  .buddy-chat-activity-spinner {
    visibility: visible;
    animation-play-state: running;
  }

  .buddy-chat-activity-row__chevron { visibility: hidden; }
}

.buddy-chat-activity-group__status,
.buddy-chat-activity-group__approval {
  flex: none;
  color: var(--buddy-text-muted);
  font-size: var(--buddy-chat-tool-font-size);
  white-space: nowrap;
}

.buddy-chat-activity-group__tool-status {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 5px;
  max-width: 40%;
  color: var(--buddy-text-muted);
  font-size: var(--buddy-chat-tool-font-size);
  line-height: normal;
  white-space: nowrap;

  &.is-issue { color: var(--buddy-status-warning-text); }
  &.is-failed { color: var(--buddy-chat-danger-color); }
}

.buddy-chat-activity-group__tool-status-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.buddy-chat-activity-group__approval { color: var(--buddy-status-warning-text); }

.buddy-chat-activity-group__issues {
  flex: none;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--buddy-radius-micro);
  background: transparent;
  font: inherit;
  color: var(--buddy-status-warning-text);
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;

  &:hover { background: var(--buddy-status-warning-surface); }
  &:focus-visible { outline: 2px solid var(--buddy-focus-ring); outline-offset: 2px; }
}

.buddy-chat-activity-group__content {
  min-width: 0;
}

.buddy-chat-activity-group__collapse {
  display: flex;
  margin-top: 4px;
  color: var(--buddy-text-muted);
  font-size: var(--buddy-chat-caption-font-size);
}

.is-grouped > .buddy-chat-activity-group__content {
  margin-block: var(--buddy-chat-gap-tight, 4px);
  padding-inline-start: var(--buddy-chat-activity-indent);
}
</style>
