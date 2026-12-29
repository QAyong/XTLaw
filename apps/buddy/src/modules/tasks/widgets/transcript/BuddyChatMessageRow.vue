<script setup lang="ts">
import type { LocalArtifact } from '@buddy-shared/artifacts/artifactApi'
import type { LocalChangeSetSummary } from '@buddy-shared/changes/changeApi'
import type { LocalMessage } from '@buddy-shared/conversation/conversationApi'
import type { LocalRunTokenUsage } from '@buddy-shared/usage/runTokenUsage'

import type { ChatAgentTurn } from '../../model/transcript/chatAgentTurn'
import type { ChatMessageBranchNavigator } from '../../model/transcript/chatMessageBranches'
import type { ChatTranscriptTurnOutputs } from '../../model/transcript/chatTranscriptProjection'
import type { ChatTranscriptExecutionStatus } from '../../model/transcript/chatTranscriptTypes'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { computed } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { getChatAssistantClipboardText } from '../../model/transcript/chatAssistantClipboard'
import { getChatMessageFollowupSourceId, projectChatMessageActions } from '../../model/transcript/chatMessageActions'
import {
  getChatMessageDisplayText,
} from '../../model/transcript/chatMessageContent'
import { writeChatUserClipboard } from '../../model/transcript/chatUserClipboard'
import BuddyChatActionToolbar from './BuddyChatActionToolbar.vue'
import BuddyChatActorProcess from './BuddyChatActorProcess.vue'
import BuddyChatAgentIdentity from './BuddyChatAgentIdentity.vue'
import BuddyChatMessageBody from './BuddyChatMessageBody.vue'
import { useChatContent } from './chatContentContext'

const props = defineProps<{
  activeBranchId: string
  actionsDisabled: boolean
  branchActionsDisabled?: boolean
  branchNavigator: ChatMessageBranchNavigator | null
  editing: boolean
  canFollowup?: boolean
  followingUp?: boolean
  executionStatus?: ChatTranscriptExecutionStatus
  isIntermediate?: boolean
  showIdentity?: boolean
  showActions?: boolean
  actionMessages?: readonly LocalMessage[]
  resultRunId?: string
  ownsResultActions?: boolean
  processRunId?: string
  language: BuddyLocale
  message: LocalMessage
  streaming?: boolean
  turnChanges?: LocalChangeSetSummary | null
  turnUsage?: LocalRunTokenUsage
  turnResult?: ChatAgentTurn
  turnOutputs: ChatTranscriptTurnOutputs | null
}>()

const emit = defineEmits<{
  activateBranch: [branchId: string, beside?: boolean]
  openArtifact: [artifact: LocalArtifact]
  openChanges: [changeSetId: string]
  regenerate: [runId: string]
  followup: [assistantMessageId: string]
  startEdit: []
}>()

const { t } = useBuddyI18n(() => props.language)
const { writeClipboardText } = useChatContent()
const followupSourceId = computed(() => getChatMessageFollowupSourceId(props))
const regenerationRunId = computed(() => props.turnResult?.runId ?? (props.ownsResultActions ? props.message.runId : null))
const actions = computed(() => projectChatMessageActions(props.message, props.actionsDisabled, !!regenerationRunId.value, props.canFollowup))
const showAssistantIdentity = computed(() => (
  props.message.role === 'assistant' && props.showIdentity !== false
))
const hasActions = computed(() => (
  props.showActions !== false
  && !props.streaming
  && (
    actions.value.showCopy
    || actions.value.showEdit
    || actions.value.showRegenerate
    || actions.value.showFollowup
    || actions.value.showTime
    || props.branchNavigator !== null
  )
))
const roleLabel = computed(() => t(`message.role.${props.message.role}`))
const presentedArtifacts = computed(() => props.turnOutputs?.artifacts ?? [])
const messageText = computed(() => (props.actionMessages ?? [props.message]).map(message => getChatMessageDisplayText(
  message,
  message.id === props.message.id ? presentedArtifacts.value : [],
)).join('\n\n'))

async function copyMessage() {
  if (props.message.role === 'user')
    return writeChatUserClipboard(props.message, props.activeBranchId, props.language, writeClipboardText)
  await writeClipboardText(getChatAssistantClipboardText(props.message, presentedArtifacts.value, props.language))
}
</script>

<template>
  <article
    class="buddy-chat-message"
    :class="[
      `is-${message.role}`,
      {
        'is-assistant-continuation': message.role === 'assistant' && showIdentity === false,
        'is-intermediate': isIntermediate,
        'is-editing': editing,
        'is-followup-source': followingUp,
        'is-streaming': streaming,
      },
    ]"
    :data-message-id="message.id"
  >
    <BuddyChatAgentIdentity
      v-if="showAssistantIdentity"
      :run-id="message.runId"
      :execution-status="executionStatus"
      :language="language"
    />
    <div
      v-if="showAssistantIdentity"
      class="buddy-chat-message__divider"
      aria-hidden="true"
    />
    <span
      v-else-if="message.role !== 'user' && message.role !== 'assistant'"
      class="buddy-chat-message__role"
    >
      {{ roleLabel }}
    </span>
    <div v-if="editing" class="buddy-chat-message__editing-state" role="status">
      <DesktopIcon name="edit" />
      <span>{{ t('desktop.chat.editingMessage') }}</span>
    </div>
    <BuddyChatMessageBody
      :final="!streaming" :language="language" :message="message" :result-run-id="resultRunId"
      :turn-outputs="turnOutputs" :turn-changes="turnChanges" :write-clipboard-text="writeClipboardText"
      @open-artifact="emit('openArtifact', $event)" @open-changes="emit('openChanges', $event)"
    />
    <BuddyChatActorProcess v-if="processRunId" :run-id="processRunId" :language="language" @open-artifact="emit('openArtifact', $event)" @open-changes="emit('openChanges', $event)" />
    <slot name="before-actions" />
    <BuddyChatActionToolbar
      v-if="hasActions"
      :actions="actions"
      :branch-actions-disabled="branchActionsDisabled"
      :branch-navigator="branchNavigator"
      class="buddy-chat-message__actions"
      :class="{ 'has-usage': turnUsage, 'has-turn-result': turnResult, 'has-branches': branchNavigator }"
      :data-turn-result-run-id="turnResult?.runId"
      :data-task-result-run-id="turnResult?.runId"
      :copy-text="messageText"
      :write-copy="copyMessage"
      :created-at="message.createdAt"
      :language="language"
      :role="message.role"
      :target-key="`message-${message.id}`"
      :regenerate-target-key="turnResult ? `run-${turnResult.runId}` : undefined"
      :usage="turnUsage"
      :following-up="followingUp"
      @activate-branch="(branchId, beside) => emit('activateBranch', branchId, beside)"
      @regenerate="regenerationRunId && emit('regenerate', regenerationRunId)"
      @followup="followupSourceId && emit('followup', followupSourceId)"
      @start-edit="emit('startEdit')"
    />
  </article>
</template>

<style scoped lang="scss">
.buddy-chat-message.is-assistant-continuation {
  row-gap: var(--buddy-chat-gap-tight);

  // Reserve space only while a live status row can replace this message.
  &:first-child:not(.is-between-process-rows) {
    grid-template-rows: minmax(calc(var(--buddy-chat-activity-row-height) + var(--buddy-chat-gap-block)), auto);
  }
}

.buddy-chat-message__divider {
  min-width: 0;
  border-top: 1px solid var(--buddy-border-subtle);
}

.buddy-chat-message.is-intermediate,
.buddy-chat-message.is-streaming.is-assistant {
  padding-bottom: var(--buddy-chat-gap-block);
}

.buddy-chat-message.is-assistant.is-between-process-rows {
  // The following process flow already provides the block gap.
  padding-bottom: 0;
}

.buddy-chat-message.is-assistant:has(+ .buddy-chat-run-activity) {
  padding-bottom: var(--buddy-chat-gap-tight);

  &.is-assistant-continuation:first-child {
    padding-bottom: 0;
  }
}

.buddy-chat-message {
  position: relative;
  display: grid;
  gap: var(--buddy-chat-gap-block);
  padding-bottom: var(--buddy-chat-gap-turn);

  &.is-user {
    justify-items: end;
  }

  &.is-assistant {
    align-items: start;
  }

  &.is-tool {
    color: var(--buddy-text-secondary);
    font-size: 0.75rem;
  }
}

.buddy-chat-message__role {
  display: grid;
  width: var(--buddy-chat-avatar-size);
  min-height: var(--buddy-chat-avatar-size);
  place-items: center;
  color: var(--buddy-text-muted);
  font-size: 0.65rem;
  font-weight: 650;
}

.buddy-chat-message__editing-state {
  display: inline-flex;
  align-items: center;
  justify-self: end;
  gap: 0.3rem;
  color: var(--buddy-accent-text);
  font-size: 0.68rem;
  font-weight: 600;
  line-height: 1.35;

  .desktop-icon {
    font-size: 0.9rem;
  }
}

.buddy-chat-message__interruption {
  max-width: min(42rem, 92%);
  color: var(--buddy-text-secondary);
  font-size: 0.75rem;
  line-height: 1.5;
}

.buddy-chat-message__actions {
  position: absolute;
  bottom: var(--buddy-chat-gap-tight);
  left: var(--buddy-chat-inline-gutter);
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;

  &.has-usage,
  .is-followup-source &,
  &.has-turn-result,
  &.has-branches {
    position: static;
  }

  &:has([data-speech-playing="true"]),
  .buddy-chat-message:hover &,
  .buddy-chat-message:has(:focus-visible) & {
    opacity: 1;
    pointer-events: auto;
  }

  .is-user & {
    right: var(--buddy-chat-inline-gutter);
    left: auto;
    justify-content: flex-end;
  }

}

@media (hover: none) {
  .buddy-chat-message__actions {
    opacity: 1;
    pointer-events: auto;
  }
}
</style>
