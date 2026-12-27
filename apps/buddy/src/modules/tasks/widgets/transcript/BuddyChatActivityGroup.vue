<script setup lang="ts">
import type { ChatAgentActivityGroup } from '../../model/transcript/chatAgentActivities'
import type { ChatAgentToolNode } from '../../model/transcript/chatAgentTurn'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { ChevronRight20Regular, ChevronUp20Regular, Thinking20Regular } from '@vicons/fluent'
import { computed, nextTick, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { useOptionalDesktopUi } from '@/shared/ui/desktopUiContext'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { presentChatActivityLayout } from '../../model/transcript/chatActivityLayout'
import { summarizeChatActivity, summarizeChatActivityCounts } from '../../model/transcript/chatActivitySummary'
import { canExpandChatTool, describeChatTool, isChatToolActive, isChatToolIssue } from '../../model/transcript/chatToolDisplay'
import { useExecutionTree } from '../../state/runs/chatExecutionContext'
import BuddyChatActivitySpinner from './BuddyChatActivitySpinner.vue'
import BuddyChatDisclosure from './BuddyChatDisclosure.vue'
import BuddyChatReasoningRow from './BuddyChatReasoningRow.vue'
import BuddyChatShimmerText from './BuddyChatShimmerText.vue'
import BuddyChatToolDetails from './BuddyChatToolDetails.vue'
import BuddyChatToolIcon from './BuddyChatToolIcon.vue'
import BuddyChatToolRow from './BuddyChatToolRow.vue'
import { useChatContent } from './chatContentContext'
import { useChatTranscriptValue } from './chatTranscriptPresentation'

const props = defineProps<{
  group: ChatAgentActivityGroup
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
const content = useTemplateRef<HTMLDivElement>('content')
const header = useTemplateRef<HTMLButtonElement>('header')
const bodyId = useId()
const active = computed(() => !props.group.closed && (props.group.status === 'running' || props.group.status === 'preparing'))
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
const singleTool = computed(() => nodes.value.length === 1 && nodes.value[0]?.kind === 'tool')
const singleReasoning = computed(() => nodes.value.length > 0 && nodes.value.every(node => node.kind === 'reasoning'))
const showAll = computed(() => open.value || singleTool.value || singleReasoning.value)
const layout = computed(() => showAll.value
  ? presentChatActivityLayout(nodes.value)
  : { entries: [] as ReturnType<typeof presentChatActivityLayout>['entries'], compact: null })
const liveDetail = computed(() => {
  const node = showAll.value || props.group.closed
    ? undefined
    : nodes.value.findLast((item): item is ChatAgentToolNode => item.kind === 'tool' && isChatToolActive(item))
  if (!node)
    return ''
  const display = describeChatTool(node, props.language)
  return [display.label, display.fullTarget].filter(Boolean).join(' · ')
})
const showBottomCollapse = computed(() => layout.value.entries.filter(entry => entry.kind !== 'tool-details').length > 8)
const issues = computed(() => props.group.nodes.filter(node => node.kind === 'tool' && isChatToolIssue(node)))
const fullSummary = computed(() => summarizeChatActivityCounts(props.group, props.language, Infinity))
const summary = computed(() => summarizeChatActivity(props.group, props.language))
const headerLabel = computed(() => {
  if (open.value)
    return fullSummary.value
  return liveDetail.value ? `${summary.value.label} · ${liveDetail.value}` : summary.value.label
})

function isEntryOpen(id: string) {
  return showAll.value && props.openEntries?.get(id) === true
}

watch(() => layout.value.entries.filter(entry => entry.kind !== 'tool-details' && isEntryOpen(entry.id)), (entries, _, onCleanup) => {
  let current = true
  onCleanup(() => current = false)
  for (const entry of entries) {
    if (entry.kind === 'tool-details' || !entry.deferred || !execution)
      continue
    void execution.loadActivityDetail(entry.deferred).catch(() => {
      if (current && isEntryOpen(entry.id))
        toggleEntry(entry.id)
    })
  }
}, { immediate: true })

function toggleEntry(id: string) {
  highlightedIssue.value = null
  if (singleTool.value || singleReasoning.value) {
    open.value = props.openEntries.get(id) !== true
  }
  else if (!open.value) {
    open.value = true
    emit('openEntry', id)
    return
  }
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
  open.value = true
  emit('openEntry', node.id)
  await nextTick()
  if (!open.value || highlightedIssue.value !== node.id)
    return
  const row = [...(content.value?.querySelectorAll<HTMLElement>('[data-activity-node-id]') ?? [])]
    .find(element => element.dataset.activityNodeId === node.id)
  const target = row?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? row
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'center', behavior: 'instant' })
}

function collapseFromBottom() {
  header.value?.focus({ preventScroll: true })
  header.value?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  open.value = false
}
</script>

<template>
  <section
    class="buddy-chat-activity-group"
    :data-activity-id="group.id"
    :class="{
      'is-open': open,
      'is-active': active,
      'is-grouped': !singleTool && !singleReasoning,
    }"
    :data-status="group.status"
  >
    <div v-if="!singleTool && !singleReasoning" class="buddy-chat-activity-group__heading">
      <button ref="header" class="buddy-chat-activity-group__header buddy-chat-activity-row" type="button" :aria-expanded="open" :aria-controls="bodyId" :aria-label="[headerLabel, stateLabel].filter(Boolean).join(' · ')" @click="open = !open">
        <BuddyChatToolIcon v-if="summary.icon !== 'reasoning'" :icon="summary.icon" class="buddy-chat-activity-row__icon" aria-hidden="true" />
        <DesktopIcon v-else :component="Thinking20Regular" class="buddy-chat-activity-row__icon" aria-hidden="true" />
        <BuddyChatShimmerText class="buddy-chat-activity-row__label" :mode="active ? 'continuous' : 'static'">
          {{ headerLabel }}
        </BuddyChatShimmerText>
        <span v-if="!group.pendingToolCount && (group.status === 'interrupted' || (!group.closed && (group.status === 'resource' || group.status === 'queued')))" class="buddy-chat-activity-group__status">{{ stateLabel }}</span>
        <span class="buddy-chat-activity-group__toggle" :class="{ 'is-loading': active && !open }" aria-hidden="true">
          <BuddyChatActivitySpinner v-if="active && !open" />
          <DesktopIcon :component="ChevronRight20Regular" class="buddy-chat-activity-row__chevron" :class="{ 'is-open': open }" />
        </span>
      </button>
      <span v-if="group.approvalCount" class="buddy-chat-activity-group__approval">{{ t('desktop.chat.activityApprovalCount', { count: group.approvalCount }) }}</span>
      <button v-if="developerToolsEnabled && group.issueCount" class="buddy-chat-activity-group__issues" type="button" @click="revealNextIssue">
        {{ t('desktop.chat.activityIssueCount', { count: group.issueCount }) }}
      </button>
    </div>
    <BuddyChatDisclosure>
      <div v-if="showAll" :id="bodyId" ref="content" class="buddy-chat-activity-group__content">
        <template v-for="entry in layout.entries" :key="entry.id">
          <BuddyChatToolRow
            v-if="entry.kind === 'tool'"
            :node="entry" :language="language" :open="isEntryOpen(entry.id)"
            :compact="layout.compact?.get(entry.id)?.position"
            :compact-target="layout.compact?.get(entry.id)?.target"
            :has-next="layout.compact?.get(entry.id)?.hasNext"
            :highlighted="highlightedIssue === entry.id"
            :shimmer="singleTool || !open"
            @toggle="toggleEntry(entry.id)"
          />
          <BuddyChatDisclosure v-else-if="entry.kind === 'tool-details'">
            <BuddyChatActivitySpinner v-if="entry.node.deferred && openEntries?.get(entry.node.id)" />
            <BuddyChatToolDetails
              v-else-if="openEntries.get(entry.node.id) && canExpandChatTool(entry.node, actions.canPreviewFile)"
              :data-tool-detail-id="entry.node.toolCallId"
              :data-action-detail-id="entry.node.invocation?.id"
              :error-code="entry.node.errorCode"
              :language="language" :presentation="entry.node.presentation"
              :status="entry.node.status" :tool-name="entry.node.toolName"
            />
          </BuddyChatDisclosure>
          <BuddyChatReasoningRow
            v-else-if="entry.kind === 'reasoning'"
            :shimmer="singleReasoning"
            :node="entry" :language="language" :open="isEntryOpen(entry.id)"
            @toggle="toggleEntry(entry.id)"
          />
        </template>
        <button v-if="open && showBottomCollapse" class="buddy-chat-activity-group__collapse buddy-chat-activity-row" type="button" @click="collapseFromBottom">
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
}

.buddy-chat-activity-group__heading {
  display: flex;
  align-items: center;
  gap: 6px;
}

.buddy-chat-activity-group__header { min-width: 0; }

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
