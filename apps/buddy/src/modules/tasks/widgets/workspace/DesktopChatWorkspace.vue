<script setup lang="ts">
import type { LocalArtifact } from '@buddy-shared/artifacts/artifactApi'
import type { LocalConversationTimelineItem } from '@buddy-shared/conversation/conversationApi'
import type { LocalConversationTreeNode } from '@buddy-shared/conversation/conversationTree'
import type { BuddyChatMessageListHandle } from '../transcript/chatMessageViewport'
import type { ChatWorkspaceEmits, ChatWorkspaceProps } from './typing'
import type { SelectionReferenceRequest } from '@/shared/ui/selection/workbenchSelectionReferences'
import { isBuddyMessageQuote, readBuddyUserMessageContent } from '@buddy-shared/conversation/buddyUserContent'
import { conversationTreePreview } from '@buddy-shared/conversation/conversationTreePreview'
import { useElementSize, useEventListener } from '@vueuse/core'
import { useMessage } from 'naive-ui'
import { computed, defineAsyncComponent, nextTick, onScopeDispose, shallowRef, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { useTaskEnvironment } from '@/modules/tasks/taskContext'
import DesktopRuntimePane from '@/platform/runtime/DesktopRuntimePane.vue'
import WorkbenchSlot from '@/shared/ui/contributions/WorkbenchSlot.vue'
import ResourceSelectionQuoteMenu from '@/shared/ui/selection/ResourceSelectionQuoteMenu.vue'
import { useSelectionReferences } from '@/shared/ui/selection/workbenchSelectionReferences'
import { getChatMessageDisplayText } from '../../model/transcript/chatMessageContent'
import { useConversationCanvasBranchNavigation } from '../../state/conversations/useConversationCanvasBranchNavigation'
import { useConversationNodeDetail } from '../../state/conversations/useConversationNodeDetail'
import { provideExecutionTree } from '../../state/runs/chatExecutionContext'
import ConversationNodeDetail from '../canvas/ConversationNodeDetail.vue'
import { useConversationDetailResize } from '../canvas/useConversationDetailResize'
import BuddyUserQuestions from '../questions/BuddyUserQuestions.vue'
import { readChatQuoteSelection } from '../quotes/chatQuoteSelection'
import { useChatQuoteNavigation } from '../quotes/useChatQuoteNavigation'
import { useTaskResultRead } from '../task-index/useTaskResultRead'
import { useProvideChatActorMention } from '../transcript/chatActorMentionContext'
import { provideChatBuddyIdentity } from '../transcript/chatBuddyIdentity'
import DesktopChatTranscript from '../transcript/DesktopChatTranscript.vue'
import DesktopChatWelcome from '../welcome/DesktopChatWelcome.vue'
import DesktopChatFindBar from './DesktopChatFindBar.vue'
import DesktopChatPageFrame from './DesktopChatPageFrame.vue'
import DesktopFollowupContext from './DesktopFollowupContext.vue'
import DesktopTaskComposer from './DesktopTaskComposer.vue'
import DesktopTaskNotices from './DesktopTaskNotices.vue'
import { useChatWorkspace } from './useChatWorkspace'

const props = withDefaults(defineProps<ChatWorkspaceProps>(), { active: true })
const emit = defineEmits<ChatWorkspaceEmits>()
defineSlots<{
  composerLeadingContext?: () => unknown
}>()
const executionTree = provideExecutionTree(props.workspace.executionTree, props.workspace.transcript.loadActivityDetail)
provideChatBuddyIdentity(() => [
  ...props.workspace.transcript.runs.value,
  ...executionTree.records.value.map(execution => ({ id: execution.runId, buddyId: execution.buddyId })),
])
const DesktopConversationCanvas = defineAsyncComponent(() => import('../canvas/DesktopConversationCanvas.vue'))
const composerRef = useTemplateRef<InstanceType<typeof DesktopTaskComposer>>('composerRef')
function canMentionActor(actorId: string) {
  return props.active && props.workspace.status.runtimeState.value.status === 'ready'
    && !props.workspace.status.isClosing.value
    && !props.workspace.execution.isSending.value
    && !props.workspace.execution.isMutatingBranch.value
    && props.workspace.session.members.memberIds.value.includes(actorId)
}
useProvideChatActorMention({
  canMentionActor,
  mentionActor: (reference) => {
    if (canMentionActor(reference.actorId))
      composerRef.value?.mentionActor(reference)
  },
})
const canvasRef = useTemplateRef<InstanceType<typeof DesktopConversationCanvas>>('canvasRef')
const canvasVisited = shallowRef(false)
const nodeDetail = useConversationNodeDetail({
  load: input => props.workspace.context.getNodeDetail(input),
  conversationId: computed(() => props.workspace.session.activeConversationId.value),
  language: computed(() => props.workspace.language.value),
  runs: computed(() => props.workspace.transcript.runs.value),
  runEventBuckets: computed(() => props.workspace.transcript.runEventBuckets.value),
  runOutputs: computed(() => props.workspace.transcript.runOutputs.value),
  changeSets: computed(() => props.workspace.transcript.changeSets.value),
  userQuestions: computed(() => props.workspace.questions.records.value),
})
const canvasBranchNavigation = useConversationCanvasBranchNavigation({
  activeBranchId: computed(() => props.workspace.session.activeBranchId.value),
  activeConversationId: computed(() => props.workspace.session.activeConversationId.value),
  branches: computed(() => props.workspace.transcript.branches.value),
  tree: computed(() => props.workspace.tree.data.value),
  activateBranch: branchId => props.workspace.transcript.activateCanvasBranch(branchId),
})
const detailVisible = computed(() => props.viewMode === 'canvas' && nodeDetail.visible.value)
const selectedNode = computed(() => {
  const target = detailVisible.value ? nodeDetail.target.value : null
  return props.workspace.tree.data.value?.nodes.find(node => target?.kind === 'question'
    ? node.kind === 'question' && node.messageId === target.messageId
    : target?.kind === 'answer' && node.kind === 'answer' && node.attempts.some(attempt => attempt.runId === target.runId)) ?? null
})
const selectedNodeId = computed(() => selectedNode.value?.id ?? null)
const foreignDetail = computed(() => detailVisible.value && selectedNode.value !== null && selectedNode.value.branchId !== props.workspace.session.activeBranchId.value)
const canvasFloatingDock = computed(() => props.viewMode === 'canvas' && (!detailVisible.value || foreignDetail.value))
const page = useTemplateRef<InstanceType<typeof DesktopChatPageFrame>>('page')
const pageRef = computed(() => page.value?.element ?? null)
const composerDockRef = useTemplateRef<HTMLElement>('composerDockRef')
const { height: composerDockHeight } = useElementSize(composerDockRef, undefined, { box: 'border-box' })
const detailResize = useConversationDetailResize(pageRef, detailVisible)
const editingQuestion = computed(() => nodeDetail.target.value?.kind === 'question'
  && props.workspace.execution.editingMessageId.value === nodeDetail.target.value.messageId)
const composerVisible = computed(() => !props.workspace.session.activeConversation.value?.archivedAt && !props.workspace.session.activeSpace.value?.archivedAt && (!detailVisible.value || nodeDetail.target.value?.kind === 'answer' || editingQuestion.value))
const followup = computed(() => {
  const target = props.workspace.composer.target.value
  return target.kind === 'message_followup' ? target : null
})
const canvasSubmissionAllowed = computed(() => !canvasBranchNavigation.blocksSend.value
  || (followup.value !== null && !canvasBranchNavigation.isSwitching.value))
const followupPreview = computed(() => {
  const target = followup.value
  if (!target)
    return ''
  const timeline: readonly LocalConversationTimelineItem[] = props.workspace.transcript.timelineItems.value
  const message = timeline.find(item => item.kind === 'message' && item.id === target.assistantMessageId)
  if (message?.kind === 'message') {
    const text = getChatMessageDisplayText(message)
    if (text.trim())
      return conversationTreePreview(text)
    const group = message.runId ? executionTree.groups.value.byRoot.get(message.runId) : null
    const runIds = new Set(group?.records.map(record => record.runId) ?? [])
    for (const item of timeline.toReversed()) {
      if (item.kind !== 'message' || item.role !== 'assistant' || !item.runId || item.runId === message.runId || !runIds.has(item.runId))
        continue
      const text = getChatMessageDisplayText(item)
      if (text.trim())
        return conversationTreePreview(text)
    }
  }
  return props.workspace.tree.data.value?.nodes.find(node => node.messageId === target.assistantMessageId)?.text ?? ''
})
const { t } = useBuddyI18n(() => props.workspace.language.value)
watch(() => props.viewMode, (value) => {
  if (value === 'canvas') {
    canvasVisited.value = true
  }
  else {
    nodeDetail.close()
    canvasBranchNavigation.clear()
  }
}, { immediate: true })
const messageList = useTemplateRef<BuddyChatMessageListHandle>('messageList')
const message = useMessage()
const environment = useTaskEnvironment()
const { contentUnavailable, isEmpty, isLoading, language, regenerateAssistant, transcriptBindings, viewport, welcomeVariant } = useChatWorkspace(
  props,
  messageList,
  {
    searchQuery: () => environment.notificationTarget.value?.query,
    onRevealError: () => message.error(t('desktop.notification.messageUnavailable')),
    onRevealed: messageId => environment.completeNotificationReveal?.(props.workspace.session.activeConversationId.value ?? '', messageId),
    onRevealCancelled: messageId => environment.completeNotificationReveal?.(props.workspace.session.activeConversationId.value ?? '', messageId, 'cancelled'),
  },
)
watch([pageRef, contentUnavailable], ([element, loading], _, cleanup) => {
  if (!element || loading)
    return
  let cancelled = false
  cleanup(() => cancelled = true)
  void nextTick(() => {
    if (!cancelled)
      emit('ready')
  })
}, { flush: 'post' })
useTaskResultRead({
  root: pageRef,
  conversationId: computed(() => props.workspace.session.activeConversationId.value),
  marks: () => props.workspace.marks,
  disabled: computed(() => !props.active || contentUnavailable.value
    || (props.viewMode !== 'canvas' && (viewport.isPositioning.value || viewport.isRestoringPosition.value))
    || props.workspace.status.isClosing.value || props.workspace.status.runtimeState.value.status !== 'ready'),
})

const freshDraft = computed(() => props.workspace.restoration.freshDraft?.value === true)
watch(composerRef, (composer) => {
  if (composer && freshDraft.value && props.active && composerVisible.value)
    composer.focus()
}, { flush: 'post', once: true })

async function focusComposer() {
  if (!composerVisible.value)
    closeNodeDetail()
  await nextTick()
  composerRef.value?.focus()
}

async function beginFollowup(assistantMessageId: string, branchId: string) {
  if (canvasBranchNavigation.isSwitching.value)
    return
  const conversationId = props.workspace.session.activeConversationId.value
  if (conversationId && await props.workspace.execution.beginFollowup({ kind: 'message_followup', conversationId, branchId, assistantMessageId })) {
    canvasBranchNavigation.clear()
    await focusComposer()
  }
}

async function cancelFollowup() {
  props.workspace.execution.cancelFollowup()
  await focusComposer()
}

async function locateFollowup() {
  const target = followup.value
  if (!target)
    return
  if (props.viewMode === 'canvas') {
    const node = props.workspace.tree.data.value?.nodes.find(node => node.messageId === target.assistantMessageId)
    if (node)
      canvasRef.value?.focusNode(node.id)
  }
  else {
    await viewport.revealOutlineMessage(target.assistantMessageId)
  }
}

async function openModelSelector() {
  if (!composerVisible.value)
    closeNodeDetail()
  await nextTick()
  composerRef.value?.openModelSelector()
}

const findScope = computed(() => {
  const conversationId = props.workspace.session.activeConversationId.value
  const branchId = props.workspace.session.activeBranchId.value
  return conversationId && branchId ? { conversationId, branchId, scope: 'active' as const } : null
})
const findRequest = computed(() => {
  if (!findScope.value || !props.viewId || environment.chatFind.value?.viewId !== props.viewId || props.viewMode === 'canvas')
    return null
  return { scope: findScope.value, search: environment.searchHistory }
})
function closeFind() {
  if (environment.chatFind.value?.viewId === props.viewId)
    environment.chatFind.value = null
}
watch([findScope, () => props.viewMode], closeFind)
onScopeDispose(closeFind)

const quoteContextKey = computed(() => [props.workspace.session.activeConversationId.value, props.workspace.session.activeBranchId.value, props.workspace.composer.editorKey.value].join(':'))
const quoteOwnerKey = computed(() => [quoteContextKey.value, props.viewMode, nodeDetail.visible.value, nodeDetail.target.value?.kind === 'question' ? nodeDetail.target.value.messageId : nodeDetail.target.value?.runId].join(':'))
const selectionReferences = useSelectionReferences()
const selectionQuoteMenu = useTemplateRef<InstanceType<typeof ResourceSelectionQuoteMenu>>('selectionQuoteMenu')
const quoteMenuVisible = computed(() => props.active && !contentUnavailable.value && !!props.viewId)
const writeQuoteClipboard = (text: string) => environment.clipboard.writeText(text)

function deliverSelectionQuote(request: SelectionReferenceRequest, targetId: string) {
  if (targetId !== props.viewId || !isBuddyMessageQuote(request.quote) || !composerRef.value)
    return undefined
  if (!selectionReferences?.canAdd(request, targetId))
    return 'unavailable' as const
  return composerRef.value.quote(request.quote)
}

function acceptSelectionQuote(targetId: string) {
  pageRef.value?.ownerDocument.getSelection()?.removeAllRanges()
  if (targetId === props.viewId)
    void focusComposer()
}

useEventListener(pageRef, 'contextmenu', (event: MouseEvent) => {
  const menu = selectionQuoteMenu.value
  menu?.close()
  if (!menu || !pageRef.value || !quoteMenuVisible.value)
    return
  const selection = pageRef.value.ownerDocument.getSelection()
  const selected = readChatQuoteSelection(pageRef.value, selection)
  if (!selection || !selected || !selected.body.contains(event.target as Node | null))
    return
  const rect = selection.getRangeAt(0).getBoundingClientRect()
  const show = menu.prepare(selected.quote, event.clientX || rect.left, event.clientY || rect.bottom)
  if (show) {
    event.preventDefault()
    show()
  }
}, { capture: true })
useEventListener(pageRef, 'scroll', () => selectionQuoteMenu.value?.close(), { capture: true, passive: true })
const hasQuestions = computed(() => props.workspace.questions.pending.value.length > 0 || props.workspace.questions.loadError.value)
const canvasBottomInset = computed(() => canvasFloatingDock.value && composerVisible.value ? Math.round(composerDockHeight.value) : 0)
const quoteNavigation = useChatQuoteNavigation({
  root: pageRef,
  ownerKey: quoteContextKey,
  surfaceKey: quoteOwnerKey,
  language: () => props.workspace.language.value,
  conversationId: () => props.workspace.session.activeConversationId.value,
  viewMode: () => props.viewMode,
  revealMessage: async (id) => {
    await viewport.revealMessage(id)
  },
  loadQuote: async (messageId, quoteId) => {
    const conversationId = props.workspace.session.activeConversationId.value
    if (!conversationId)
      return null
    const detail = await props.workspace.context.getNodeDetail({ conversationId, kind: 'question', messageId })
    const item = detail.items.find(item => item.kind === 'message' && item.id === messageId)
    return item?.kind === 'message' ? readBuddyUserMessageContent(item.content)?.userContent.quotes?.find(quote => quote.id === quoteId) ?? null : null
  },
  openSource: async (source) => {
    const node = props.workspace.tree.data.value?.nodes.find(node => source.role === 'user'
      ? node.messageId === source.messageId
      : node.kind === 'answer' && node.attempts.some(attempt => attempt.runId === source.runId))
    if (!node)
      return 'unavailable'
    canvasBranchNavigation.clear()
    emit('showCanvas')
    const current = nodeDetail.target.value
    const alreadyOpen = nodeDetail.visible.value && !nodeDetail.loading.value && !nodeDetail.error.value && (source.role === 'user'
      ? current?.kind === 'question' && current.messageId === source.messageId
      : current?.kind === 'answer' && current.runId === source.runId)
    const ready = alreadyOpen ? undefined : nodeDetail.open(source.role === 'assistant' ? { ...node, runId: source.runId } : node)
    const target = nodeDetail.target.value
    await ready
    await nextTick()
    if (nodeDetail.target.value !== target || !nodeDetail.visible.value || props.viewMode !== 'canvas')
      return 'cancelled'
    canvasRef.value?.focusNode(node.id)
    return nodeDetail.error.value ? 'unavailable' : 'opened'
  },
  locateExternal: quote => selectionReferences?.locateMessage(quote) ?? Promise.resolve(false),
})
watch(() => props.viewId, (viewId, _, onCleanup) => {
  if (!viewId || !selectionReferences)
    return
  onCleanup(selectionReferences.registerMessageReveal(viewId, async (quote, current) => {
    return await quoteNavigation.revealLocal(quote, current) === 'located'
  }))
}, { immediate: true, flush: 'sync' })

function openCanvasNode(node: LocalConversationTreeNode) {
  nodeDetail.open(node)
  canvasBranchNavigation.select(node)
}

function closeNodeDetail() {
  nodeDetail.close()
  canvasBranchNavigation.clear()
}

function retryCanvasBranchActivation() {
  canvasBranchNavigation.retry()
}

async function editNode(node: LocalConversationTreeNode) {
  if (node.kind !== 'question' || !node.messageId)
    return
  canvasBranchNavigation.clear()
  nodeDetail.open(node)
  if (await props.workspace.execution.editUserMessage(node.messageId, node.active ? undefined : node.branchId)) {
    await nextTick()
    composerRef.value?.focus()
  }
}

watch(() => props.workspace.execution.editingMessageId.value, (next, previous) => {
  if (!next && previous && props.workspace.execution.activeRun.value
    && nodeDetail.target.value?.kind === 'question' && nodeDetail.target.value.messageId === previous) {
    nodeDetail.close()
  }
}, { flush: 'post' })

function editDetail() {
  const target = nodeDetail.target.value
  const node = target?.kind === 'question' && props.workspace.tree.data.value?.nodes.find(node => node.messageId === target.messageId)
  if (node)
    void editNode(node)
}

function openDetailArtifact(artifact: LocalArtifact) {
  emit('openNodeArtifact', artifact)
}

function openDetailChanges(id: string) {
  const changes = nodeDetail.data.value?.changeSets.find(changes => changes.changeSetId === id)
  if (changes)
    emit('openNodeChanges', changes)
  else emit('openChanges', id)
}
</script>

<template>
  <DesktopRuntimePane
    :loading="isLoading"
    :failed="workspace.status.conversationLoadFailed.value"
    :language="language"
    :animate="false"
    @retry="workspace.status.retryConversation"
  >
    <DesktopChatPageFrame ref="page" :class="{ 'is-loading': isLoading, 'is-empty': isEmpty && viewMode !== 'canvas', 'has-node-detail': detailVisible, 'is-foreign-detail': foreignDetail, 'is-canvas-floating-dock': canvasFloatingDock, 'is-question-preview': !composerVisible, 'is-resizing-detail': detailResize.dragging.value }" :style="detailVisible ? { '--conversation-detail-width': `${detailResize.width.value}px` } : undefined" :data-view-mode="viewMode">
      <template #content>
        <DesktopChatFindBar
          v-if="findRequest && !isLoading" :request="findRequest" :root="pageRef" :language="language"
          @reveal="viewport.revealSearchMatch" @close="closeFind"
        />
        <DesktopConversationCanvas
          v-if="canvasVisited"
          v-show="viewMode === 'canvas'"
          ref="canvasRef"
          :active="viewMode === 'canvas'"
          :branch-actions-allowed="workspace.execution.canActivateBranch.value && !canvasBranchNavigation.isSwitching.value"
          :workspace="workspace"
          :selected-node-id="selectedNodeId"
          :bottom-inset="canvasBottomInset"
          @focus-composer="focusComposer"
          @open-node="openCanvasNode"
          @open-quote="quoteNavigation.locateStored"
          @edit-node="editNode"
          @open-node-artifact="emit('openNodeArtifact', $event)"
        />
        <WorkbenchSlot v-if="viewMode !== 'canvas' && isEmpty && !isLoading && workspace.welcomeEnabled.value" target="task.welcome">
          <DesktopChatWelcome
            :language="language"
            :variant="welcomeVariant"
            :greeting-enabled="workspace.welcomeGreetingEnabled.value"
          />
        </WorkbenchSlot>

        <DesktopChatTranscript
          v-else-if="viewMode !== 'canvas' && transcriptBindings"
          ref="messageList"
          v-bind="transcriptBindings"
          :branch-actions-disabled="!workspace.execution.canActivateBranch.value || canvasBranchNavigation.isSwitching.value"
          :stopping-run-id="workspace.execution.stoppingRunId.value"
          :followup-message-id="followup?.assistantMessageId"
          class="desktop-chat-page__messages"
          @retry-question="workspace.questions.retry"
          @activate-branch="(branchId, beside) => workspace.transcript.activateBranch(branchId, beside)"
          @content-resize="viewport.handleContentResize"
          @edit-user-message="workspace.execution.editUserMessage"
          @open-artifact="emit('openArtifact', $event)"
          @open-changes="emit('openChanges', $event)"
          @reader-layout-intent="viewport.handleReaderLayoutIntent"
          @viewport-suspend="viewport.handleViewportSuspend"
          @reader-scroll-intent="viewport.handleReaderScrollIntent"
          @regenerate-assistant="regenerateAssistant"
          @followup-assistant="beginFollowup"
          @return-to-latest="viewport.returnToLatest"
          @select-outline-message="viewport.revealOutlineMessage"
          @scroll="(metrics, options) => viewport.handleScroll(metrics, options)"
        />
      </template>

      <div
        v-if="detailVisible" class="desktop-chat-page__detail-resizer" role="separator" tabindex="0" aria-orientation="vertical"
        :aria-label="t('desktop.canvas.resizeDetail')" :aria-valuenow="Math.round(detailResize.width.value)"
        :aria-valuemin="Math.round(detailResize.minimum.value)" :aria-valuemax="Math.round(detailResize.maximum.value)"
        data-testid="canvas-detail-resizer" @pointerdown="detailResize.begin" @keydown="detailResize.keydown"
      />
      <aside v-if="detailVisible && nodeDetail.target.value" class="desktop-chat-page__node-detail" data-testid="canvas-detail-pane">
        <ConversationNodeDetail
          :target="nodeDetail.target.value" :rows="nodeDetail.rows.value" :language="language"
          :stopping-run-id="workspace.execution.stoppingRunId.value"
          :loading="nodeDetail.loading.value" :error="nodeDetail.error.value"
          :can-edit="workspace.execution.canMutateBranch.value" :editing="editingQuestion"
          @close="closeNodeDetail" @reload="nodeDetail.refresh"
          @edit="editDetail"
          @open-artifact="openDetailArtifact" @open-changes="openDetailChanges"
        />
        <div
          v-if="canvasBranchNavigation.status.value && (!followup || canvasBranchNavigation.isSwitching.value)"
          class="desktop-chat-page__branch-notice"
          :data-state="canvasBranchNavigation.status.value.state"
        >
          <span role="status">
            {{ canvasBranchNavigation.status.value.state === 'pending' ? t('desktop.canvas.switchingBranch') : t('desktop.canvas.branchSwitchFailed') }}
          </span>
          <button
            v-if="canvasBranchNavigation.status.value.state === 'failed'"
            type="button"
            @click="retryCanvasBranchActivation"
          >
            {{ t('desktop.canvas.retryBranchSwitch') }}
          </button>
        </div>
      </aside>

      <footer v-show="composerVisible" ref="composerDockRef" class="desktop-chat-page__composer-dock" :data-composer-placement="composerVisible ? detailVisible && !foreignDetail ? 'detail' : 'bottom' : 'hidden'">
        <div class="desktop-chat-page__composer-stack">
          <DesktopTaskNotices
            :execution="workspace.execution"
            :language="language"
            :restoration="workspace.restoration"
            :status="workspace.status"
            @focus-composer="focusComposer"
            @open-settings="emit('openSettings', $event)"
            @select-model="openModelSelector"
          />
          <DesktopFollowupContext
            v-if="followup"
            :language="language"
            :preview="followupPreview"
            :disabled="workspace.execution.isSending.value"
            @cancel="cancelFollowup"
            @locate="locateFollowup"
          />
          <div class="desktop-chat-page__composer-wrapper relative w-full min-w-0">
            <DesktopTaskComposer
              v-if="workspace.restoration.state.value !== 'conflict' && workspace.restoration.state.value !== 'pending'"
              ref="composerRef"
              :composer="workspace.composer"
              :inline-materials="hasQuestions"
              :skill-scope-id="workspace.session.spaceId.value"
              :focus-ready="active && composerVisible && !contentUnavailable && workspace.status.runtimeState.value.status === 'ready'"
              :submission-allowed="canvasSubmissionAllowed"
              :execution="workspace.execution"
              :language="language"
            >
              <template v-if="hasQuestions" #accessory>
                <BuddyUserQuestions class="mb-[0.55rem] max-h-[min(50cqh,calc(100cqh_-_12rem))]" :controller="workspace.questions" :language="language" :initially-collapsed="viewMode === 'canvas'" />
              </template>
              <template #leadingContext>
                <slot name="composerLeadingContext" />
              </template>
            </DesktopTaskComposer>
          </div>
        </div>
      </footer>
      <ResourceSelectionQuoteMenu
        v-if="viewId" ref="selectionQuoteMenu" :view-id="viewId" :owner-key="quoteOwnerKey"
        :visible="quoteMenuVisible" :language="language" :write-clipboard-text="writeQuoteClipboard"
        :deliver="deliverSelectionQuote" :notify-added="targetId => targetId !== viewId" @accepted="acceptSelectionQuote"
      />
      <div v-if="detailResize.dragging.value" class="desktop-chat-page__resize-shield" />
    </DesktopChatPageFrame>
  </DesktopRuntimePane>
</template>

<style scoped lang="scss">
.desktop-chat-page :deep(::highlight(buddy-search-match)) {
  background-color: var(--buddy-text-selection-match, rgba(255, 196, 0, 0.35));
}
.desktop-chat-page :deep(::highlight(buddy-search-current)) {
  background-color: oklch(from var(--buddy-accent-text) l calc(c * 2) h / 46%);
  color: var(--buddy-text-strong);
}

.desktop-chat-page :deep(::highlight(buddy-message-quote)) {
  background-color: var(--buddy-accent-solid);
  color: var(--buddy-text-on-accent);
  text-decoration: underline;
}

.desktop-chat-page.is-loading {
  visibility: hidden;
}

.desktop-chat-page.is-empty {
  display: grid;
  grid-template-rows: auto auto;
  align-content: center;
  padding-block: 1.5rem 3.5rem;

  :deep(.desktop-chat-page__content) {
    flex: none;
    overflow: visible;
  }

  .desktop-chat-page__composer-dock {
    padding-top: 1.75rem;
    padding-bottom: 0;
  }
}

.desktop-chat-page__messages {
  min-height: 0;
  flex: 1;
}

.desktop-chat-page__composer-dock {
  grid-area: composer;
  position: relative;
  z-index: 2;
  flex: none;
  background: var(--buddy-surface-base);
  padding: 0 var(--buddy-chat-inline-gutter) 1rem;
}

.desktop-chat-page.has-node-detail {
  grid-template-columns: minmax(0, 1fr) var(--conversation-detail-width);
  grid-template-areas: 'content detail' 'content composer';
}

.desktop-chat-page.is-question-preview { grid-template-rows: minmax(0, 1fr); grid-template-areas: 'content detail'; }
.desktop-chat-page__detail-resizer { position: relative; grid-column: 2; grid-row: 1 / -1; justify-self: start; width: 1px; z-index: 4; cursor: col-resize; touch-action: none; }
.desktop-chat-page__detail-resizer::before { position: absolute; content: ''; inset: 0 -4px; }
.desktop-chat-page__detail-resizer:hover, .desktop-chat-page__detail-resizer:focus-visible, .is-resizing-detail .desktop-chat-page__detail-resizer { background: var(--buddy-focus-ring); outline: none; }
.desktop-chat-page__resize-shield { position: absolute; inset: 0; z-index: 3; cursor: col-resize; }
.desktop-chat-page.is-resizing-detail { user-select: none; }

.desktop-chat-page.is-canvas-floating-dock {
  grid-template-rows: minmax(0, 1fr);
  grid-template-areas: 'content';
}

.desktop-chat-page.is-canvas-floating-dock.has-node-detail {
  grid-template-areas: 'content detail';
}

.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-dock {
  grid-area: content;
  align-self: end;
  background: transparent;
  pointer-events: none;
}

.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-stack > * {
  pointer-events: auto;
}

.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-wrapper {
  pointer-events: none;
}

.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-wrapper :deep(.chat-message-queue),
.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-wrapper :deep(.desktop-chat-composer__accessory),
.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-wrapper :deep(.desktop-chat-composer__materials:not(.is-floating)),
.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-wrapper :deep(.desktop-chat-composer) {
  pointer-events: auto;
}

.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-wrapper :deep(.desktop-chat-composer) {
  box-shadow: var(--buddy-shadow-overlay);
}

.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-wrapper :deep(.desktop-chat-composer__footer) {
  width: fit-content;
  max-width: 100%;
  margin-inline: auto;
  text-shadow: 0 0 8px var(--buddy-surface-base), 0 0 4px var(--buddy-surface-base);
  pointer-events: auto;
}

.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-stack :deep(.desktop-followup-context) {
  background:
    linear-gradient(var(--buddy-accent-surface-subtle), var(--buddy-accent-surface-subtle)),
    var(--buddy-surface-raised);
  box-shadow: var(--buddy-shadow-soft);
}

.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-stack :deep(.desktop-chat-page__editing) {
  background:
    linear-gradient(var(--buddy-accent-surface), var(--buddy-accent-surface)),
    var(--buddy-surface-raised);
  box-shadow: var(--buddy-shadow-soft);
}

.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-stack :deep(.desktop-approval-card),
.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-stack :deep(.buddy-user-question-card),
.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-stack :deep(.desktop-chat-page__alert),
.desktop-chat-page.is-canvas-floating-dock .desktop-chat-page__composer-wrapper :deep(.chat-message-queue) {
  box-shadow: var(--buddy-shadow-soft);
}

.desktop-chat-page__node-detail {
  display: flex;
  flex-direction: column;
  grid-area: detail;
  min-width: 0;
  min-height: 0;
  border-left: 1px solid var(--buddy-border-subtle);
  overflow: hidden;
}
.desktop-chat-page__node-detail :deep(.conversation-node-detail) { height: auto; min-height: 0; flex: 1; }

.desktop-chat-page__branch-notice { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; border-top: 1px solid var(--buddy-border-subtle); color: var(--buddy-text-secondary); font-size: 12px; }
.desktop-chat-page__branch-notice[data-state='failed'] { color: var(--buddy-status-danger-text); }
.desktop-chat-page__branch-notice button { flex: none; padding: 4px 8px; border: 1px solid var(--buddy-border-subtle); border-radius: 6px; background: var(--buddy-surface-raised); color: var(--buddy-accent-text); cursor: pointer; }
.desktop-chat-page__branch-notice button:focus-visible { outline: 2px solid var(--buddy-focus-ring); }

.has-node-detail .desktop-chat-page__composer-dock {
  border-left: 1px solid var(--buddy-border-subtle);
  background: var(--buddy-surface-base);
  padding: 8px 12px 12px;
}

.desktop-chat-page__composer-stack {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  width: min(100%, var(--buddy-chat-reading-width));
  gap: 0.55rem;
  margin: 0 auto;
}

@container task-pane (max-height: 620px) {
  .desktop-chat-page {
    --desktop-chat-composer-editor-max-height: calc(35cqh - 5rem);
  }

  .desktop-chat-page.is-empty {
    grid-template-rows: minmax(0, 1fr) auto;
    padding-block: 1rem;

    :deep(.desktop-chat-page__content) {
      justify-content: center;
      overflow: hidden;
      container: welcome-region / size;
    }

    .desktop-chat-page__composer-dock {
      padding-top: 0.75rem;
    }
  }
}
</style>
