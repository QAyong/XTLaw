<script setup lang="ts">
import type { LocalMessage } from '@buddy-shared/conversation/conversationApi'
import type { LocalRunTokenUsage } from '@buddy-shared/usage/runTokenUsage'
import type { ChatMessageActions } from '../../model/transcript/chatMessageActions'

import type { ChatMessageBranchNavigator } from '../../model/transcript/chatMessageBranches'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { useTimeoutFn } from '@vueuse/core'
import { NButton, useMessage } from 'naive-ui'
import { shallowRef } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { SpeechReadAloud } from '@/modules/speech/ui'
import { ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import WorkbenchMenu from '@/shared/ui/contributions/WorkbenchMenu.vue'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { formatChatMessageTimeLabel } from '../../model/transcript/chatMessageTime'
import BuddyChatToolbarDetails from './BuddyChatToolbarDetails.vue'
import { useChatContent } from './chatContentContext'

const props = defineProps<{
  actions: ChatMessageActions
  branchActionsDisabled?: boolean
  branchNavigator: ChatMessageBranchNavigator | null
  copyText: string
  writeCopy?: () => Promise<void>
  createdAt: string
  language: BuddyLocale
  role: LocalMessage['role']
  targetKey: string
  regenerateTargetKey?: string
  followingUp?: boolean
  usage?: LocalRunTokenUsage | null
}>()

const emit = defineEmits<{
  activateBranch: [branchId: string, beside?: boolean]
  regenerate: []
  followup: []
  startEdit: []
}>()

const { t } = useBuddyI18n(() => props.language)
const { presentationOnly, writeClipboardText } = useChatContent()
const notification = presentationOnly ? null : useMessage()
const copied = shallowRef(false)
const copyReset = useTimeoutFn(() => copied.value = false, 1_400, { immediate: false })

async function copyContent() {
  if (!props.writeCopy && !props.copyText)
    return
  try {
    if (props.writeCopy)
      await props.writeCopy()
    else await writeClipboardText(props.copyText)
    copied.value = true
    copyReset.stop()
    copyReset.start()
  }
  catch {
    notification?.error(t('desktop.chat.copyFailed'))
  }
}
</script>

<template>
  <div class="buddy-chat-action-toolbar" :class="{ 'buddy-chat-action-toolbar--with-usage': usage && role === 'assistant' }">
    <time
      v-if="actions.showTime && role === 'user'"
      class="buddy-chat-action-toolbar__time"
      :datetime="createdAt"
    >
      {{ formatChatMessageTimeLabel(createdAt) }}
    </time>
    <ContentWindowTooltip v-if="actions.showCopy" placement="bottom">
      <template #trigger>
        <NButton
          :data-testid="`copy-${targetKey}`"
          class="buddy-icon-button buddy-chat-action-toolbar__copy-button"
          :class="{ 'is-copied': copied }"
          quaternary
          size="tiny"
          :aria-label="t(copied ? 'desktop.chat.copied' : 'desktop.chat.copy')"
          @click="copyContent"
        >
          <template #icon>
            <DesktopIcon :name="copied ? 'messageCopied' : 'messageCopy'" />
          </template>
        </NButton>
      </template>
      {{ t(copied ? 'desktop.chat.copied' : 'desktop.chat.copy') }}
    </ContentWindowTooltip>
    <SpeechReadAloud v-if="!presentationOnly && actions.showCopy && role === 'assistant' && copyText.trim()" :text="copyText" :owner="targetKey" :language="language" />
    <ContentWindowTooltip v-if="actions.showEdit" placement="bottom">
      <template #trigger>
        <NButton
          :data-testid="`edit-${targetKey}`"
          :disabled="actions.disabled"
          class="buddy-icon-button"
          quaternary
          size="tiny"
          :aria-label="t('desktop.chat.editMessage')"
          @click="emit('startEdit')"
        >
          <template #icon>
            <DesktopIcon name="edit" />
          </template>
        </NButton>
      </template>
      {{ t('desktop.chat.editMessage') }}
    </ContentWindowTooltip>
    <ContentWindowTooltip v-if="actions.showRegenerate" placement="bottom">
      <template #trigger>
        <NButton
          :data-testid="`regenerate-${regenerateTargetKey ?? targetKey}`"
          :disabled="actions.disabled"
          class="buddy-icon-button"
          quaternary
          size="tiny"
          :aria-label="t('desktop.chat.regenerate')"
          @click="emit('regenerate')"
        >
          <template #icon>
            <DesktopIcon name="messageRetry" />
          </template>
        </NButton>
      </template>
      {{ t('desktop.chat.regenerate') }}
    </ContentWindowTooltip>
    <ContentWindowTooltip v-if="actions.showFollowup" placement="bottom">
      <template #trigger>
        <NButton
          :data-testid="`followup-${regenerateTargetKey ?? targetKey}`"
          :disabled="branchActionsDisabled ?? actions.disabled"
          :aria-pressed="followingUp === true"
          class="buddy-icon-button buddy-chat-action-toolbar__followup-button"
          :class="{ 'is-selected': followingUp }"
          quaternary
          size="tiny"
          :aria-label="t('desktop.chat.followup')"
          @click="emit('followup')"
        >
          <template #icon>
            <DesktopIcon name="messageBranch" />
          </template>
        </NButton>
      </template>
      {{ t('desktop.chat.followup') }}
    </ContentWindowTooltip>
    <div v-if="branchNavigator" class="buddy-chat-action-toolbar__branch" role="group" :aria-label="t('desktop.chat.branchPosition', { index: branchNavigator.index, count: branchNavigator.count })">
      <span class="buddy-chat-action-toolbar__branch-step">
        <ContentWindowTooltip placement="bottom">
          <template #trigger>
            <NButton
              :disabled="(branchActionsDisabled ?? actions.disabled) || !branchNavigator.previousBranchId"
              class="buddy-icon-button buddy-chat-action-toolbar__branch-button"
              quaternary
              size="tiny"
              :aria-label="t('desktop.chat.previousBranch')"
              @click="emit('activateBranch', branchNavigator.previousBranchId!)"
            >
              <template #icon>
                <DesktopIcon name="messageBranchPrevious" />
              </template>
            </NButton>
          </template>
          {{ t('desktop.chat.previousBranch') }}
        </ContentWindowTooltip>
        <ContentWindowTooltip v-if="branchNavigator.previousBranchId" placement="bottom">
          <template #trigger>
            <NButton
              :disabled="branchActionsDisabled ?? actions.disabled"
              class="buddy-icon-button buddy-chat-action-toolbar__branch-beside"
              quaternary
              size="tiny"
              :aria-label="t('desktop.chat.openBranchBeside')"
              @click="emit('activateBranch', branchNavigator.previousBranchId, true)"
            >
              <template #icon>
                <DesktopIcon name="messageBranchPrevious" />
              </template>
            </NButton>
          </template>
          {{ t('desktop.chat.openBranchBeside') }}
        </ContentWindowTooltip>
      </span>
      <span class="whitespace-nowrap">{{ branchNavigator.index }} / {{ branchNavigator.count }}</span>
      <span class="buddy-chat-action-toolbar__branch-step">
        <ContentWindowTooltip placement="bottom">
          <template #trigger>
            <NButton
              :disabled="(branchActionsDisabled ?? actions.disabled) || !branchNavigator.nextBranchId"
              class="buddy-icon-button buddy-chat-action-toolbar__branch-button"
              quaternary
              size="tiny"
              :aria-label="t('desktop.chat.nextBranch')"
              @click="emit('activateBranch', branchNavigator.nextBranchId!)"
            >
              <template #icon>
                <DesktopIcon name="messageBranchNext" />
              </template>
            </NButton>
          </template>
          {{ t('desktop.chat.nextBranch') }}
        </ContentWindowTooltip>
        <ContentWindowTooltip v-if="branchNavigator.nextBranchId" placement="bottom">
          <template #trigger>
            <NButton
              :disabled="branchActionsDisabled ?? actions.disabled"
              class="buddy-icon-button buddy-chat-action-toolbar__branch-beside"
              quaternary
              size="tiny"
              :aria-label="t('desktop.chat.openBranchBeside')"
              @click="emit('activateBranch', branchNavigator.nextBranchId, true)"
            >
              <template #icon>
                <DesktopIcon name="messageBranchNext" />
              </template>
            </NButton>
          </template>
          {{ t('desktop.chat.openBranchBeside') }}
        </ContentWindowTooltip>
      </span>
    </div>
    <time
      v-if="actions.showTime && role === 'assistant'"
      class="buddy-chat-action-toolbar__time"
      :datetime="createdAt"
    >
      {{ formatChatMessageTimeLabel(createdAt) }}
    </time>
    <WorkbenchMenu v-slot="{ menu }" :enabled="actions.showCopy" target="message.actions" :values="{ 'message.role': role }" :capture="() => ({ content: copyText })">
      <BuddyChatToolbarDetails
        v-if="branchNavigator?.branchIds?.length || (role === 'assistant' && usage) || menu?.items.length"
        :branch-navigator="branchNavigator"
        :branch-navigation-disabled="branchActionsDisabled ?? actions.disabled"
        :menu="menu"
        :language="language"
        :usage="role === 'assistant' ? usage : null"
        @activate-branch="emit('activateBranch', $event)"
      />
    </WorkbenchMenu>
  </div>
</template>

<style scoped lang="scss">
.buddy-chat-action-toolbar {
  display: flex;
  flex-wrap: wrap;
  min-height: 1.5rem;
  align-items: center;
  gap: 0.15rem;

  :deep(.n-button) {
    color: var(--buddy-text-secondary);
    font-size: 0.68rem;
  }
}

.buddy-chat-action-toolbar--with-usage {
  width: 100%;
  min-width: 0;
}

@container (max-width: 20rem) {
  .buddy-chat-action-toolbar {
    column-gap: 0;
  }
}

.buddy-chat-action-toolbar:has([aria-haspopup='dialog'][aria-expanded='true']) {
  opacity: 1;
  pointer-events: auto;
}

.buddy-chat-action-toolbar__branch {
  display: inline-flex;
  align-items: center;
  gap: 0.05rem;
  margin-left: 0.1rem;
  color: var(--buddy-text-secondary);
  font-size: 0.7rem;
  font-variant-numeric: tabular-nums;

  > span {
    min-width: 2.25rem;
    text-align: center;
  }
}

.buddy-chat-action-toolbar__time {
  display: inline-flex;
  height: 1.5rem;
  align-items: center;
  color: var(--buddy-text-muted);
  font-size: 0.68rem;
  font-variant-numeric: tabular-nums;
  font-weight: 400;
  padding-inline: 0.2rem;
  white-space: nowrap;
}

.buddy-chat-action-toolbar__copy-button {
  transition:
    background-color 160ms ease,
    color 160ms ease;

  &.is-copied {
    background: var(--buddy-accent-surface);
    color: var(--buddy-accent-text);
  }
}

.buddy-chat-action-toolbar__followup-button.is-selected {
  background: var(--buddy-accent-surface);
  color: var(--buddy-accent-text);
}

.buddy-chat-action-toolbar__branch-step {
  display: inline-flex;
  align-items: center;
}

.buddy-chat-action-toolbar__branch-button,
.buddy-chat-action-toolbar__branch-beside {
  width: 1.35rem;
  min-width: 1.35rem;
  height: 1.35rem;
  border-radius: var(--buddy-icon-button-radius);
  padding: 0;

  :deep(.n-button__icon) {
    font-size: 1rem;
  }
}

.buddy-chat-action-toolbar__branch-beside {
  width: 1rem;
  min-width: 1rem;
  height: 1rem;
  opacity: 0;

  :deep(.n-button__icon) {
    font-size: 0.72rem;
  }
}

.buddy-chat-action-toolbar__branch-step:hover .buddy-chat-action-toolbar__branch-beside,
.buddy-chat-action-toolbar__branch-step:focus-within .buddy-chat-action-toolbar__branch-beside {
  opacity: 1;
}
</style>
