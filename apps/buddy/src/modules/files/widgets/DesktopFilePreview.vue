<script setup lang="ts">
import type { LocalChatApi } from '@buddy-electron/shared/localChatApi'
import type { BuddyFileQuote, BuddyResourceQuote } from '@buddy-shared/conversation/buddyUserContent'
import type { FileTarget, LocalSpaceFilePreview } from '@buddy-shared/spaces/spaceFileApi'
import type { DropdownOption } from 'naive-ui'
import type { AnnotatedImageQuote, AnnotationHistoryCommand, AnnotationQuoteCheckpoint, ImageAnnotationRect } from '@/shared/ui/files/imageAnnotation'
import type { WorkbenchView } from '@/workbench/common/workbench'
import { BUDDY_ATTACHMENT_TOTAL_BYTES_LIMIT } from '@buddy-shared/conversation/attachmentPolicy'
import { resolveBuiltinFileOpening } from '@buddy-shared/files/fileOpening'
import { parseLocalChatPublicError } from '@buddy-shared/runtime/localChatError'
import { requireFileTarget } from '@buddy-shared/spaces/spaceFileApi'
import { ArrowRedo20Regular, ArrowUndo20Regular, ImageEdit20Regular, TextQuote20Regular } from '@vicons/fluent'
import { NButton, NDropdown, useMessage } from 'naive-ui'
import { computed, h, onScopeDispose, shallowRef, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import { useContentWindowPopup } from '@/platform/desktop/useContentWindowPopup'
import { useContentWindowScope } from '@/platform/desktop/useContentWindowScope'
import WorkbenchMenu from '@/shared/ui/contributions/WorkbenchMenu.vue'
import DesktopDocumentContent from '@/shared/ui/files/DesktopDocumentContent.vue'
import DesktopDocumentFindBar from '@/shared/ui/files/DesktopDocumentFindBar.vue'
import DesktopDocumentToolbar from '@/shared/ui/files/DesktopDocumentToolbar.vue'
import { handleDocumentFindKey } from '@/shared/ui/files/documentFind'
import { fileDocumentModes, resolveFileDocumentMode } from '@/shared/ui/files/fileDocumentPresentation'
import { annotatedSnapshotName, annotationExportFits, annotationHistoryCommit, annotationHistoryRedo, annotationHistoryUndo, annotationPreviewUrlAllowed, annotationQuoteAction, annotationThemeColors, bytesToBase64, createSingleFlight, emptyAnnotationHistory, imageElementCanvasReadable, isStaticAnnotatableImageName, quoteAnnotatedImage, readAnimatedPreview, renderAnnotatedPng } from '@/shared/ui/files/imageAnnotation'
import ImageAnnotationSurface from '@/shared/ui/files/ImageAnnotationSurface.vue'
import { revealDocumentMatch } from '@/shared/ui/files/monacoDocumentFind'
import { useDocumentFind } from '@/shared/ui/files/useDocumentFind'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import DesktopFileLoading from '@/shared/ui/loading/DesktopFileLoading.vue'
import ResourceSelectionQuoteMenu from '@/shared/ui/selection/ResourceSelectionQuoteMenu.vue'
import { useResourceQuoteReveal } from '@/shared/ui/selection/useResourceQuoteReveal'
import { useSelectionReferences } from '@/shared/ui/selection/workbenchSelectionReferences'
import { useWorkbench } from '@/workbench/browser/workbenchContext'

import { fileImageResolver } from '../model/documentImageResolver'
import { fileOpeningHandler } from '../model/fileOpeningHandlers'
import { useFileOpening } from '../state/fileOpeningContext'
import { filePreviewRenderer } from './filePreviewRenderers'

const props = withDefaults(defineProps<{ view: WorkbenchView, linkPosition?: { lineNumber: number, column: number, length?: number }, files: LocalChatApi['spaces'], language: 'zh-CN' | 'en-US', writeClipboardText: (text: string) => Promise<void>, toolbarTarget?: HTMLElement | null, visible?: boolean, quoteSnapshot?: (input: AnnotatedImageQuote) => Promise<boolean> }>(), { visible: true })
const emit = defineEmits<{ positioned: [], openLink: [document: FileTarget, href: string] }>()
const { toolbarHost } = useContentWindowScope(() => props.toolbarTarget)
const { labels, controller } = useWorkbench()
const { t } = useBuddyI18n(() => props.language)
const message = useMessage()
const references = useSelectionReferences()
const preview = shallowRef<LocalSpaceFilePreview | null>(null)
const quoteMenu = useTemplateRef<InstanceType<typeof ResourceSelectionQuoteMenu>>('quoteMenu')
function captureMonacoQuote(quote: BuddyResourceQuote) {
  return quoteMenu.value?.captureMonaco(quote) ?? null
}
function prepareQuote(quote: BuddyResourceQuote, x: number, y: number) {
  return quoteMenu.value?.prepare(quote, x, y) ?? null
}
const failed = shallowRef(false)
const missing = shallowRef(false)
const opening = useFileOpening()
const target = computed(() => requireFileTarget(props.view.resource.data))
const imageResolver = computed(() => fileImageResolver(target.value))
const provider = computed(() => (opening?.resolve(props.view.title, 'inline') ?? resolveBuiltinFileOpening(props.view.title, 'inline')).provider)
const previewRenderer = computed(() => filePreviewRenderer({ provider: provider.value, ownerId: props.view.id, target: target.value, source: 'file', resourceReady: true, text: preview.value?.text ?? undefined, name: props.view.title, visible: props.visible, language: props.language }))
const modes = computed(() => fileDocumentModes({ preview: !!fileOpeningHandler(provider.value)?.preview, source: preview.value?.kind === 'text', edit: false }))
const mode = computed({ get: () => resolveFileDocumentMode(props.view.state.mode, modes.value), set: value => controller.updateView(props.view.id, { state: { ...props.view.state, mode: value } }) })
const searchable = computed(() => {
  const value = preview.value
  if (!value || failed.value || value.kind !== 'text')
    return false
  if (mode.value === 'preview' && previewRenderer.value)
    return false
  return mode.value === 'preview' || mode.value === 'source'
})
const find = useDocumentFind()
function onFindKey(event: KeyboardEvent, phase: 'capture' | 'bubble') {
  if (phase === 'capture' ? event.key.toLowerCase() !== 'f' : event.key.toLowerCase() === 'f')
    return
  handleDocumentFindKey(event, { open: find.open.value, searchable: searchable.value, show: find.show, close: find.close, next: find.next, previous: find.previous })
}
const quoteSource = computed<BuddyFileQuote['source'] | undefined>(() => target.value
  ? ({
      kind: 'file',
      title: props.view.title,
      file: target.value,
      format: mode.value === 'preview' ? 'markdown' : 'source',
    })
  : undefined)
const identity = computed(() => {
  const { scheme, id, data } = props.view.resource
  return JSON.stringify([scheme, id, data.conversationId, data.spaceId, data.directoryId, data.revision, data.root, data.path])
})
watch([identity, mode], () => {
  find.index.value = 0
})
watch(searchable, (value) => {
  if (!value)
    find.setResult(0, false)
})
const attempt = shallowRef(0)
watch([identity, attempt], async (_, __, onCleanup) => {
  let active = true
  onCleanup(() => active = false)
  preview.value = null
  failed.value = false
  missing.value = false
  try {
    const value = await props.files.readFile(requireFileTarget(props.view.resource.data))
    if (active)
      preview.value = value
  }
  catch (error) {
    if (active) {
      failed.value = true
      missing.value = error instanceof Error && parseLocalChatPublicError(error.message)?.code === 'FILE_NOT_FOUND'
    }
  }
}, { immediate: true })
const document = useTemplateRef<InstanceType<typeof DesktopDocumentContent>>('document')
watch([() => props.linkPosition, modes, () => document.value?.sourceEditor], ([position, available, editor]) => {
  if (!position || !available.includes('source'))
    return
  if (mode.value === 'preview')
    mode.value = 'source'
  if (editor) {
    revealDocumentMatch(editor, position)
    emit('positioned')
  }
}, { flush: 'post' })
useResourceQuoteReveal({
  viewId: () => props.view.id,
  identity: () => identity.value,
  visible: () => props.visible,
  prepare: () => attempt.value++,
  ready: () => !!preview.value && !!document.value?.ready,
  reveal: quote => document.value?.reveal(quote) ?? false,
})
function loadPreview() {
  attempt.value++
}
function openLink(href: string) {
  emit('openLink', target.value, href)
}
function captureResource() {
  return { resource: requireFileTarget(props.view.resource.data) }
}
const canvasPreview = computed(() => mode.value === 'preview' && !!preview.value?.imageUrl && annotationPreviewUrlAllowed(preview.value.imageUrl) && isStaticAnnotatableImageName(props.view.title) && !previewRenderer.value)
const annotatable = computed(() => props.visible && canvasPreview.value)
const annotationPhase = shallowRef<'off' | 'checking' | 'on'>('off')
const annotationHistory = shallowRef(emptyAnnotationHistory())
const annotationRects = computed(() => annotationHistory.value.marks)
const annotationBusy = shallowRef(false)
const annotationIconTheme = { heightMedium: '28px' }
const annotationSelectedTheme = {
  ...annotationIconTheme,
  colorQuaternary: 'var(--buddy-accent-surface)',
  colorQuaternaryHover: 'var(--buddy-accent-surface-hover)',
  colorQuaternaryPressed: 'var(--buddy-accent-surface-pressed)',
}
const annotationToggleLabel = computed(() => t(annotationPhase.value === 'off' ? 'desktop.chat.imageAnnotation' : 'desktop.chat.imageAnnotationExit'))
const canUndoAnnotation = computed(() => annotationPhase.value === 'on' && !annotationBusy.value && annotationHistory.value.marks.length > 0)
const canRedoAnnotation = computed(() => annotationPhase.value === 'on' && !annotationBusy.value && annotationHistory.value.undone.length > 0)
const quoteReady = computed(() => annotationPhase.value === 'on' && !annotationBusy.value && annotationRects.value.length > 0)
const annotationQuoteScope = computed(() => references?.captureScope(props.view.id) ?? null)
const quoteAction = computed(() => annotationQuoteAction(annotationQuoteScope.value))
const pendingQuoteScope = shallowRef<AnnotatedImageQuote['scope'] | null>(null)
const { overlayTarget, marker } = useContentWindowPopup(computed(() => pendingQuoteScope.value !== null), closeAnnotationQuoteMenu)
const annotationQuoteOptions = computed<DropdownOption[]>(() => pendingQuoteScope.value?.targets.map(target => ({ key: target.id, label: target.label })) ?? [])
const quoteOnce = createSingleFlight()
let annotationGeneration = 0
let suppressQuoteResult = false
let annotationLifetime = new AbortController()
onScopeDispose(() => annotationLifetime.abort())
function resetAnnotation() {
  annotationGeneration += 1
  annotationLifetime.abort()
  annotationLifetime = new AbortController()
  annotationPhase.value = 'off'
  closeAnnotationQuoteMenu()
  annotationHistory.value = emptyAnnotationHistory()
  annotationBusy.value = false
}
function exitAnnotation() {
  suppressQuoteResult = true
  resetAnnotation()
}
watch([identity, () => preview.value?.imageUrl], () => {
  if (annotationPhase.value !== 'off')
    resetAnnotation()
})
watch(annotatable, (value) => {
  if (!value && annotationPhase.value !== 'off')
    resetAnnotation()
})
const quoteLabel = computed(() => {
  const action = quoteAction.value
  if (action.kind === 'direct' && action.named) {
    const target = annotationQuoteScope.value?.targets.find(item => item.id === action.targetId)
    return t('desktop.chat.quoteToTarget', { title: target?.pane?.title ?? target?.label ?? '' })
  }
  return t(action.kind === 'choose' ? 'desktop.chat.quoteChooseTarget' : 'desktop.chat.quoteToCurrent')
})
function closeAnnotationQuoteMenu() {
  pendingQuoteScope.value = null
}
watch([annotationQuoteScope, quoteReady], ([scope, ready]) => {
  const pending = pendingQuoteScope.value
  if (pending && (!ready || !scope || scope.sourceIdentity !== pending.sourceIdentity || scope.targets.length !== pending.targets.length
    || pending.targets.some(target => !scope.targets.some(current => current.id === target.id && current.identity === target.identity)))) {
    closeAnnotationQuoteMenu()
  }
})
function annotationQuoteMenuProps() {
  return {
    ...marker,
    'class': 'buddy-selection-menu resource-selection-menu',
    'role': 'menu',
    'aria-label': t('desktop.chat.quoteChooseTarget'),
    'data-testid': 'image-annotation-target-menu',
  }
}
function renderAnnotationQuoteLabel(option: DropdownOption) {
  const label = String(option.label ?? '')
  return h('span', { class: 'block min-w-0 w-full truncate', title: label }, label)
}
function toggleAnnotationQuoteMenu() {
  if (!quoteReady.value)
    return
  if (pendingQuoteScope.value) {
    closeAnnotationQuoteMenu()
    return
  }
  const scope = annotationQuoteScope.value
  const action = quoteAction.value
  if (!scope || !props.quoteSnapshot || action.kind === 'unavailable') {
    message.warning(t('desktop.chat.quoteNoTarget'))
    return
  }
  if (action.kind === 'choose')
    pendingQuoteScope.value = scope
  else
    quoteAnnotation(scope, action.targetId)
}
function selectAnnotationQuoteTarget(targetId: string | number) {
  const scope = pendingQuoteScope.value
  closeAnnotationQuoteMenu()
  if (scope && typeof targetId === 'string')
    quoteAnnotation(scope, targetId)
}
function previewImage(): HTMLImageElement | null {
  return document.value?.getImageElement() ?? null
}
function failAnnotation(generation: number, key: 'desktop.chat.imageAnnotationUnavailable' | 'desktop.chat.imageAnnotationAnimated') {
  if (generation !== annotationGeneration)
    return
  message.warning(t(key))
  resetAnnotation()
}
async function beginAnnotation() {
  if (!annotatable.value || annotationPhase.value !== 'off')
    return
  const generation = annotationGeneration
  const signal = annotationLifetime.signal
  const image = previewImage()
  suppressQuoteResult = false
  annotationPhase.value = 'checking'
  try {
    if (image && !image.complete)
      await image.decode()
    if (signal.aborted)
      return
    if (!image || !imageElementCanvasReadable(image) || !annotationExportFits(image.naturalWidth, image.naturalHeight)) {
      failAnnotation(generation, 'desktop.chat.imageAnnotationUnavailable')
      return
    }
    const lowerName = props.view.title.toLowerCase()
    if ((lowerName.endsWith('.webp') || lowerName.endsWith('.png')) && await readAnimatedPreview(image.currentSrc || image.src, signal)) {
      failAnnotation(generation, 'desktop.chat.imageAnnotationAnimated')
      return
    }
    if (!signal.aborted)
      annotationPhase.value = 'on'
  }
  catch {
    if (!signal.aborted)
      failAnnotation(generation, 'desktop.chat.imageAnnotationUnavailable')
  }
}
function commitAnnotation(rect: ImageAnnotationRect) {
  if (annotationBusy.value || annotationPhase.value !== 'on')
    return
  annotationHistory.value = annotationHistoryCommit(annotationHistory.value, rect)
}
function applyAnnotationHistory(command: AnnotationHistoryCommand) {
  if (annotationPhase.value !== 'on' || annotationBusy.value)
    return
  const next = command === 'undo' ? annotationHistoryUndo(annotationHistory.value) : annotationHistoryRedo(annotationHistory.value)
  if (next !== annotationHistory.value)
    annotationHistory.value = next
}
function toggleAnnotation() {
  if (annotationPhase.value === 'off')
    void beginAnnotation()
  else
    exitAnnotation()
}
function liveQuoteCheckpoint(generation: number, targetId: string, scopeIdentity: string, targetIdentity: string, imageUrl: string): AnnotationQuoteCheckpoint | null {
  if (generation !== annotationGeneration || annotationPhase.value === 'off')
    return null
  const scope = references?.captureScope(props.view.id)
  const target = scope?.targets.find(item => item.id === targetId)
  if (!scope || !target || scope.sourceIdentity !== scopeIdentity || target.identity !== targetIdentity || preview.value?.imageUrl !== imageUrl)
    return null
  return { sourceIdentity: scopeIdentity, imageUrl, targetId, targetIdentity }
}
function quoteAnnotation(scope: AnnotatedImageQuote['scope'], targetId: string) {
  void quoteOnce(async () => {
    const receive = props.quoteSnapshot
    if (!quoteReady.value || !receive)
      return
    const generation = annotationGeneration
    const imageUrl = preview.value?.imageUrl
    const target = scope.targets.find(item => item.id === targetId)
    const image = previewImage()
    if (!target || !imageUrl || !image || !liveQuoteCheckpoint(generation, targetId, scope.sourceIdentity, target.identity, imageUrl))
      return message.warning(t('desktop.chat.quoteTargetChanged'))
    const checkpoint: AnnotationQuoteCheckpoint = { sourceIdentity: scope.sourceIdentity, imageUrl, targetId, targetIdentity: target.identity }
    suppressQuoteResult = false
    annotationBusy.value = true
    try {
      const marks = annotationRects.value.slice()
      let blob: Blob
      try {
        blob = await renderAnnotatedPng(image, image.naturalWidth, image.naturalHeight, marks, annotationThemeColors())
      }
      catch {
        if (generation === annotationGeneration && !suppressQuoteResult)
          message.warning(t('desktop.chat.imageAnnotationExportFailed'))
        return
      }
      if (blob.size > BUDDY_ATTACHMENT_TOTAL_BYTES_LIMIT) {
        if (generation === annotationGeneration)
          message.warning(t('desktop.chat.attachmentLimit'))
        return
      }
      const base64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()))
      const result = await quoteAnnotatedImage({
        checkpoint,
        readRoute: () => liveQuoteCheckpoint(generation, targetId, scope.sourceIdentity, target.identity, imageUrl),
        receive: current => receive({ scope, targetId, name: annotatedSnapshotName(props.view.title), base64, current }),
      })
      if (suppressQuoteResult || generation !== annotationGeneration)
        return
      const title = target.pane?.title ?? target.label
      if (result === 'added')
        message.success(t('desktop.chat.quoteAddedToTarget', { title }))
      else if (result === 'stale')
        message.warning(t('desktop.chat.quoteTargetChanged'))
      else
        message.warning(t('desktop.chat.attachmentImportFailed'))
    }
    finally {
      if (generation === annotationGeneration)
        annotationBusy.value = false
    }
  })
}
</script>

<template>
  <div class="file-preview" :data-image-annotation="annotationPhase" @keydown.capture="onFindKey($event, 'capture')" @keydown="onFindKey($event, 'bubble')">
    <Teleport v-if="visible" :to="toolbarHost ?? 'body'" :disabled="!toolbarHost">
      <DesktopDocumentToolbar v-model="mode" :name="String(view.resource.data.path)" :modes="modes" :language="language" :embedded="!!toolbarHost" :prioritize-actions="annotatable || annotationPhase !== 'off'" :searchable="searchable" :search-open="find.open.value" @toggle-search="find.toggle()">
        <template #actions>
          <div v-if="annotatable || annotationPhase !== 'off'" class="image-annotation-tools" role="group" :aria-label="t('desktop.chat.imageAnnotation')">
            <template v-if="annotationPhase !== 'off'">
              <ContentWindowTooltip trigger="hover" :delay="350">
                <template #trigger>
                  <span class="image-annotation-tools__slot">
                    <NButton class="image-annotation-action buddy-icon-button" quaternary data-testid="image-annotation-undo" :disabled="!canUndoAnnotation" :aria-label="t('desktop.chat.imageAnnotationUndo')" :theme-overrides="annotationIconTheme" @click="applyAnnotationHistory('undo')">
                      <template #icon>
                        <DesktopIcon :component="ArrowUndo20Regular" />
                      </template>
                    </NButton>
                  </span>
                </template>
                {{ t('desktop.chat.imageAnnotationUndo') }}
              </ContentWindowTooltip>
              <ContentWindowTooltip trigger="hover" :delay="350">
                <template #trigger>
                  <span class="image-annotation-tools__slot">
                    <NButton class="image-annotation-action buddy-icon-button" quaternary data-testid="image-annotation-redo" :disabled="!canRedoAnnotation" :aria-label="t('desktop.chat.imageAnnotationRedo')" :theme-overrides="annotationIconTheme" @click="applyAnnotationHistory('redo')">
                      <template #icon>
                        <DesktopIcon :component="ArrowRedo20Regular" />
                      </template>
                    </NButton>
                  </span>
                </template>
                {{ t('desktop.chat.imageAnnotationRedo') }}
              </ContentWindowTooltip>
              <span class="image-annotation-tools__rule" aria-hidden="true" />
              <ContentWindowTooltip trigger="hover" :delay="350" :disabled="pendingQuoteScope !== null">
                <template #trigger>
                  <span class="image-annotation-tools__slot">
                    <NDropdown
                      :to="overlayTarget"
                      trigger="manual" placement="bottom-end" size="small" :show="pendingQuoteScope !== null" :options="annotationQuoteOptions" :menu-props="annotationQuoteMenuProps"
                      :node-props="option => ({ 'role': 'menuitem', 'aria-label': String(option.label ?? '') })" :render-label="renderAnnotationQuoteLabel"
                      @clickoutside="closeAnnotationQuoteMenu" @update:show="closeAnnotationQuoteMenu" @select="selectAnnotationQuoteTarget"
                    >
                      <NButton
                        class="image-annotation-action buddy-icon-button" quaternary data-testid="image-annotation-quote" :disabled="!quoteReady" :loading="annotationBusy" :aria-label="quoteLabel"
                        :aria-haspopup="quoteAction.kind === 'choose' ? 'menu' : undefined" :aria-expanded="quoteAction.kind === 'choose' ? pendingQuoteScope !== null : undefined"
                        :color="quoteReady ? 'var(--buddy-accent-text)' : undefined" :theme-overrides="annotationIconTheme" @click="toggleAnnotationQuoteMenu" @keydown.tab="closeAnnotationQuoteMenu"
                      >
                        <template #icon>
                          <DesktopIcon :component="TextQuote20Regular" />
                        </template>
                      </NButton>
                    </NDropdown>
                  </span>
                </template>
                {{ quoteLabel }}
              </ContentWindowTooltip>
              <span class="image-annotation-tools__rule" aria-hidden="true" />
            </template>
            <ContentWindowTooltip trigger="hover" :delay="350">
              <template #trigger>
                <span class="image-annotation-tools__slot">
                  <NButton
                    class="image-annotation-action buddy-icon-button" quaternary data-image-annotation-toggle
                    :data-testid="annotationPhase === 'off' ? 'image-annotation-enter' : 'image-annotation-exit'" :aria-pressed="annotationPhase !== 'off'" :aria-label="annotationToggleLabel"
                    :color="annotationPhase === 'off' ? undefined : 'var(--buddy-accent-on-surface)'" :theme-overrides="annotationPhase === 'off' ? annotationIconTheme : annotationSelectedTheme" @click="toggleAnnotation"
                  >
                    <template #icon>
                      <DesktopIcon :component="ImageEdit20Regular" />
                    </template>
                  </NButton>
                </span>
              </template>
              {{ annotationToggleLabel }}
            </ContentWindowTooltip>
          </div>
          <WorkbenchMenu v-if="target" target="resource.actions" :values="{ 'resource.scheme': view.resource.scheme }" :capture="captureResource" />
        </template>
      </DesktopDocumentToolbar>
    </Teleport>
    <div v-if="failed" class="file-preview__notice" role="alert">
      <span>{{ missing ? labels.fileMissing : labels.failed }}</span>
      <button type="button" class="file-preview__retry" @click="loadPreview">
        {{ labels.retry }}
      </button>
    </div>
    <DesktopFileLoading v-else-if="!preview && !previewRenderer" :loading="true" :label="labels.loading" />
    <p v-else-if="!(mode === 'preview' && previewRenderer) && (preview?.kind === 'binary' || preview?.kind === 'oversized')" class="p-[16px] text-muted text-[13px]" role="status">
      {{ language === 'en-US' ? (preview.kind === 'oversized' ? 'This file is too large for the built-in preview.' : 'No available reader supports this file.') : (preview.kind === 'oversized' ? '文件超出内置预览的大小限制。' : '暂无可用阅读器支持此文件。') }}
    </p>
    <div v-else class="file-preview__document">
      <DesktopDocumentFindBar v-if="find.open.value" v-model="find.query.value" :count="find.count.value" :index="find.index.value" :capped="find.capped.value" :focus-token="find.focusToken.value" :language="language" @next="find.next()" @previous="find.previous()" @close="find.close()" @composing="find.composing.value = $event" />
      <DesktopDocumentContent
        ref="document" :mode="mode" :name="view.title" :text="preview?.text" :image-url="preview?.imageUrl" :image-cross-origin="canvasPreview" :media-kind="preview?.kind === 'audio' || preview?.kind === 'video' ? preview.kind : null" :media-url="preview?.mediaUrl" :resolve-image="imageResolver" :visible="visible" :wrap="view.state.wrap !== false" :language="language" :write-clipboard-text="writeClipboardText"
        :quote-source="references ? quoteSource : undefined" :prepare-quote="prepareQuote" :capture-monaco-quote="captureMonacoQuote" :find-open="find.open.value && searchable" :find-query="find.query.value" :find-index="find.index.value" :find-paused="find.composing.value" @find-result="find.setResult($event.count, $event.capped)" @preview-error="failed = true" @scroll.capture="quoteMenu?.close()" @open-link="openLink"
      >
        <template v-if="previewRenderer" #preview>
          <component :is="previewRenderer.component" v-bind="previewRenderer.props" @error="failed = true" />
        </template>
        <template v-if="annotationPhase === 'on'" #imageOverlay>
          <ImageAnnotationSurface :image="previewImage()" :rects="annotationRects" :disabled="annotationBusy" :label="t('desktop.chat.imageAnnotation')" @commit="commitAnnotation" @history="applyAnnotationHistory" />
        </template>
      </DesktopDocumentContent>
    </div>
    <ResourceSelectionQuoteMenu v-if="references" ref="quoteMenu" :view-id="view.id" :owner-key="`${view.id}:${identity}:${mode}`" :language="language" :visible="visible && target !== null" :write-clipboard-text="writeClipboardText" />
  </div>
</template>

<style scoped>
.file-preview { display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: auto; }
.file-preview__document { position: relative; display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; }
.file-preview__notice { display: flex; align-items: center; gap: 8px; padding: 12px; color: var(--buddy-text-secondary); font-size: 12px; }
.file-preview__retry { border: 0; background: transparent; padding: 0; color: var(--buddy-accent-solid); cursor: pointer; text-decoration: underline; font: inherit; font-size: 12px; }
.file-preview__retry:hover { opacity: 0.85; }
.image-annotation-tools { display: inline-flex; flex: none; align-items: center; gap: 2px; }
.image-annotation-tools__slot { display: inline-flex; flex: none; }
.image-annotation-tools__rule { width: 1px; height: 14px; flex: none; margin-inline: 4px; background: var(--buddy-border-subtle); }
.image-annotation-action.buddy-icon-button { width: 28px; height: 28px; flex: none; }
.image-annotation-action.n-button:focus-visible { outline: 2px solid var(--buddy-focus-ring); outline-offset: 1px; }
</style>
