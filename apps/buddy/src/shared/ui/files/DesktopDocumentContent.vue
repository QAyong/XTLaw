<script setup lang="ts">
import type { BuddyResourceQuote, BuddyTextQuote } from '@buddy-shared/conversation/buddyUserContent'
import type { editor } from 'monaco-editor/editor/editor.api.js'
import type { FileDocumentMode } from './fileDocumentPresentation'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import type { MarkdownImageResolver } from '@/shared/ui/markdown/markdownImage'
import type { MediaReadingPosition } from '@/shared/ui/media/DesktopMediaPreview.vue'
import type { CaptureMonacoResourceQuote } from '@/shared/ui/selection/useMonacoResourceQuote'
import { imagePreviewItem } from '@buddy-shared/files/imagePreview'
import { NSpin } from 'naive-ui'
import { computed, onScopeDispose, shallowRef, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopMarkdownContent from '@/shared/ui/markdown/DesktopMarkdownContent.vue'
import BuddyImagePreview from '@/shared/ui/media/BuddyImagePreview.vue'
import DesktopMediaPreview from '@/shared/ui/media/DesktopMediaPreview.vue'
import { useDocumentImagePreview } from '@/shared/ui/media/useDocumentImagePreview'
import { readQuoteTextOffset } from '@/shared/ui/selection/quoteText'
import { readResourceTextSelection } from '@/shared/ui/selection/resourceQuoteSelection'
import { useQuoteHighlight } from '@/shared/ui/selection/useQuoteHighlight'
import DesktopMonacoFile from './DesktopMonacoFile.vue'
import { documentFindRanges } from './documentFind'
import { createDocumentFindHighlighter } from './documentFindHighlight'
import MarkdownReading from './MarkdownReading.vue'

export interface DocumentReadingPosition {
  scrollTop?: number
  scrollLeft?: number
  source?: editor.ICodeEditorViewState | null
  media?: MediaReadingPosition
}

const props = withDefaults(defineProps<{ editableMarkdown?: boolean, position?: DocumentReadingPosition, mode: FileDocumentMode | null, name: string, text?: string | null, imageUrl?: string | null, imageCrossOrigin?: boolean, mediaKind?: 'audio' | 'video' | null, mediaUrl?: string | null, resolveImage?: MarkdownImageResolver, visible?: boolean, language: BuddyLocale, writeClipboardText: (text: string) => Promise<void>, wrap?: boolean, sourceReady?: boolean, revealSource?: (quote: BuddyTextQuote) => boolean, quoteSource?: BuddyTextQuote['source'], prepareQuote?: (quote: BuddyResourceQuote, x: number, y: number) => (() => void) | null, captureMonacoQuote?: CaptureMonacoResourceQuote, findOpen?: boolean, findQuery?: string, findIndex?: number, findPaused?: boolean }>(), { wrap: true, visible: true, imageCrossOrigin: false, findOpen: false, findQuery: '', findIndex: 0, findPaused: false })
const emit = defineEmits<{ markdownEdit: [text: string], previewError: [], position: [change: Partial<DocumentReadingPosition>], findResult: [result: { count: number, capped: boolean }], openLink: [href: string] }>()
defineSlots<{ source?: () => unknown, preview?: () => unknown, imageOverlay?: () => unknown }>()
const { preview, prepareImage, openImage } = useDocumentImagePreview(() => props.language)
watch([() => props.imageUrl, () => props.mode, () => props.visible, () => props.name], () => {
  preview.value = null
})
const { t } = useBuddyI18n(() => props.language)
const imageLoaded = shallowRef(false)
watch([() => props.imageUrl, () => props.mode], () => {
  imageLoaded.value = false
})
const markdown = useTemplateRef<HTMLElement>('markdown')
const image = useTemplateRef<HTMLImageElement>('image')
const corsImage = useTemplateRef<HTMLImageElement>('corsImage')
const corsFailed = shallowRef(false)
watch(() => props.imageUrl, () => corsFailed.value = false, { flush: 'sync' })
watch([corsImage, () => props.imageUrl], ([element, src]) => {
  if (!element || !src)
    return
  // Request readable pixels when the preview first mounts. Set the mode before the source
  // and use a fresh URL so Chromium cannot reuse a decoded image from a no-CORS request.
  const url = new URL(src)
  url.searchParams.set('v', crypto.randomUUID())
  element.crossOrigin = 'anonymous'
  element.src = url.href
}, { flush: 'post' })

function restoreScroll() {
  if (markdown.value && props.position) {
    markdown.value.scrollLeft = props.position.scrollLeft ?? 0
    markdown.value.scrollTop = props.position.scrollTop ?? 0
  }
}
watch(markdown, restoreScroll, { flush: 'post' })
function rememberScroll() {
  if (!props.position || !markdown.value)
    return
  emit('position', { scrollTop: markdown.value.scrollTop, scrollLeft: markdown.value.scrollLeft })
}
const monaco = useTemplateRef<InstanceType<typeof DesktopMonacoFile>>('monaco')
const highlight = useQuoteHighlight('buddy-resource-quote')
const findHighlighter = createDocumentFindHighlighter()
let findFrame = 0
let findResultKey = ''
function publishFind(count: number, capped: boolean) {
  const key = `${count}:${capped}`
  if (key === findResultKey)
    return
  findResultKey = key
  emit('findResult', { count, capped })
}
function applyPreviewFind() {
  if (props.mode !== 'preview' || !props.findOpen) {
    findHighlighter.clear()
    findResultKey = ''
    return
  }
  if (props.findPaused)
    return
  const root = markdown.value
  if (!root) {
    publishFind(0, false)
    return
  }
  const { ranges, capped } = documentFindRanges(root.querySelector<HTMLElement>('.markdown-reading .ProseMirror') ?? root, props.findQuery)
  findHighlighter.show(ranges, props.findIndex, root)
  publishFind(ranges.length, capped)
}
function schedulePreviewFind() {
  if (typeof requestAnimationFrame !== 'function') {
    applyPreviewFind()
    return
  }
  cancelAnimationFrame(findFrame)
  findFrame = requestAnimationFrame(() => applyPreviewFind())
}
watch([markdown, () => props.findOpen, () => props.findQuery, () => props.findIndex, () => props.findPaused, () => props.mode, () => props.text], () => {
  schedulePreviewFind()
}, { flush: 'post' })
watch([markdown, () => props.findOpen, () => props.mode], ([element, open, mode], _, onCleanup) => {
  if (!element || !open || mode !== 'preview')
    return
  const observer = new MutationObserver(() => schedulePreviewFind())
  observer.observe(element, { subtree: true, childList: true, characterData: true })
  onCleanup(() => {
    observer.disconnect()
    cancelAnimationFrame(findFrame)
  })
})
onScopeDispose(() => {
  cancelAnimationFrame(findFrame)
  findHighlighter.dispose()
})
const reading = useTemplateRef<InstanceType<typeof MarkdownReading>>('reading')
const ready = computed(() => props.mode === 'preview' ? !!markdown.value && (!props.editableMarkdown || !!reading.value?.ready) : props.sourceReady ?? monaco.value?.ready ?? false)
function reveal(quote: BuddyTextQuote) {
  if (props.mode === 'preview')
    return !!markdown.value && highlight.show(markdown.value, quote, markdown.value)
  return props.revealSource?.(quote) ?? monaco.value?.reveal(quote) ?? false
}
function onCorsImageError(event: Event) {
  if (event.currentTarget === corsImage.value)
    corsFailed.value = true
}
defineExpose({ ready, reveal, sourceEditor: computed(() => monaco.value?.activeEditor), getImageElement: () => corsImage.value ?? image.value })
function selectedTable(event: MouseEvent) {
  const target = event.target as Element | null
  if (!target?.closest?.('table') || target.closest('button, input, textarea, select, [data-quote-exclude]'))
    return null
  return reading.value?.readTable(target)
}
function preserveTableSelection(event: MouseEvent) {
  // A secondary click can move the native caret before contextmenu fires.
  if (event.button === 2 && props.quoteSource && props.prepareQuote && selectedTable(event))
    event.preventDefault()
}
function quoteText(event: MouseEvent) {
  const root = markdown.value
  if (!props.quoteSource || !props.prepareQuote || !root)
    return
  const table = selectedTable(event)
  const selection = root.ownerDocument.getSelection()
  const quote = table
    ? { id: crypto.randomUUID(), source: props.quoteSource, text: table.text, textOffset: readQuoteTextOffset(root, table.range) }
    : readResourceTextSelection(root, selection, props.quoteSource, reading.value?.readCode)
  if (!quote || (!table && !selection?.containsNode(event.target as Node, true)))
    return
  const show = props.prepareQuote(quote, event.clientX, event.clientY)
  if (show) {
    event.preventDefault()
    event.stopPropagation()
    show()
  }
}
</script>

<template>
  <div class="desktop-document-content">
    <BuddyImagePreview v-if="preview" show click-to-inspect :language="language" :items="[preview]" @update:show="show => { if (!show) preview = null }" />
    <slot v-if="mode === 'preview' && $slots.preview" name="preview" />
    <DesktopMediaPreview v-else-if="mode === 'preview' && mediaKind && mediaUrl" :position="position?.media" :kind="mediaKind" :src="mediaUrl" :name="name" :language="language" :visible="visible" @position="media => emit('position', { media })" />
    <article v-else-if="mode === 'preview' && text != null" ref="markdown" class="desktop-document-content__markdown" @scroll.passive="rememberScroll" @mousedown.capture="preserveTableSelection" @contextmenu.capture="quoteText" @load.capture="prepareImage" @click="openImage" @keydown="openImage">
      <MarkdownReading v-if="editableMarkdown" :key="name" ref="reading" :text="text" :name="name" :language="language" :resolve-image="resolveImage" @ready="restoreScroll" @edit="emit('markdownEdit', $event)" @open-link="emit('openLink', $event)">
        <DesktopMarkdownContent :content="text" :resolve-image="resolveImage" code-overflow="scroll" :language="language" :write-clipboard-text="writeClipboardText" @open-link="emit('openLink', $event)" />
      </MarkdownReading>
      <DesktopMarkdownContent v-else :content="text" :resolve-image="resolveImage" code-overflow="scroll" :language="language" :write-clipboard-text="writeClipboardText" @open-link="emit('openLink', $event)" />
    </article>
    <div v-else-if="mode === 'preview' && imageUrl" class="desktop-document-content__image">
      <button type="button" class="grid w-full h-full min-h-0 place-items-center border-0 p-0 bg-transparent cursor-zoom-in" :aria-busy="!imageLoaded" aria-haspopup="dialog" :aria-label="t('desktop.imagePreview.open', { name })" @click="preview = imagePreviewItem(imageUrl, { name }) ?? null">
        <img v-if="imageCrossOrigin && !corsFailed" v-show="imageLoaded" ref="corsImage" :key="imageUrl" decoding="async" :alt="name" draggable="false" @load="imageLoaded = true" @error="onCorsImageError">
        <img v-else v-show="imageLoaded" ref="image" :key="imageUrl" decoding="async" :src="imageUrl" :alt="name" draggable="false" @load="imageLoaded = true" @error="emit('previewError')">
        <NSpin v-if="!imageLoaded" size="small" />
      </button>
      <slot name="imageOverlay" />
    </div>
    <template v-else-if="(mode === 'source' || mode === 'edit') && text != null">
      <slot name="source">
        <DesktopMonacoFile ref="monaco" :view-state="position?.source" :language="language" :text="text" :path="name" :wrap="wrap" :quote-source="quoteSource" :capture-monaco-quote="captureMonacoQuote" :find-open="findOpen && (mode === 'source' || mode === 'edit')" :find-query="findQuery" :find-index="findIndex" @view-state="source => emit('position', { source })" @find-result="emit('findResult', $event)" />
      </slot>
    </template>
    <div v-else class="desktop-document-content__empty">
      {{ name }}
    </div>
  </div>
</template>

<style scoped>
.desktop-document-content { display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--buddy-surface-base); }
.desktop-document-content__markdown { flex: 1; min-height: 0; overflow: auto; padding: 20px 24px 32px; color: var(--buddy-text-primary); font-family: var(--buddy-font-ui); overflow-wrap: anywhere; --buddy-chat-final-font-size: 0.875rem; --buddy-chat-final-line-height: 1.75; }
.desktop-document-content__image { position: relative; display: grid; flex: 1; min-height: 0; overflow: auto; padding: 16px; place-items: center; }
.desktop-document-content__markdown :deep(::highlight(buddy-resource-quote)) { background: var(--buddy-accent-solid); color: var(--buddy-text-on-accent); }
.desktop-document-content__image img { max-width: 100%; max-height: 100%; object-fit: contain; }
.desktop-document-content__empty { display: grid; flex: 1; min-height: 0; place-content: center; padding: 24px; overflow-wrap: anywhere; color: var(--buddy-text-muted); font-size: 13px; }
</style>
