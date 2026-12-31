<script setup lang="ts">
import type { BuddyMessageQuote } from '@buddy-shared/conversation/buddyUserContent'
import type { BuddyServiceTier, BuddyThinkingLevel } from '@buddy-shared/conversation/modelSelection'
import type { BuddyPermissionMode } from '@buddy-shared/permissions/permissionMode'
import type { SpeechProvider } from '@buddy-shared/speech/speechApi'
import type { JSONContent } from '@tiptap/core'
import type { DesktopChatComposerProps } from './typing'
import type { ChatComposerContextOptions, ChatComposerSubmitPayload, ChatPromptContextOption } from '@/modules/prompt-input'
import type { WorkbenchMenuSelection } from '@/shared/ui/contributions/workbenchUiContext'
import { getBuddyUserContentActorReferences } from '@buddy-shared/conversation/buddyUserContent'
import { EditorContent } from '@tiptap/vue-3'
import { useEventListener } from '@vueuse/core'
import { NButton } from 'naive-ui'
import { computed, shallowRef, toRef, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { DesktopModelSelector } from '@/modules/models/ui'
import { chatComposerDocumentToUserContent, createChatComposerContentFromText } from '@/modules/prompt-input'
import { DesktopChatComposerFrame, DesktopPermissionModeSelector } from '@/modules/prompt-input/ui'
import { speechErrorKey, useSpeechRecorder } from '@/modules/speech'
import { SpeechRecorderButton, SpeechRecordingToolbar } from '@/modules/speech/ui'
import ChatContextUsage from '@/modules/tasks/widgets/composer/ChatContextUsage.vue'
import DesktopChatComposerInteractionHost from '@/modules/tasks/widgets/composer/DesktopChatComposerInteractionHost.vue'
import { useChatComposer } from '@/modules/tasks/widgets/composer/useChatComposer'
import WorkbenchMenu from '@/shared/ui/contributions/WorkbenchMenu.vue'
import WorkbenchSlot from '@/shared/ui/contributions/WorkbenchSlot.vue'
import ChatInputMaterialStrip from '../materials/ChatInputMaterialStrip.vue'
import ChatComposerSourceMenu from './ChatComposerSourceMenu.vue'
import ChatComposerSourcePicker from './ChatComposerSourcePicker.vue'
import ComposerTextPreview from './ComposerTextPreview.vue'
import DesktopComposerSubmitActions from './DesktopComposerSubmitActions.vue'
import DesktopComposerToolbar from './DesktopComposerToolbar.vue'

const props = defineProps<DesktopChatComposerProps>()
const emit = defineEmits<{
  attach: []
  retryResource: [resourceId: string]
  dismissInteraction: [id: string]
  send: [payload: ChatComposerSubmitPayload]
  stop: []
  updateContent: [content: string, value: JSONContent]
  updateEffort: [value: BuddyThinkingLevel | null]
  updatePermissionMode: [value: BuddyPermissionMode]
  updateModel: [value: string]
  updateServiceTier: [value: BuddyServiceTier | null]
}>()

defineSlots<{
  leadingContext?: () => unknown
  accessory?: () => unknown
}>()

const deepSearch = defineModel<boolean>('deepSearch', { required: true })

const { t } = useBuddyI18n(() => props.language)
const resourceStrip = useTemplateRef('resourceStrip')
let insertTranscript: ((text: string) => void) | undefined
const speech = useSpeechRecorder({
  onTranscript: (text) => {
    insertTranscript?.(text)
    insertTranscript = undefined
  },
})
const speechError = computed(() => speech.error.value
  ? t(speechErrorKey(speech.error.value, 'speech.failed'))
  : speech.state.value === 'review' && !speech.text.value.trim() ? t('speech.empty') : '')
const {
  activeSuggestionIndex,
  activeTrigger,
  browserNotice,
  browsingPages,
  attachFiles,
  canSubmit,
  isLocalCommand,
  closeSuggestions,
  editor,
  isLoadingContext,
  contextLoadFailed,
  contextOptions,
  navigateDirectory,
  openBrowserPages,
  leaveBrowser,
  leaveSessions,
  sessionScope,
  loadContextOptions,
  modelInputIssue,
  mentionActor,
  clipboardImagePasteMessage,
  pasteIssueMessage,
  materials,
  removeMaterial,
  pastedText,
  addQuote,
  selectPanelSource: selectPanelResource,
  selectSuggestion,
  submit,
  sourceOptions,
  suggestions,
} = useChatComposer({
  browserMentions: toRef(props, 'browserMentions'),
  pasteTextAsAttachment: toRef(props, 'pasteTextAsAttachment'),
  chineseInputTriggers: toRef(props, 'chineseInputTriggers'),
  deepSearch,
  canSend: computed(() => props.canSend && !speech.busy.value),
  composerContent: toRef(props, 'composerContent'),
  draft: toRef(props, 'draft'),
  draftId: toRef(props, 'draftId'),
  editorKey: toRef(props, 'editorKey'),
  resources: toRef(props, 'resources'),
  selectedModel: toRef(props, 'selectedModel'),
  selectedEffort: toRef(props, 'selectedEffort'),
  selectedServiceTier: toRef(props, 'selectedServiceTier'),
  rejectedResourceIds: () => props.rejectedResourceIds,
  isRunning: toRef(props, 'isRunning'),
  isSending: toRef(props, 'isSending'),
  language: toRef(props, 'language'),
  loadContextOptions: (query, deepSearch, scope) => props.loadContextOptions(query, deepSearch, scope),
  beginImport: (files, origin) => props.beginImport(files, origin),
  importPastedText: text => props.importPastedText(text),
  restoreHistoryInput: (source, isCurrent) => props.restoreHistoryInput?.(source, isCurrent) ?? Promise.resolve(null),
  readResourceText: id => props.readResourceText(id),
  selectSource: source => props.selectSource(source),
  onSend: payload => emit('send', payload),
  onUpdateContent: (content, value) => emit('updateContent', content, value),
  onLocateResource: resourceId => resourceStrip.value?.highlightResource(resourceId),
  onLocateMaterial: material => resourceStrip.value?.highlightMaterial(material),
})

const inputDelivery = computed(() => isLocalCommand.value ? undefined : props.inputDelivery)
const queuesSubmission = computed(() => {
  if (isLocalCommand.value)
    return false
  if (inputDelivery.value)
    return inputDelivery.value.mode === 'next'
  return !props.isActorInput && Boolean(props.isRunning || props.hasQueuedMessages)
})
const collaborationCount = computed(() => isLocalCommand.value ? 0 : getBuddyUserContentActorReferences(chatComposerDocumentToUserContent(props.composerContent)).length)
const modelSelectorRef = useTemplateRef<InstanceType<typeof DesktopModelSelector>>('modelSelectorRef')

defineExpose({
  focus: () => editor.value?.commands.focus(),
  inputElement: computed(() => editor.value?.view.dom ?? null),
  openModelSelector: () => modelSelectorRef.value?.open('model'),
  restoreFocus: () => {
    if (editor.value?.isEditable)
      editor.value.view.focus()
  },
  quote: (quote: BuddyMessageQuote) => addQuote(quote),
  mentionActor,
})

const sourceMenuOpen = shallowRef(false)
const suggestionOptions = computed(() => suggestions.value.map(({ option }) => option))
const chooserVisible = computed(() => !sourceMenuOpen.value && Boolean(
  activeTrigger.value && (activeTrigger.value.kind === 'mention' || activeTrigger.value.kind === 'skill' || suggestions.value.length || isLoadingContext.value),
))
const pending = computed(() => activeTrigger.value?.kind === 'mention' && !browsingPages.value && !sessionScope.value && !suggestionOptions.value.length
  && (isLoadingContext.value || contextOptions.value.directory?.scan === 'scanning'))
const showLoading = shallowRef(false)
watch(pending, (waiting, _, onCleanup) => {
  showLoading.value = false
  if (waiting) {
    const timer = setTimeout(() => {
      showLoading.value = true
    }, 90)
    onCleanup(() => clearTimeout(timer))
  }
}, { immediate: true })

const suggestionView = computed<Pick<ChatComposerContextOptions, 'directory'> & { options: readonly ChatPromptContextOption[] } | undefined>((previous) => {
  if (pending.value && !showLoading.value)
    return previous?.directory ? previous : undefined
  return {
    directory: activeTrigger.value?.kind === 'mention' && !browsingPages.value ? contextOptions.value.directory : undefined,
    options: suggestionOptions.value,
  }
})

const suggestionEmptyLabel = computed(() => {
  if (contextLoadFailed.value)
    return t('desktop.chat.sourcePickerLoadFailed')
  if (browsingPages.value)
    return t('desktop.chat.mentionEmpty.pages')
  const trigger = activeTrigger.value
  if (trigger?.kind === 'mention')
    return t(trigger.query ? 'desktop.chat.sourcePickerNoMatches' : 'desktop.chat.sourcePickerNoReferences')
  if (trigger?.kind === 'skill')
    return t(trigger.query ? 'desktop.chat.sourcePickerNoMatches' : 'desktop.chat.sourcePickerNoSkills')
  return t('desktop.chat.sourcePickerNoMatches')
})
const modelInputIssueMessage = computed(() => {
  if (modelInputIssue.value === 'browser_tools_unsupported')
    return t('desktop.chat.browserToolsRequired')
  if (modelInputIssue.value === 'reasoning_unsupported')
    return t('desktop.chat.modelReasoningUnsupported', { value: props.selectedEffort ?? '' })
  if (modelInputIssue.value === 'service_tier_unsupported')
    return t('desktop.chat.modelServiceTierUnsupported', { value: props.selectedServiceTier ?? '' })
  return ''
})

function startRecording(provider: SpeechProvider) {
  const current = editor.value
  if (!current || !current.isEditable || props.isSending)
    return
  const draftId = props.draftId
  const editorKey = props.editorKey
  const { doc, selection } = current.state
  insertTranscript = (text) => {
    if (editor.value !== current || current.isDestroyed || !current.isEditable || props.isSending || props.draftId !== draftId || props.editorKey !== editorKey)
      return
    const transcript = text.trim()
    if (!transcript)
      return
    const content: JSONContent[] = transcript.split(/\r\n?|\n/).flatMap((line, index) => [
      ...(index ? [{ type: 'hardBreak' }] : []),
      ...(line ? [{ type: 'text', text: line }] : []),
    ])
    if (current.state.doc.eq(doc))
      current.chain().focus().insertContentAt({ from: selection.from, to: selection.to }, content).run()
    else current.chain().focus('end').insertContent(content).run()
  }
  closeSuggestions()
  sourceMenuOpen.value = false
  void speech.start(provider)
}
function cancelRecording() {
  speech.cancel()
  insertTranscript = undefined
  editor.value?.commands.focus()
}
useEventListener('keydown', (event) => {
  if (speech.busy.value && event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    cancelRecording()
  }
}, { capture: true })
watch(() => props.editorKey, () => {
  speech.cancel()
  insertTranscript = undefined
})
watch(() => props.isSending, (sending) => {
  if (sending) {
    speech.cancel()
    insertTranscript = undefined
  }
})
watch(() => props.speechEnabled, (enabled) => {
  if (enabled === false)
    speech.cancel(false)
})

function handleFileDragover(event: DragEvent) {
  if (event.dataTransfer?.types.includes('Files'))
    event.preventDefault()
}

function handleFileDrop(event: DragEvent) {
  const files = [...(event.dataTransfer?.files ?? [])]
  if (!files.length)
    return

  event.preventDefault()
  attachFiles(files, 'panel')
}

async function selectConversationFile(option: ChatPromptContextOption) {
  if (await selectPanelResource(option))
    sourceMenuOpen.value = false
}
function captureDraft(): WorkbenchMenuSelection {
  const current = editor.value
  if (!current || !current.isEditable || props.isSending || current.isDestroyed)
    return {}
  const draftId = props.draftId
  const editorKey = props.editorKey
  const { doc, selection } = current.state
  return {
    content: current.getText(),
    apply(result) {
      if (editor.value !== current || current.isDestroyed || !current.isEditable || props.isSending || props.draftId !== draftId || props.editorKey !== editorKey || !current.state.doc.eq(doc))
        return
      if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.insertText !== 'string' || !result.insertText || result.insertText.length > 131072)
        return
      const content = createChatComposerContentFromText(result.insertText).content ?? []
      current.chain().focus().insertContentAt({ from: selection.from, to: selection.to }, content).run()
    },
  }
}
</script>

<template>
  <DesktopChatComposerFrame
    class="desktop-chat-composer-wrap"
    :class="{ 'is-recording': speech.busy.value }"
    single-line-toolbar
    @dragover="handleFileDragover"
    @drop="handleFileDrop"
  >
    <template #attachments>
      <WorkbenchSlot target="composer.accessory" class="desktop-chat-composer__accessory" />
      <slot name="accessory" />
      <ChatInputMaterialStrip
        ref="resourceStrip"
        class="desktop-chat-composer__materials"
        :class="{ 'is-floating': !inlineMaterials && !hasQueuedMessages }"
        :materials="materials"
        :language="language"
        :disabled="isSending"
        removable
        wheel-to-horizontal
        @remove="removeMaterial"
        @retry="emit('retryResource', $event)"
        @preview-text="pastedText.open"
      />
    </template>

    <template #overlay>
      <DesktopChatComposerInteractionHost
        :chooser-visible="chooserVisible"
        :interaction="interaction"
        :language="language"
        @dismiss="emit('dismissInteraction', $event)"
      >
        <template #chooser>
          <ChatComposerSourcePicker
            v-if="suggestionView"
            :stale="pending && !showLoading"
            :active-index="activeSuggestionIndex"
            keyboard-navigation
            :accessible-label="t('desktop.chat.sourcePickerSuggestions')"
            :empty-label="suggestionEmptyLabel"
            :language="language"
            :loading="isLoadingContext"
            :loading-label="t('desktop.chat.loadingContext')"
            :options="suggestionView.options"
            :directory="suggestionView.directory"
            :deep-search="deepSearch"
            :session-scope="sessionScope"
            :browsing-pages="browsingPages"
            :notice="browserNotice"
            :has-more-sessions="contextOptions.hasMoreSessions"
            @leave-browser="leaveBrowser"
            @leave-sessions="leaveSessions"
            @deep-search-change="deepSearch = $event"
            @navigate="navigateDirectory"
            @highlight="activeSuggestionIndex = $event"
            @enter-directory="selectSuggestion($event, 'complete')"
            @select="selectSuggestion"
          >
            <template #extra>
              <NButton
                v-if="activeTrigger?.kind === 'mention' && !browsingPages && !sessionScope"
                class="desktop-chat-composer__browser-pages"
                quaternary
                size="tiny"
                @mousedown.prevent
                @click="openBrowserPages"
              >
                {{ t('desktop.chat.mentionTab.pages') }}
              </NButton>
              <NButton
                v-if="activeTrigger?.kind === 'skill' && manageSkills"
                class="desktop-chat-composer__manage-skills"
                quaternary
                size="tiny"
                @mousedown.prevent
                @click="manageSkills"
              >
                {{ t('desktop.skills.manage') }}
              </NButton>
            </template>
          </ChatComposerSourcePicker>
        </template>
      </DesktopChatComposerInteractionHost>
    </template>

    <template #editor>
      <EditorContent v-if="editor" :editor="editor" />
      <p v-if="pasteIssueMessage" role="status" class="m-0 py-1 text-xs text-muted">
        {{ pasteIssueMessage }}
      </p>
      <p v-if="modelInputIssue === 'browser_tools_unsupported'" role="alert" class="m-0 py-1 text-xs text-danger">
        {{ modelInputIssueMessage }}
      </p>
      <p v-if="speechError" role="alert" class="m-0 py-1 text-xs text-danger">
        {{ speechError }}
      </p>
    </template>

    <template #toolbar>
      <SpeechRecordingToolbar v-if="speech.busy.value" :language="language" :state="speech.state.value" :levels="speech.levels.value" :elapsed-ms="speech.elapsedMs.value" @cancel="cancelRecording" @finish="speech.finish" />
      <DesktopComposerToolbar v-else>
        <template #leading>
          <WorkbenchMenu target="composer.actions" :disabled="isSending" :capture="captureDraft" />
          <ChatComposerSourceMenu
            v-model:show="sourceMenuOpen"
            :disabled="isSelectingFiles || isSending"
            :language="language"
            :loading="isLoadingContext"
            :options="sourceOptions"
            @attach="emit('attach')"
            @query="loadContextOptions"
            @select="selectConversationFile"
            @update:show="show => show && closeSuggestions()"
          />

          <slot name="leadingContext" />

          <div
            class="desktop-chat-composer__permission-mode inline-flex min-w-0 flex-none items-center"
            data-testid="composer-permission-mode"
          >
            <DesktopPermissionModeSelector
              :can-update="canUpdatePermissionSettings"
              :is-updating="isUpdatingPermissionSettings"
              :language="language"
              :permission-mode="permissionMode"
              @update-permission-mode="emit('updatePermissionMode', $event)"
            />
          </div>
        </template>

        <template #actions>
          <div
            class="desktop-chat-composer__context-usage inline-flex min-w-0 flex-none items-center empty:hidden"
            data-testid="composer-context-usage"
          >
            <ChatContextUsage
              :is-running="isRunning"
              :language="language"
              :usage="contextUsage"
            />
          </div>

          <div
            class="desktop-chat-composer__model-selector inline-flex min-w-0 flex-none items-center gap-1"
            data-testid="composer-model-selector"
          >
            <DesktopModelSelector
              ref="modelSelectorRef"
              :busy="Boolean(isUpdatingModel || isLoadingModel)"
              :disabled="Boolean(isSending)"
              :language="language"
              :models="models"
              :providers="providers"
              :placeholder="isLoadingModel ? t('desktop.chat.modelControlLoading') : undefined"
              :selected-effort="selectedEffort"
              :selected-model="selectedModel"
              :selected-model-id="selectedModelId"
              :selected-service-tier="selectedServiceTier"
              @update-effort="emit('updateEffort', $event)"
              @update-model="emit('updateModel', $event)"
              @update-service-tier="emit('updateServiceTier', $event)"
            />
          </div>

          <SpeechRecorderButton :language="language" :disabled="isSending || speechEnabled === false" @start="startRecording" />

          <DesktopComposerSubmitActions
            :language="language"
            :can-submit="canSubmit"
            :queues-submission="queuesSubmission"
            :input-delivery="inputDelivery"
            :is-running="isRunning"
            :is-stopping="isStopping"
            :is-sending="isSending"
            :is-local-command="isLocalCommand"
            :issue-message="clipboardImagePasteMessage || pasteIssueMessage || modelInputIssueMessage"
            @submit="submit"
            @stop="emit('stop')"
          />
        </template>
      </DesktopComposerToolbar>
    </template>

    <template #footer>
      <WorkbenchSlot target="composer.footer" class="desktop-chat-composer__footer">
        <p class="desktop-chat-composer__disclaimer" role="status" :data-testid="collaborationCount > 1 ? 'composer-collaboration-status' : undefined">
          {{ collaborationCount > 1 ? t('desktop.chat.collaborationStatus', { count: collaborationCount }) : t('desktop.chat.disclaimer') }}
        </p>
      </WorkbenchSlot>
    </template>
  </DesktopChatComposerFrame>
  <ComposerTextPreview
    :preview="pastedText.preview.value"
    :language="language"
    :disabled="isSending"
    @close="pastedText.close"
    @retry="pastedText.retry"
    @restore="pastedText.restore"
  />
</template>

<style scoped lang="scss">
.desktop-chat-composer-wrap {
  position: relative;

  &.is-recording :deep(.desktop-chat-composer) {
    border-color: var(--buddy-accent-solid);
  }
}

.desktop-chat-composer {
  &__materials {
    width: max-content;
    max-width: 100%;

    // Keep queued messages above the composer unobscured.
    &.is-floating {
      position: absolute;
      bottom: 100%;
      left: 0;
      margin-bottom: 0.5rem;
      pointer-events: none;

      // Only cards and scrollbar controls should intercept the conversation.
      :deep(.chat-input-material-card),
      :deep(.n-scrollbar-rail) {
        pointer-events: auto;
      }

      // The highlight tint is translucent; layer it on the solid card surface so the transcript does not show through.
      :deep(.chat-input-material-card.is-highlighted) {
        background:
          linear-gradient(var(--buddy-accent-surface), var(--buddy-accent-surface)),
          var(--buddy-surface-raised);
      }
    }
  }

  &__send-trigger {
    display: inline-flex;
    flex: none;
  }

  &__send-action,
  &__queue-action {
    --n-height: var(--buddy-composer-control-height);

    width: var(--buddy-composer-control-height);
    min-width: var(--buddy-composer-control-height);
    height: var(--buddy-composer-control-height);
  }

  @media (prefers-reduced-motion: reduce) {
    &__send-action :deep(.n-base-loading__container) {
      box-sizing: border-box;
      width: 1em;
      height: 1em;
      border: 2px solid currentColor;
      border-right-color: transparent;
      border-radius: 50%;
      animation: none;
    }

    &__send-action :deep(.n-base-loading__icon) { display: none; }
  }

  &__manage-skills {
    font-size: 0.6rem;
    color: var(--buddy-text-muted);

    &:hover {
      color: var(--buddy-accent-text);
    }
  }

  &__accessory { max-height: min(240px, 30vh); overflow: auto; }

  &__footer { margin-top: 0.45rem; }

  &__disclaimer {
    margin: 0;
    color: var(--buddy-text-muted);
    font-size: 0.68rem;
    text-align: center;
  }
}
</style>
