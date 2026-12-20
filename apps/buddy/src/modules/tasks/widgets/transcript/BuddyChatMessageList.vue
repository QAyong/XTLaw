<script setup lang="ts">
import type { DesktopChatOutlinePosition } from '@buddy-electron/shared/desktopApi'
import type { LocalArtifact } from '@buddy-shared/artifacts/artifactApi'

import type { ChatMessageBranchNavigator } from '../../model/transcript/chatMessageBranches'
import type { ChatTranscriptDisplayRow } from '../../model/transcript/chatMessageTime'
import type { ChatOutlineItem } from '../../model/transcript/chatOutline'
import type { ChatTranscriptRow } from '../../model/transcript/chatTranscriptProjection'
import type {
  BuddyChatMessageListHandle,
  BuddyChatTranscriptViewportHandle,
  ChatMessageScrollAnchor,
  ChatMessageScrollMetrics,
} from './chatMessageViewport'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { useEventListener } from '@vueuse/core'
import { NButton, NSpin } from 'naive-ui'
import { computed, inject, onBeforeUnmount, provide, shallowRef, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import BuddyImagePreview from '@/shared/ui/media/BuddyImagePreview.vue'
import { useDocumentImagePreview } from '@/shared/ui/media/useDocumentImagePreview'
import { getChatMessageFollowupSourceId } from '../../model/transcript/chatMessageActions'
import {
  formatChatDayDividerLabel,
} from '../../model/transcript/chatMessageTime'
import { useExecutionTree } from '../../state/runs/chatExecutionContext'
import { useArtifactActions } from '../artifacts/artifactActionsContext'
import BuddyExecutionGroup from '../executions/BuddyExecutionGroup.vue'
import BuddyQuestionHistory from '../questions/BuddyQuestionHistory.vue'
import BuddyChatAgentTurn from './BuddyChatAgentTurn.vue'
import BuddyChatAgentTurnFlow from './BuddyChatAgentTurnFlow.vue'
import BuddyChatCompactionRow from './BuddyChatCompactionRow.vue'
import BuddyChatExecutionInput from './BuddyChatExecutionInput.vue'
import BuddyChatMessageRow from './BuddyChatMessageRow.vue'
import BuddyChatOutline from './BuddyChatOutline.vue'
import BuddyChatRunActivity from './BuddyChatRunActivity.vue'
import BuddyChatTranscriptViewport from './BuddyChatTranscriptViewport.vue'
import BuddyChatTurnChanges from './BuddyChatTurnChanges.vue'
import BuddyChatTurnOutputs from './BuddyChatTurnOutputs.vue'
import BuddyChatTurnResult from './BuddyChatTurnResult.vue'
import { chatBuddyIdentitiesKey } from './chatBuddyIdentity'
import { provideChatImageScope } from './chatContentContext'
import { provideChatTranscriptPresentation } from './chatTranscriptPresentation'
import { createMountedTranscriptResources, mountedTranscriptResourcesKey, projectedTranscriptKey, registerTaskTranscript } from './taskTranscriptProjection'

const props = defineProps<{
  activeBranchId: string
  actionsDisabled?: boolean
  branchActionsDisabled?: boolean
  branchNavigators: ReadonlyMap<string, ChatMessageBranchNavigator>
  conversationId: string
  displayRows: ReadonlyArray<ChatTranscriptDisplayRow>
  editingMessageId?: string | null
  followupMessageId?: string | null
  followupMessageIds?: ReadonlySet<string>
  hasOlderMessages?: boolean
  isLoadingOlderMessages?: boolean
  isRestoringPosition?: boolean
  language: BuddyLocale
  stoppingRunId?: string | null
  outlineItems: ReadonlyArray<ChatOutlineItem>
  outlineFailed?: boolean
  outlineLoading: boolean
  outlinePosition: DesktopChatOutlinePosition
  showReturnToLatest?: boolean
}>()

const emit = defineEmits<{
  retryQuestion: [requestId: string]
  activateBranch: [branchId: string, beside?: boolean]
  editUserMessage: [messageId: string]
  openArtifact: [artifact: LocalArtifact]
  openChanges: [changeSetId: string]
  prepareOutline: []
  readerLayoutIntent: []
  readerScrollIntent: []
  regenerateAssistant: [sourceRunId: string]
  followupAssistant: [assistantMessageId: string, branchId: string]
  returnToLatest: []
  selectOutlineMessage: [messageId: string]
  scroll: [metrics: ChatMessageScrollMetrics, options?: { userInitiated?: boolean }]
  contentResize: [metrics: ChatMessageScrollMetrics]
}>()

defineSlots<{ tail?: () => unknown }>()

const { t } = useBuddyI18n(() => props.language)
const { preview, prepareImage, openImage } = useDocumentImagePreview(() => props.language)
const artifactActions = useArtifactActions()
const referenceImage = computed(() => preview.value
  ? artifactActions?.chatImageReference(preview.value, props.conversationId, props.activeBranchId)
  : undefined)
provideChatImageScope(() => ({ conversationId: props.conversationId, branchId: props.activeBranchId }))
const projected = inject(projectedTranscriptKey, null)
const presentation = provideChatTranscriptPresentation(() => `${props.conversationId}:${props.activeBranchId}`, () => props.displayRows.map(row => row.key), projected?.presentation)
const historyElement = useTemplateRef<HTMLElement>('historyElement')
useEventListener(historyElement, 'load', prepareImage, { capture: true })
const buddies = inject(chatBuddyIdentitiesKey, null)
const executionTree = useExecutionTree()
const groups = computed(() => projected?.groups ?? executionTree?.groups.value)
const awaitingOutputKey = computed(() => {
  const activity = props.displayRows.at(-1)
  const process = props.displayRows.at(-2)
  return activity?.kind === 'activity' && process?.kind === 'agent-turn' && activity.turn.runId === process.turn.runId ? process.key : null
})
if (!projected) {
  const resources = createMountedTranscriptResources()
  provide(mountedTranscriptResourcesKey, resources)
  watch(historyElement, (element, _, cleanup) => {
    const view = element?.closest<HTMLElement>('.workbench__view[data-view-id]')
    if (view) {
      const available = () => !element?.closest('.desktop-pane-boundary__content.is-covered')
      const facts = () => ({
        list: { ...props },
        buddies: buddies?.value ?? new Map(),
        groups: executionTree?.groups.value,
        selectedRunId: executionTree?.selectedRunId.value,
      })
      const current = () => available() ? facts() : null
      cleanup(registerTaskTranscript(view, () => available()
        ? {
            ...facts(),
            anchor: captureScrollAnchor(),
            presentation,
            current,
            ...resources.capture(),
          }
        : null))
    }
  }, { flush: 'post' })
}
const transcriptViewport = useTemplateRef<BuddyChatTranscriptViewportHandle>('transcriptViewport')
const OUTLINE_HIGHLIGHT_DURATION_MS = 1_200
const activeOutlineMessageId = shallowRef<string | null>(null)
const highlightedOutlineMessageId = shallowRef<string | null>(null)
const executionAnchors = computed(() => {
  const anchors = new Map<string, string>()
  const seen = new Set<string>()
  for (const row of props.displayRows) {
    const runId = row.kind === 'agent-turn' || row.kind === 'activity'
      ? row.turn.runId
      : row.kind === 'message' && row.message.role === 'assistant' ? row.message.runId : null
    const rootRunId = runId ? groups.value?.byRun.get(runId)?.rootRunId ?? runId : null
    if (rootRunId && !seen.has(rootRunId)) {
      seen.add(rootRunId)
      anchors.set(row.key, rootRunId)
    }
  }
  return anchors
})
let outlineHighlightTimer: number | null = null
watch([() => props.conversationId, () => props.activeBranchId], () => {
  activeOutlineMessageId.value = null
  preview.value = null
  clearOutlineHighlight()
})

function recoveryNoticeLabel(
  notice: Extract<ChatTranscriptRow, { kind: 'recovery-notice' }>['notice'],
): string {
  return t('desktop.chat.recoveryAttachmentsMissing', {
    count: notice.missingAttachmentCount,
  })
}

function readScrollMetrics(): ChatMessageScrollMetrics | null {
  return transcriptViewport.value?.readScrollMetrics() ?? null
}

function prepareTurnReplacement(messageId: string, following: boolean) {
  transcriptViewport.value?.prepareTurnReplacement(messageId, following)
}

function finishTurnReplacement() {
  transcriptViewport.value?.finishTurnReplacement()
}

function captureScrollAnchor(): ChatMessageScrollAnchor | null {
  return transcriptViewport.value?.captureScrollAnchor() ?? null
}

function hasScrollAnchor(anchor: ChatMessageScrollAnchor): boolean {
  return transcriptViewport.value?.hasScrollAnchor(anchor) ?? false
}

function restoreScrollAnchor(anchor: ChatMessageScrollAnchor): ChatMessageScrollMetrics | null {
  return transcriptViewport.value?.restoreScrollAnchor(anchor) ?? null
}

function scrollToTail(): ChatMessageScrollMetrics | null {
  return transcriptViewport.value?.scrollToTail() ?? null
}

function scrollToMessage(
  messageId: string,
  behavior?: ScrollBehavior,
): ChatMessageScrollMetrics | null {
  return transcriptViewport.value?.scrollToMessage(resolveFollowupSourceId(messageId), behavior) ?? null
}

function resolveFollowupSourceId(messageId: string) {
  const row = props.displayRows.find(row => row.kind === 'message' && row.turnResult?.finalMessageId === messageId)
  return row?.kind === 'message' ? row.message.id : messageId
}

function highlightMessage(messageId: string) {
  clearOutlineHighlight()
  highlightedOutlineMessageId.value = resolveFollowupSourceId(messageId)
  outlineHighlightTimer = window.setTimeout(() => {
    highlightedOutlineMessageId.value = null
    outlineHighlightTimer = null
  }, OUTLINE_HIGHLIGHT_DURATION_MS)
}

function clearOutlineHighlight() {
  if (outlineHighlightTimer !== null)
    window.clearTimeout(outlineHighlightTimer)
  outlineHighlightTimer = null
  highlightedOutlineMessageId.value = null
}

function scrollTranscript(deltaY: number) {
  transcriptViewport.value?.scrollBy(deltaY)
}

function handleReaderLayoutIntent(event: MouseEvent) {
  if ((event.target as Element | null)?.closest?.('button[aria-expanded], [data-reader-layout-intent] [role="tab"]'))
    emit('readerLayoutIntent')
}

defineExpose<BuddyChatMessageListHandle>({
  prepareTurnReplacement,
  finishTurnReplacement,
  captureScrollAnchor,
  hasScrollAnchor,
  highlightMessage,
  readScrollMetrics,
  restoreScrollAnchor,
  scrollToMessage,
  scrollToTail,
})

onBeforeUnmount(clearOutlineHighlight)
</script>

<template>
  <div
    ref="historyElement"
    class="buddy-chat-message-list"
    role="log"
    @click.capture="handleReaderLayoutIntent"
    @click="openImage"
    @keydown="openImage"
  >
    <BuddyImagePreview
      v-if="preview" show click-to-inspect :language="language" :items="[preview]" :reference-image="referenceImage"
      @update:show="show => { if (!show) preview = null }"
    />
    <div
      v-if="isRestoringPosition || isLoadingOlderMessages"
      class="buddy-chat-message-list__history-status"
      role="status"
    >
      <NSpin :size="14" />
      <span>{{ t(isRestoringPosition ? 'desktop.chat.restoringPosition' : 'desktop.chat.loadingOlder') }}</span>
      <NButton v-if="isRestoringPosition" size="tiny" text @click="emit('returnToLatest')">
        {{ t('desktop.chat.returnToLatest') }}
      </NButton>
    </div>
    <BuddyChatOutline
      :key="`${conversationId}:${activeBranchId}`"
      :active-message-id="activeOutlineMessageId"
      :failed="outlineFailed"
      :is-loading="outlineLoading"
      :items="outlineItems"
      :language="language"
      :position="outlinePosition"
      @prepare="emit('prepareOutline')"
      @select="emit('selectOutlineMessage', $event)"
      @scroll-transcript="scrollTranscript"
    />
    <BuddyChatTranscriptViewport
      :key="`${conversationId}:${activeBranchId}`"
      ref="transcriptViewport"
      :rows="displayRows"
      :editing-message-id="editingMessageId"
      :has-older-messages="hasOlderMessages ?? false"
      :has-tail="!!$slots.tail"
      :return-to-latest-label="t('desktop.chat.returnToLatest')"
      :show-return-to-latest="showReturnToLatest ?? false"
      @active-message-change="activeOutlineMessageId = $event"
      @content-resize="emit('contentResize', $event)"
      @reader-scroll-intent="emit('readerScrollIntent')"
      @return-to-latest="emit('returnToLatest')"
      @scroll="(metrics, options) => emit('scroll', metrics, options)"
    >
      <template #default="{ item }">
        <div
          v-if="item.kind === 'day-divider'"
          class="buddy-chat-day-divider buddy-chat-transcript-row"
        >
          <time :datetime="item.createdAt">
            {{ formatChatDayDividerLabel(item.createdAt, language) }}
          </time>
        </div>

        <BuddyChatMessageRow
          v-else-if="item.kind === 'message'"
          :data-chat-row-key="item.key"
          :actions-disabled="actionsDisabled ?? false"
          :branch-actions-disabled="branchActionsDisabled"
          :branch-navigator="branchNavigators.get(item.turnResult?.runId ?? item.message.id) ?? null"
          class="buddy-chat-transcript-row" :class="[
            { 'is-outline-highlighted': item.message.id === highlightedOutlineMessageId, 'is-speech-end': item.endsSpeech },
          ]"
          :is-intermediate="item.isIntermediate"
          :show-identity="item.showIdentity"
          :show-actions="item.showActions"
          :action-messages="item.actionMessages"
          :active-branch-id="activeBranchId"
          :process-run-id="item.processRunId"
          :result-run-id="item.resultRunId"
          :owns-result-actions="item.ownsResultActions"
          :editing="item.message.id === editingMessageId"
          :can-followup="followupMessageIds?.has(getChatMessageFollowupSourceId(item) ?? '')"
          :following-up="!!followupMessageId && getChatMessageFollowupSourceId(item) === followupMessageId"
          :execution-status="item.executionStatus"
          :language="language"
          :message="item.message"
          :streaming="item.streaming === true"
          :turn-outputs="item.turnOutputs"
          :turn-changes="item.turnChanges"
          :turn-result="item.turnResult"
          :turn-usage="item.turnResult ? groups?.byRoot.get(item.turnResult.runId)?.usage ?? undefined : item.ownsResultActions && item.resultRunId ? groups?.byRoot.get(item.resultRunId)?.usage ?? undefined : undefined"
          @activate-branch="(branchId, beside) => emit('activateBranch', branchId, beside)"
          @open-artifact="emit('openArtifact', $event)"
          @open-changes="emit('openChanges', $event)"
          @regenerate="emit('regenerateAssistant', $event)"
          @followup="emit('followupAssistant', $event, item.turnResult?.branchId ?? item.message.branchId)"
          @start-edit="emit('editUserMessage', item.message.id)"
        >
          <template #before-actions>
            <BuddyExecutionGroup
              v-if="executionAnchors.has(item.key)"
              :key="`${conversationId}:${activeBranchId}:${executionAnchors.get(item.key)}`"
              :root-run-id="executionAnchors.get(item.key)!"
              :language="language"
            />
          </template>
        </BuddyChatMessageRow>

        <BuddyQuestionHistory
          v-else-if="item.kind === 'user-question'"
          :data-chat-row-key="item.key"
          class="buddy-chat-transcript-row pb-[var(--buddy-chat-gap-section)]"
          :request="item.request"
          retryable
          :language="language"
          @retry="emit('retryQuestion', $event)"
        />

        <BuddyChatExecutionInput
          v-else-if="item.kind === 'execution-input'"
          :data-chat-row-key="item.key"
          class="buddy-chat-transcript-row"
          :input="item.input"
          :language="language"
        />

        <BuddyChatTurnResult
          v-else-if="item.kind === 'turn-result'"
          :data-chat-row-key="item.key"
          :data-message-id="item.turn.finalMessageId ?? undefined"
          :actions-disabled="actionsDisabled ?? false"
          :branch-actions-disabled="branchActionsDisabled"
          :branch-navigator="branchNavigators.get(item.turn.runId) ?? null"
          class="buddy-chat-transcript-row"
          :class="{ 'is-outline-highlighted': item.turn.finalMessageId === highlightedOutlineMessageId }"
          :language="language"
          :turn="item.turn"
          :following-up="item.turn.finalMessageId !== null && item.turn.finalMessageId === followupMessageId"
          :can-followup="item.turn.finalMessageId !== null && followupMessageIds?.has(item.turn.finalMessageId)"
          :usage="groups?.byRoot.get(item.turn.runId)?.usage ?? null"
          @activate-branch="(branchId, beside) => emit('activateBranch', branchId, beside)"
          @regenerate="emit('regenerateAssistant', item.turn.runId)"
          @followup="item.turn.finalMessageId && emit('followupAssistant', item.turn.finalMessageId, item.turn.branchId)"
        />

        <BuddyChatAgentTurn
          v-else-if="item.kind === 'agent-turn'"
          :data-chat-row-key="item.key"
          :actions-disabled="actionsDisabled ?? false"
          :branch-actions-disabled="branchActionsDisabled"
          :branch-navigator="branchNavigators.get(item.turn.runId) ?? null"
          class="buddy-chat-transcript-row"
          :class="{ 'is-speech-end': item.endsSpeech }"
          :language="language"
          :owns-result-actions="item.ownsResultActions === true"
          :following-up="item.turn.finalMessageId !== null && item.turn.finalMessageId === followupMessageId"
          :can-followup="item.turn.finalMessageId !== null && followupMessageIds?.has(item.turn.finalMessageId)"
          :execution-status="item.executionStatus"
          :result-usage="groups?.byRoot.get(item.turn.runId)?.usage ?? null"
          :show-identity="item.showIdentity"
          :show-outcome="item.showOutcome"
          :awaiting-output="item.key === awaitingOutputKey"
          :turn="item.turn"
          @activate-branch="(branchId, beside) => emit('activateBranch', branchId, beside)"
          @regenerate="emit('regenerateAssistant', item.turn.runId)"
          @followup="item.turn.finalMessageId && emit('followupAssistant', item.turn.finalMessageId, item.turn.branchId)"
        >
          <template #before-actions>
            <BuddyExecutionGroup
              v-if="executionAnchors.has(item.key)"
              :key="`${conversationId}:${activeBranchId}:${executionAnchors.get(item.key)}`"
              class="mt-[var(--buddy-chat-gap-section)]"
              :root-run-id="executionAnchors.get(item.key)!"
              :language="language"
            />
            <BuddyChatTurnOutputs v-if="item.turnOutputs?.artifacts.length" :data-task-result-run-id="item.turn.runId" :artifacts="item.turnOutputs.artifacts" :language="language" @open-artifact="emit('openArtifact', $event)" />
            <BuddyChatTurnChanges v-if="item.turnChanges" :data-task-result-run-id="item.turn.runId" :change-set="item.turnChanges" :language="language" @open-changes="emit('openChanges', $event)" />
          </template>
        </BuddyChatAgentTurn>

        <BuddyChatRunActivity
          v-else-if="item.kind === 'activity'"
          :data-chat-row-key="item.key"
          class="buddy-chat-transcript-row"
          :language="language"
          :turn="item.turn"
          :stopping="stoppingRunId === item.turn.runId"
          :execution-group="groups?.byRoot.get(item.turn.runId)"
        />

        <div
          v-else-if="item.kind === 'recovery-notice'"
          :data-chat-row-key="item.key"
          class="buddy-chat-system-event buddy-chat-transcript-row is-warning"
          role="status"
        >
          <span>{{ recoveryNoticeLabel(item.notice) }}</span>
        </div>

        <BuddyChatAgentTurnFlow
          v-else-if="item.kind === 'activity-flow'"
          :data-chat-row-key="item.key"
          class="buddy-chat-transcript-row"
          :nodes="item.nodes"
          :failure-detail-text="null"
          :language="language"
        />

        <BuddyChatCompactionRow
          v-else-if="item.kind === 'compaction'"
          :data-chat-row-key="item.key"
          class="buddy-chat-transcript-row"
          :node="item.compaction"
          :language="language"
        />
        <BuddyExecutionGroup
          v-if="item.kind === 'activity' && executionAnchors.has(item.key)"
          :key="`${conversationId}:${activeBranchId}:${executionAnchors.get(item.key)}`"
          class="buddy-chat-transcript-row"
          :data-chat-row-key="`executions:${executionAnchors.get(item.key)}`"
          :root-run-id="executionAnchors.get(item.key)!"
          :language="language"
        />
      </template>
      <template v-if="$slots.tail" #tail>
        <div class="buddy-chat-transcript-row" data-chat-row-key="pending-user-questions">
          <slot name="tail" />
        </div>
      </template>
    </BuddyChatTranscriptViewport>
  </div>
</template>

<style scoped lang="scss">
.buddy-chat-message-list {
  position: relative;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.buddy-chat-message-list :deep(img[aria-haspopup='dialog']) {
  cursor: zoom-in;

  &:focus-visible {
    outline: 2px solid var(--buddy-focus-ring);
    outline-offset: 2px;
  }
}

.buddy-chat-message-list__history-status {
  position: absolute;
  z-index: 2;
  top: 0.45rem;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  white-space: nowrap;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: var(--buddy-radius-micro);
  background: var(--buddy-surface-raised);
  color: var(--buddy-text-secondary);
  font-size: 0.68rem;
  padding: 0.25rem 0.6rem;
  pointer-events: none;
  transform: translateX(-50%);
}

.buddy-chat-transcript-row {
  box-sizing: border-box;
  width: min(
    calc(
      var(--buddy-chat-reading-width)
      + var(--buddy-chat-inline-gutter)
      + var(--buddy-chat-inline-gutter)
    ),
    100%
  );
  margin: 0 auto;
  padding-inline: var(--buddy-chat-inline-gutter);
}

.buddy-chat-agent-turn.buddy-chat-transcript-row {
  padding-bottom: var(--buddy-chat-gap-block);
}

.buddy-chat-agent-turn:has(.buddy-chat-activity-group.is-between-tools) + .buddy-chat-run-activity {
  padding-bottom: calc(var(--buddy-chat-gap-turn) + var(--buddy-chat-activity-row-height) + 2 * var(--buddy-chat-gap-tight));
}

.buddy-chat-message.buddy-chat-transcript-row {
  border-radius: var(--buddy-radius-micro);
  outline: 1px solid transparent;
  outline-offset: -1px;
  transition: outline-color 180ms ease-out;

  &.is-outline-highlighted {
    outline-color: var(--buddy-accent-border);
  }
}

.buddy-chat-day-divider {
  display: flex;
  justify-content: center;
  color: var(--buddy-text-muted);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.25rem;
  padding-block: 0.75rem 1.25rem;
}

.buddy-chat-agent-turn.has-visible-process.buddy-chat-transcript-row {
  padding-bottom: var(--buddy-chat-gap-section);
}

.buddy-chat-agent-turn.buddy-chat-transcript-row.is-speech-end,
.buddy-chat-message.buddy-chat-transcript-row.is-speech-end {
  padding-bottom: var(--buddy-chat-gap-turn);
}

.buddy-chat-transcript-row:has(> .buddy-chat-execution-group):has(+ .buddy-chat-message.is-assistant:not(.is-assistant-continuation)),
.buddy-chat-transcript-row:has(> .buddy-chat-execution-group):has(+ .buddy-chat-agent-turn:not(.is-assistant-continuation)) {
  padding-bottom: 0;
}

.buddy-chat-system-event {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  color: var(--buddy-text-secondary);
  font-size: 0.7rem;
  padding-bottom: 1rem;

  &::before,
  &::after {
    width: min(4rem, 10vw);
    height: 1px;
    background: var(--buddy-border-subtle);
    content: '';
  }

  small {
    color: var(--buddy-text-muted);
    font-size: 0.65rem;
  }

  &.is-warning {
    color: var(--buddy-status-warning-text);

    &::before,
    &::after {
      background: var(--buddy-status-warning-border);
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .buddy-chat-message.buddy-chat-transcript-row {
    transition: none;
  }
}
</style>
