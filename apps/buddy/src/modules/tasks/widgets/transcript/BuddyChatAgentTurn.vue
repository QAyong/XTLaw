<script setup lang="ts">
import type { LocalRunTokenUsage } from '@buddy-shared/usage/runTokenUsage'
import type { ChatMessageBranchNavigator } from '../../model/transcript/chatMessageBranches'

import type { ChatAgentTurn } from '../../model/transcript/chatStreamingMessage'
import type { ChatTranscriptExecutionStatus } from '../../model/transcript/chatTranscriptTypes'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { ChevronRight20Regular } from '@vicons/fluent'
import { computed, useId, useTemplateRef, watch } from 'vue'

import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import {
  resolveChatAgentTurnFailurePresentation,
  resolveChatAgentTurnNotice,
} from '../../model/transcript/chatAgentTurnDisclosure'
import { projectChatAgentTurnActions } from '../../model/transcript/chatMessageActions'
import { formatChatRunDuration } from '../../model/transcript/chatRunDuration'
import BuddyChatActionToolbar from './BuddyChatActionToolbar.vue'
import BuddyChatAgentIdentity from './BuddyChatAgentIdentity.vue'
import BuddyChatAgentTurnFlow from './BuddyChatAgentTurnFlow.vue'
import { useChatTranscriptRowRemeasure, useChatTranscriptValue } from './chatTranscriptPresentation'

const props = defineProps<{
  actionsDisabled?: boolean
  awaitingOutput?: boolean
  branchActionsDisabled?: boolean
  branchNavigator?: ChatMessageBranchNavigator | null
  language: BuddyLocale
  executionStatus?: ChatTranscriptExecutionStatus
  ownsResultActions?: boolean
  followingUp?: boolean
  canFollowup?: boolean
  resultUsage?: LocalRunTokenUsage | null
  showIdentity?: boolean
  showOutcome?: boolean
  turn: ChatAgentTurn
}>()

const emit = defineEmits<{
  activateBranch: [branchId: string, beside?: boolean]
  regenerate: []
  followup: []
}>()

const { t } = useBuddyI18n(() => props.language)
const flow = useTemplateRef('flow')
defineExpose({ revealActivity: (nodeId: string) => flow.value?.revealActivity(nodeId) })
// An execution status handed in by the transcript is drawn by the identity header instead of the turn heading.
const ownsStatus = computed(() => !props.executionStatus)
const isActive = computed(() => props.turn.status === 'queued' || props.turn.status === 'running')
// The folding choice lives in the transcript row store so it survives the row being virtualized away and back.
const collapsed = useChatTranscriptValue('agent-turn:collapsed', props.turn.status === 'completed')
const manuallyChanged = useChatTranscriptValue('agent-turn:manually-changed', false)
const remeasureRow = useChatTranscriptRowRemeasure()
const disclosureId = useId()
watch(() => [isActive.value, props.turn.status === 'completed'] as const, ([active, completed]) => {
  if (manuallyChanged.value)
    return
  if (active)
    collapsed.value = false
  else if (completed)
    collapsed.value = true
})
watch(collapsed, () => {
  remeasureRow()
}, { flush: 'post' })
const duration = computed(() => formatChatRunDuration(
  props.turn.startedAt,
  props.turn.completedAt,
  Date.now(),
))
const statusLabel = computed(() => t(`run.status.${props.turn.status}`))
const showTopProcessToggle = computed(() => props.showIdentity !== false && props.turn.nodes.length > 0)
function toggleDisclosure() {
  manuallyChanged.value = true
  collapsed.value = !collapsed.value
}
const notice = computed(() => resolveChatAgentTurnNotice(
  props.turn.status,
  props.turn.failureMessage ?? null,
))
const failurePresentation = computed(() => notice.value?.kind === 'failure'
  ? resolveChatAgentTurnFailurePresentation(
      props.turn.failureCode ?? null,
      notice.value.message,
    )
  : null)
const resultNoticeText = computed(() => {
  if (props.showOutcome === false)
    return null
  if (!notice.value)
    return null
  if (notice.value.placement !== 'result')
    return null
  if (notice.value.kind === 'cancelled')
    return t('desktop.chat.runCancelled')
  return failurePresentation.value?.message
    ?? t(failurePresentation.value?.messageKey ?? 'desktop.chat.runFailed')
})

const failureDetailText = computed(() => props.showOutcome === false ? null : failurePresentation.value?.detail ?? null)
const actions = computed(() => projectChatAgentTurnActions(
  props.turn,
  props.actionsDisabled ?? false,
  props.ownsResultActions ?? false,
  props.canFollowup,
))
const showActions = computed(() => props.showOutcome !== false && (
  actions.value.showCopy
  || actions.value.showRegenerate
  || actions.value.showFollowup
  || actions.value.showTime
  || props.branchNavigator != null
))
const actionCopyText = computed(() => resultNoticeText.value ?? statusLabel.value)
</script>

<template>
  <section
    class="buddy-chat-agent-turn"
    :class="[`is-${turn.status}`, { 'is-assistant-continuation': showIdentity === false }]"
  >
    <button
      v-if="showTopProcessToggle"
      class="buddy-chat-agent-turn__heading buddy-chat-agent-turn__process-toggle"
      type="button"
      :aria-expanded="!collapsed"
      :aria-controls="disclosureId"
      @click="toggleDisclosure"
    >
      <BuddyChatAgentIdentity v-if="showIdentity !== false" as="span" :run-id="turn.runId" :execution-status="executionStatus" :language="language" />
      <span class="buddy-chat-agent-turn__status">
        <template v-if="ownsStatus">
          <span class="buddy-chat-agent-turn__status-label">{{ statusLabel }}</span>
          <span class="buddy-chat-agent-turn__duration">{{ duration }}</span>
        </template>
        <DesktopIcon :component="ChevronRight20Regular" class="buddy-chat-agent-turn__process-chevron" :class="{ 'is-open': !collapsed }" aria-hidden="true" />
      </span>
    </button>
    <div v-else-if="showIdentity !== false" class="buddy-chat-agent-turn__heading">
      <BuddyChatAgentIdentity :run-id="turn.runId" :execution-status="executionStatus" :language="language" />
      <div v-if="ownsStatus && !isActive && showOutcome !== false" class="buddy-chat-agent-turn__status">
        <span class="buddy-chat-agent-turn__status-label">{{ statusLabel }}</span>
        <span class="buddy-chat-agent-turn__duration">{{ duration }}</span>
      </div>
    </div>
    <div v-if="showIdentity !== false" class="buddy-chat-agent-turn__divider" aria-hidden="true" />
    <BuddyChatAgentTurnFlow
      v-if="turn.nodes.length || failureDetailText"
      ref="flow"
      :active="isActive"
      :collapsed="collapsed"
      :completed="turn.status === 'completed'"
      :disclosure-id="disclosureId"
      :duration="duration"
      :failure-detail-text="failureDetailText"
      :language="language"
      :nodes="turn.nodes"
      :status-label="statusLabel"
      :top-toggle="showTopProcessToggle"
      :awaiting-output="isActive && awaitingOutput"
      @toggle="toggleDisclosure"
    />
    <p
      v-if="resultNoticeText"
      class="buddy-chat-agent-turn__result"
      :data-task-result-run-id="!isActive ? turn.runId : undefined"
      :class="{ 'is-failure': notice?.kind === 'failure' }"
    >
      {{ resultNoticeText }}
    </p>
    <slot name="before-actions" />
    <BuddyChatActionToolbar
      v-if="showActions"
      :actions="actions"
      :branch-actions-disabled="branchActionsDisabled"
      :branch-navigator="branchNavigator ?? null"
      class="buddy-chat-agent-turn__actions"
      :copy-text="actionCopyText"
      :created-at="turn.completedAt ?? turn.startedAt"
      :language="language"
      role="assistant"
      :target-key="`run-${turn.runId}`"
      :usage="ownsResultActions ? resultUsage ?? turn.usage : null"
      :following-up="followingUp"
      @activate-branch="(branchId, beside) => emit('activateBranch', branchId, beside)"
      @regenerate="emit('regenerate')"
      @followup="emit('followup')"
    />
  </section>
</template>

<style scoped lang="scss">
.buddy-chat-agent-turn {
  display: grid;
  min-width: 0;
  align-items: start;
  color: var(--buddy-chat-process-color);
}

.buddy-chat-agent-turn__heading {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.buddy-chat-agent-turn__divider {
  min-width: 0;
  margin-top: var(--buddy-chat-gap-block);
  border-top: 1px solid var(--buddy-border-subtle);
}

.buddy-chat-agent-turn__process-toggle {
  width: 100%;
  max-width: none;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;

  &:disabled {
    opacity: 1;
    cursor: default;
  }

  &:focus-visible {
    outline: 2px solid var(--buddy-focus-ring);
    outline-offset: 3px;
  }
}

.buddy-chat-agent-turn__status {
  display: inline-flex;
  flex: none;
  align-items: baseline;
  gap: 6px;
  color: var(--buddy-text-muted);
  font-size: var(--buddy-chat-tool-font-size);
  line-height: 20px;
}

.buddy-chat-agent-turn__duration {
  font-variant-numeric: tabular-nums;
}

.buddy-chat-agent-turn__process-chevron {
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--buddy-text-muted);
  opacity: 0.7;
  transition: transform 120ms ease;

  &.is-open {
    transform: rotate(90deg);
  }
}

.buddy-chat-agent-turn.is-failed .buddy-chat-agent-turn__status {
  color: var(--buddy-chat-danger-color);
}

.buddy-chat-agent-turn__result {
  margin: var(--buddy-chat-gap-section) 0 0;
  color: var(--buddy-chat-tool-body-color);
  font-size: 14px;
  line-height: 1.6;
  white-space: pre-wrap;

  &.is-failure {
    color: var(--buddy-chat-danger-color);
  }
}

.buddy-chat-agent-turn__actions {
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;

  &:has([data-speech-playing="true"]),
  .buddy-chat-agent-turn:hover &,
  .buddy-chat-agent-turn:focus-within & {
    opacity: 1;
    pointer-events: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .buddy-chat-agent-turn__actions,
  .buddy-chat-agent-turn__process-chevron {
    transition: none;
  }
}

@media (hover: none) {
  .buddy-chat-agent-turn__actions {
    opacity: 1;
    pointer-events: auto;
  }
}
</style>
