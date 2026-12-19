<script setup lang="ts">
import type { NodeRendererProps, SmoothMarkdownStreamOptions } from 'markstream-vue'
import type { DropdownOption } from 'naive-ui'
import type { FileLinkMenuAction, FileLinkMenuProvider, WebLinkOpenMode } from './fileLinkMenu'
import type { MarkdownImageReference, MarkdownImageResolver, MarkdownRemoteImagePolicy } from './markdownImage'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { localFileLinkPath } from '@buddy-shared/files/fileLink'
import { useEventListener, usePreferredReducedMotion } from '@vueuse/core'
import MarkdownRender from 'markstream-vue'
import { NDropdown } from 'naive-ui'
import { computed, ErrorCodes, getCurrentInstance, h, handleError, onBeforeUnmount, provide, shallowRef, useTemplateRef, watch } from 'vue'
import { useContentWindowPopup } from '@/platform/desktop/useContentWindowPopup'
import { useContentWindowScope } from '@/platform/desktop/useContentWindowScope'
import { useDesktopUi } from '@/shared/ui/desktopUiContext'
import { desktopThemeSnapshot } from '@/theme/desktopThemeState'
import { markdownThemeVariables } from '@/theme/markdownTheme'
import { isWebLinkUrl } from './fileLinkMenu'
import { markdownImageContextKey } from './markdownImage'
import { markdownCustomId } from './markdownRenderers'
import { markdownHtmlContextKey } from './safeMarkdownHtml'
import 'katex/dist/katex.min.css'
import 'markstream-vue/index.css'

const props = withDefaults(defineProps<{
  content: string
  openWebLink?: (url: string, mode?: WebLinkOpenMode) => void
  fileLinkMenu?: FileLinkMenuProvider
  webLinkMenu?: FileLinkMenuProvider
  onLinkError?: (error: unknown) => void
  allowImages?: boolean
  remoteImages?: MarkdownRemoteImagePolicy
  resolveImage?: MarkdownImageResolver
  imageReference?: MarkdownImageReference
  codeOverflow?: 'wrap' | 'scroll'
  final?: boolean
  language: BuddyLocale
  writeClipboardText: (text: string) => Promise<void>
}>(), {
  allowImages: true,
  remoteImages: 'allow',
  final: true,
})

const emit = defineEmits<{
  openLink: [href: string]
}>()

const { isDark } = useDesktopUi()
provide(markdownImageContextKey, {
  resolve: computed(() => props.resolveImage),
  reference: computed(() => props.imageReference),
  remoteImages: computed(() => props.remoteImages),
  language: computed(() => props.language),
})
const disableImages: NonNullable<NodeRendererProps['customMarkdownIt']> = md => md.disable('image')
const themeVariables = computed(() => markdownThemeVariables(desktopThemeSnapshot.value.active.colors))
const codeBlockProps = computed<NonNullable<NodeRendererProps['codeBlockProps']>>(() => ({
  clipboardWriter: props.writeClipboardText,
}))
const mermaidProps = computed(() => ({
  fitPreviewHeight: true,
  clipboardWriter: props.writeClipboardText,
}))

const nestedRendererProps = computed<Partial<NodeRendererProps>>(() => ({
  batchRendering: false,
  codeBlockOptions: props.codeOverflow ? { overflow: props.codeOverflow } : undefined,
  codeBlockProps: codeBlockProps.value,
  customId: markdownCustomId,
  customMarkdownIt: props.allowImages ? undefined : disableImages,
  fade: false,
  final: props.final,
  htmlPolicy: 'safe',
  isDark: isDark.value,
  mermaidProps: mermaidProps.value,
  mode: 'chat',
  renderCodeBlocksAsPre: true,
  smoothStreaming: false,
  typewriter: false,
}))
provide(markdownHtmlContextKey, { allowImages: computed(() => props.allowImages), remoteImages: computed(() => props.remoteImages), nestedRendererProps })

const smoothStreamingOptions = {
  minCharsPerSecond: 30,
  maxCharsPerSecond: 1_000,
  targetLatencyMs: 300,
  catchUpLatencyMs: 160,
  catchUpThreshold: 120,
  maxCommitFps: 30,
  startDelayMs: 40,
  maxCharsPerCommit: 40,
} satisfies SmoothMarkdownStreamOptions

const reducedMotion = usePreferredReducedMotion()
const animateStreaming = computed(() => (
  !props.final && reducedMotion.value !== 'reduce'
))

interface FileLinkMenu {
  x: number
  y: number
  actions: readonly FileLinkMenuAction[]
}

const host = useTemplateRef('host')
const { ownerDocument } = useContentWindowScope()
const instance = getCurrentInstance()
const fileMenu = shallowRef<FileLinkMenu | null>(null)
const { overlayTarget, marker } = useContentWindowPopup(computed(() => !!fileMenu.value), closeFileMenu)
let menuGeneration = 0

function dropdownOptions(actions: readonly FileLinkMenuAction[]): DropdownOption[] {
  const options: DropdownOption[] = []
  for (const action of actions) {
    if (action.type === 'divider') {
      options.push({ key: action.key, type: 'divider' })
      continue
    }
    options.push({
      key: action.key,
      label: action.shortcut
        ? () => h('span', { class: 'flex w-full items-center justify-between gap-4' }, [
            h('span', action.label),
            h('kbd', { class: 'text-muted font-[inherit] text-[0.72rem]' }, action.shortcut),
          ])
        : action.label,
      disabled: action.disabled,
      children: action.children?.length ? dropdownOptions(action.children) : undefined,
    })
  }
  return options
}

const menuOptions = computed(() => dropdownOptions(fileMenu.value?.actions ?? []))

function closeFileMenu() {
  if (!fileMenu.value)
    return
  menuGeneration++
  fileMenu.value = null
}

function invalidateFileMenu() {
  menuGeneration++
  fileMenu.value = null
}

watch([() => props.content, () => props.fileLinkMenu, () => props.webLinkMenu], invalidateFileMenu, { flush: 'sync' })
onBeforeUnmount(invalidateFileMenu)

useEventListener(ownerDocument, 'pointerdown', () => {
  if (fileMenu.value && !fileMenu.value.actions.length)
    closeFileMenu()
})
useEventListener(ownerDocument, 'contextmenu', closeFileMenu, { capture: true })
useEventListener(ownerDocument, 'keydown', (event: KeyboardEvent) => {
  if (fileMenu.value && (event.key === 'Escape' || event.key === 'Tab'
    || event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
    if (event.key === 'Escape')
      event.preventDefault()
    closeFileMenu()
  }
}, { capture: true })

async function openLinkMenu(event: MouseEvent | KeyboardEvent) {
  if (event.defaultPrevented)
    return
  const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]')
  const href = anchor?.getAttribute('href')?.trim()
  if (!anchor || !host.value?.contains(anchor) || !href)
    return

  const provider = localFileLinkPath(href) !== null
    ? props.fileLinkMenu
    : isWebLinkUrl(href)
      ? props.webLinkMenu
      : undefined
  if (!provider)
    return

  event.preventDefault()
  event.stopPropagation()
  menuGeneration++
  const rect = anchor.getBoundingClientRect()
  const keyboard = 'key' in event
  const request: FileLinkMenu = {
    x: keyboard ? rect.left : event.clientX,
    y: keyboard ? rect.bottom : event.clientY,
    actions: [],
  }
  fileMenu.value = request
  try {
    const actions = await provider(href)
    if (fileMenu.value !== request)
      return
    if (!anchor.isConnected || !actions.length) {
      closeFileMenu()
      return
    }
    fileMenu.value = { ...request, actions }
  }
  catch {
    if (fileMenu.value === request)
      closeFileMenu()
  }
}

function resolveWebLinkClickMode(event: MouseEvent | KeyboardEvent): WebLinkOpenMode {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey)
    return 'in-app-new-tab'
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey)
    return 'system'
  return 'default'
}

function handleLinkKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing)
    return
  if (!event.altKey && !event.ctrlKey && !event.metaKey
    && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
    return openLinkMenu(event)
  }
  if (event.key === 'Enter' && ((event.ctrlKey || event.metaKey) || event.altKey) && !event.shiftKey) {
    const mode = resolveWebLinkClickMode(event)
    if (mode === 'default')
      return
    const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]')
    const href = anchor?.getAttribute('href')?.trim()
    if (!anchor || !host.value?.contains(anchor) || !href || !isWebLinkUrl(href) || !props.openWebLink)
      return
    event.preventDefault()
    event.stopPropagation()
    props.openWebLink(href, mode)
  }
}

function findMenuAction(actions: readonly FileLinkMenuAction[], key: string | number): FileLinkMenuAction | undefined {
  for (const action of actions) {
    if (action.disabled || action.type === 'divider')
      continue
    if (action.children?.length) {
      const child = findMenuAction(action.children, key)
      if (child)
        return child
    }
    else if (action.key === key) {
      return action
    }
  }
}

function selectFileAction(key: string | number) {
  const action = findMenuAction(fileMenu.value?.actions ?? [], key)
  if (!action?.run)
    return
  closeFileMenu()
  const generation = menuGeneration
  void Promise.resolve().then(() => action.run?.()).catch((error: unknown) => {
    if (generation !== menuGeneration)
      return
    if (props.onLinkError) {
      try {
        props.onLinkError(error)
      }
      catch (callbackError) {
        handleError(callbackError, instance, ErrorCodes.COMPONENT_EVENT_HANDLER, false)
      }
    }
    else {
      handleError(error, instance, ErrorCodes.COMPONENT_EVENT_HANDLER, false)
    }
  })
}

function handleLinkClick(event: MouseEvent) {
  if (event.defaultPrevented)
    return

  const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a')
  if (!anchor)
    return

  event.preventDefault()
  event.stopImmediatePropagation()

  const href = anchor.getAttribute('href')?.trim()
  if (!href)
    return

  if (isWebLinkUrl(href)) {
    if (props.openWebLink)
      props.openWebLink(href, resolveWebLinkClickMode(event))
    else
      window.open(href, '_blank', 'noopener,noreferrer')
    return
  }

  emit('openLink', href)
}

function handleLinkAuxClick(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 1)
    return
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return
  const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]')
  const href = anchor?.getAttribute('href')?.trim()
  if (!anchor || !host.value?.contains(anchor) || !href || !isWebLinkUrl(href) || !props.openWebLink)
    return
  event.preventDefault()
  event.stopImmediatePropagation()
  props.openWebLink(href, 'in-app-new-tab')
}
</script>

<template>
  <div
    ref="host"
    class="buddy-chat-markdown-host w-full min-w-0"
    @click="handleLinkClick"
    @auxclick="handleLinkAuxClick"
    @contextmenu="openLinkMenu"
    @keydown="handleLinkKeydown"
  >
    <MarkdownRender
      :style="themeVariables"
      class="buddy-chat-markdown"
      :batch-rendering="animateStreaming"
      :content="content"
      :custom-id="markdownCustomId"
      :custom-markdown-it="allowImages ? undefined : disableImages"
      :code-block-options="codeOverflow ? { overflow: codeOverflow } : undefined"
      :code-block-props="codeBlockProps"
      :fade="false"
      :final="final"
      html-policy="safe"
      :is-dark="isDark"
      :max-live-nodes="animateStreaming ? 0 : undefined"
      :mermaid-props="mermaidProps"
      mode="chat"
      :parse-coalesce-ms="32"
      :render-batch-budget-ms="4"
      :render-batch-delay="8"
      :render-batch-size="16"
      :render-code-blocks-as-pre="true"
      :smooth-streaming="animateStreaming ? 'auto' : false"
      :smooth-streaming-options="smoothStreamingOptions"
      :typewriter="animateStreaming ? 'simple' : false"
    />
    <NDropdown
      v-if="fileMenu && menuOptions.length"
      class="buddy-spaced-submenus"
      :show="true"
      :x="fileMenu.x"
      :y="fileMenu.y"
      :options="menuOptions"
      :to="overlayTarget"
      :menu-props="() => ({ ...marker, role: 'menu' })"
      :node-props="option => option.type === 'divider' ? {} : { 'role': 'menuitem', 'aria-disabled': option.disabled ? 'true' : 'false' }"
      trigger="manual"
      placement="bottom-start"
      @select="selectFileAction"
      @clickoutside="closeFileMenu"
      @update:show="show => { if (!show) closeFileMenu() }"
    />
  </div>
</template>

<style scoped lang="scss">
.buddy-chat-markdown-host {
  width: 100%;
  min-width: 0;
}

.buddy-chat-markdown {
  width: 100%;
  min-width: 0;
}

.buddy-chat-markdown-host :deep(.markstream-vue) {
  --ms-font-sans: var(--buddy-font-body);
  --ms-font-mono: var(--buddy-font-mono);
  --ms-text-body: var(--buddy-chat-final-font-size);
  --ms-leading-body: var(--buddy-chat-final-line-height);
  --ms-text-h1: calc(var(--buddy-chat-final-font-size) * 22 / 14);
  --ms-text-h2: calc(var(--buddy-chat-final-font-size) * 19 / 14);
  --ms-text-h3: calc(var(--buddy-chat-final-font-size) * 16 / 14);
  --ms-text-h4: var(--buddy-chat-final-heading-font-size);
  --ms-text-h5: var(--buddy-chat-final-heading-font-size);
  --ms-text-h6: var(--buddy-chat-final-heading-font-size);
  --ms-leading-h1: 1.3;
  --ms-leading-h2: 1.3;
  --ms-leading-h3: 1.35;
  --ms-weight-h1: 600;
  --ms-flow-paragraph-y: 0.375rem;
  --ms-flow-list-y: 0.375rem;
  --ms-flow-list-item-y: 0.1875rem;
  --ms-flow-list-indent: 1.625em;
  --ms-flow-list-indent-mobile: 1.375em;
  --ms-flow-table-y: 0.625rem;
  --ms-flow-table-cell: 0.375rem 0.5rem;
  --ms-flow-blockquote-y: 0.5rem;
  --ms-flow-blockquote-indent: 0.75rem;
  --ms-flow-admonition-y: 0.625rem;
  --ms-flow-footnote-y: 0.375rem;
  --ms-flow-hr-y: 1rem;
  --ms-flow-diagram-y: 0.625rem;
  --ms-flow-codeblock-y: 0.5rem;
  --ms-flow-definition-term-mt: 0.5rem;
  --ms-flow-definition-desc-ml: 1rem;
  --ms-flow-definition-desc-mb: 0.375rem;
  --ms-flow-heading-1-mt: 1.125rem;
  --ms-flow-heading-1-mb: 0.5rem;
  --ms-flow-heading-2-mt: 1rem;
  --ms-flow-heading-2-mb: 0.375rem;
  --ms-flow-heading-3-mt: 0.875rem;
  --ms-flow-heading-3-mb: 0.375rem;
  --ms-flow-heading-4-mt: 0.75rem;
  --ms-flow-heading-4-mb: 0.25rem;
  --ms-flow-heading-5-mt: 0.75rem;
  --ms-flow-heading-5-mb: 0.25rem;
  --ms-flow-heading-6-mt: 0.75rem;
  --ms-flow-heading-6-mb: 0.25rem;
  --ms-inset-panel-body: 0.875rem;
}

.buddy-chat-markdown-host :deep(.code-block-header),
.buddy-chat-markdown-host :deep(.line-numbers),
.buddy-chat-markdown-host :deep(.line-number) {
  user-select: none;
}

.buddy-chat-markdown-host :deep(.code-block-container),
.buddy-chat-markdown-host :deep(pre.code-pre-fallback) {
  --markstream-code-fallback-bg: var(--code-bg) !important;
  --markstream-code-fallback-fg: var(--code-fg) !important;
  background-color: var(--code-bg) !important;
  color: var(--code-fg) !important;
}

.buddy-chat-markdown-host :deep(ol.list-node) {
  padding-inline-start: max(2.25em, 5ch);
}

.buddy-chat-markdown-host :deep(.blockquote) {
  margin-inline: 0;
}

/* 浏览器默认的 <hr> 是上下各 1px 的 inset 边框（约 2px 粗），这里改成单条 1px 细线 */
.buddy-chat-markdown-host :deep(.hr-node) {
  height: 0;
  border: 0;
  border-top: 1px solid color-mix(in srgb, var(--hr-border) 45%, transparent);
}

.buddy-chat-markdown-host :deep(.table-node tbody tr:nth-child(even)) {
  background-color: var(--buddy-table-stripe);
}

.buddy-chat-markdown-host :deep(.table-node tbody tr:hover) {
  background-color: var(--buddy-table-hover);
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block) {
  margin-block: var(--ms-flow-paragraph-y);
  min-width: 0;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block > :first-child) {
  margin-top: 0;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block > :last-child) {
  margin-bottom: 0;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block [align='center']),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-block[align='center']) {
  text-align: center;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block [align='right']),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-block[align='right']) {
  text-align: right;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block [align='left']),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-block[align='left']) {
  text-align: left;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block img),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-inline img) {
  display: inline-block;
  max-width: 100%;
  height: auto;
  vertical-align: middle;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-img-fallback),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-img-blocked) {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: 4px;
  background-color: var(--code-bg);
  color: var(--buddy-text-muted);
  font-size: 0.85em;
  line-height: 1.4;
  vertical-align: middle;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block table) {
  width: 100%;
  border-collapse: collapse;
  margin-block: var(--ms-flow-table-y);
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block th),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-block td) {
  padding: var(--ms-flow-table-cell);
  border: 1px solid var(--buddy-border-subtle);
  vertical-align: top;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block [valign='middle']) {
  vertical-align: middle;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block [valign='bottom']) {
  vertical-align: bottom;
}

.buddy-chat-markdown-host :deep(details.buddy-markdown-html-block),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-block details) {
  margin-block: var(--ms-flow-paragraph-y);
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: 6px;
}

.buddy-chat-markdown-host :deep(details.buddy-markdown-html-block > summary),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-block details > summary) {
  cursor: pointer;
  font-weight: 500;
}

.buddy-chat-markdown-host :deep(details.buddy-markdown-html-block[open] > summary),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-block details[open] > summary) {
  margin-bottom: 0.5rem;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block kbd),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-inline kbd) {
  display: inline-block;
  padding: 0.1em 0.4em;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: 4px;
  background-color: var(--code-bg);
  font-family: var(--ms-font-mono);
  font-size: 0.85em;
  line-height: 1.25;
}

.buddy-chat-markdown-host :deep(.buddy-markdown-html-block mark),
.buddy-chat-markdown-host :deep(.buddy-markdown-html-inline mark) {
  padding: 0 0.2em;
  border-radius: 2px;
  background-color: color-mix(in srgb, var(--buddy-accent-solid) 22%, transparent);
  color: inherit;
}

:global(.buddy-chat-markdown > .node-slot:first-of-type .node-content > :first-child) {
  margin-top: 0;
}

:global(.buddy-chat-markdown > .node-slot:last-of-type .node-content > :last-child) {
  margin-bottom: 0;
}

:global(.buddy-chat-markdown.typewriter-simple-cursor .typewriter-simple-cursor-target::after) {
  display: none;
}
</style>
