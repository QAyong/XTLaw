<script setup lang="ts">
import type { BuddyResourceQuote, BuddySelectionQuote } from '@buddy-shared/conversation/buddyUserContent'
import type { DropdownOption } from 'naive-ui'
import type { MonacoResourceQuoteMenu } from './useMonacoResourceQuote'
import type { SelectionReferenceRequest, SelectionReferenceResult } from './workbenchSelectionReferences'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { buddyMessageQuoteSchema, buddyResourceQuoteSchema, isBuddyMessageQuote } from '@buddy-shared/conversation/buddyUserContent'
import { Copy20Regular, TextQuote20Regular } from '@vicons/fluent'
import { useEventListener } from '@vueuse/core'
import { useMessage } from 'naive-ui'
import { computed, h, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { contentOverlayTarget } from '@/platform/desktop/contentOverlay'
import { useContentWindowPopup } from '@/platform/desktop/useContentWindowPopup'
import { useContentWindowScope } from '@/platform/desktop/useContentWindowScope'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import SelectionQuoteDropdown from './SelectionQuoteDropdown.vue'
import { getDirectSelectionReferenceTarget, showSelectionReferenceResult, useSelectionReferences } from './workbenchSelectionReferences'

// `writeClipboardText` adds Copy for selected text (the markdown preview replaces the native menu, which would have offered it); without it only quote actions show.
const props = defineProps<{
  viewId: string
  ownerKey: string
  language: BuddyLocale
  visible: boolean
  writeClipboardText?: (text: string) => Promise<void>
  deliver?: (request: SelectionReferenceRequest, targetId: string) => SelectionReferenceResult | undefined
  notifyAdded?: (targetId: string) => boolean
}>()
const emit = defineEmits<{ accepted: [targetId: string] }>()
const copyKey = 'copy-selection'
const references = useSelectionReferences()
const { t } = useBuddyI18n(() => props.language)
const message = useMessage()
const { ownerDocument, ownerWindow } = useContentWindowScope()
let mounted = true
const pending = shallowRef<SelectionReferenceRequest | null>(null)
const { overlayTarget, marker } = useContentWindowPopup(computed(() => pending.value !== null), close, undefined, true)
const copyText = shallowRef<string | null>(null)
const position = shallowRef({ x: 0, y: 0 })
const quoteIcon = () => h(DesktopIcon, { component: TextQuote20Regular })
const menu = computed<{ options: DropdownOption[], compact: boolean }>((previous) => {
  const request = pending.value
  // The dropdown still renders its options and width during the leave transition.
  if (!request)
    return previous ?? { options: [], compact: false }

  const target = request.targets.find(target => target.id === request.defaultId)
  const singleTarget = request.targets.length === 1 && !request.isSplit
  const canCopy = copyText.value !== null
  const compact = canCopy && singleTarget && !!target
  const options: DropdownOption[] = []
  if (canCopy)
    options.push({ key: copyKey, label: t('desktop.chat.copySelection'), icon: () => h(DesktopIcon, { component: Copy20Regular }) })
  if (!request.targets.length)
    options.push({ key: 'unavailable', label: t('desktop.chat.quoteNoTarget'), icon: quoteIcon, disabled: true })
  if (target) {
    const label = singleTarget ? t(compact ? 'desktop.chat.quoteSelection' : 'desktop.chat.quoteToCurrent') : t('desktop.chat.quoteToTarget', { title: target.label })
    options.push({ key: target.id, label, icon: quoteIcon })
  }
  const children = request.targets.filter(item => item.id !== target?.id).map(item => ({ key: item.id, label: item.label }))
  if (children.length)
    options.push({ key: 'targets', label: t(target ? 'desktop.chat.quoteOtherTarget' : 'desktop.chat.quoteChooseTarget'), icon: quoteIcon, children })
  return { options, compact }
})
function close() {
  pending.value = null
  copyText.value = null
  if (closeActiveMenu === close)
    closeActiveMenu = undefined
}
function showRequest(request: SelectionReferenceRequest, x: number, y: number, text: string | null) {
  closeActiveMenu?.()
  position.value = { x, y }
  copyText.value = text
  pending.value = request
  closeActiveMenu = close
}
onBeforeUnmount(() => {
  mounted = false
  close()
})
watch([() => props.ownerKey, () => props.visible, ownerDocument], close, { flush: 'sync' })
useEventListener(ownerWindow, 'resize', close)
useEventListener(ownerWindow, 'blur', () => {
  // The native overlay takes focus on mouse down and handles its own dismissal.
  if (!pending.value || !contentOverlayTarget(ownerDocument.value))
    close()
})
useEventListener(ownerDocument, 'keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape' || event.key === 'Tab')
    close()
})
function prepare(quote: BuddySelectionQuote, x: number, y: number, toolbar = false): (() => void) | null {
  if (!mounted || !props.visible || !references)
    return null
  const request = references.capture(props.viewId, quote)
  const ownerKey = props.ownerKey
  return () => {
    close()
    if (!mounted || !props.visible || ownerKey !== props.ownerKey) {
      message.warning(t('desktop.chat.quoteTargetChanged'))
      return
    }
    if (!request) {
      const schema = isBuddyMessageQuote(quote) ? buddyMessageQuoteSchema : buddyResourceQuoteSchema
      message.warning(t(schema.safeParse(quote).success ? 'desktop.chat.quoteTargetChanged' : 'desktop.chat.quoteLimit'))
      return
    }
    const direct = toolbar && getDirectSelectionReferenceTarget(request)
    if (direct) {
      deliver(request, direct.id)
      return
    }
    showRequest(request, x, y, !toolbar && props.writeClipboardText ? quote.text : null)
  }
}
function open(quote: BuddySelectionQuote, x: number, y: number): boolean {
  const show = prepare(quote, x, y)
  show?.()
  return Boolean(show)
}
async function copySelection(text: string) {
  try {
    await props.writeClipboardText?.(text)
    message.success(t('desktop.chat.copied'))
  }
  catch {
    message.error(t('desktop.chat.copyFailed'))
  }
}
function select(targetId: string | number) {
  const request = pending.value
  const text = copyText.value
  close()
  if (targetId === copyKey) {
    if (text !== null)
      void copySelection(text)
    return
  }
  if (typeof targetId === 'string' && request)
    deliver(request, targetId)
}
function deliver(request: SelectionReferenceRequest, targetId: string) {
  if (!references || !props.visible)
    return
  const result = props.deliver?.(request, targetId) ?? references.add(request, targetId)
  if (result !== 'added' || (props.notifyAdded?.(targetId) ?? true))
    showSelectionReferenceResult(message, t, result, request.targets.find(target => target.id === targetId)?.label ?? '')
  if (result === 'added' || result === 'duplicate')
    emit('accepted', targetId)
}
function openRequest(request: SelectionReferenceRequest, x: number, y: number) {
  close()
  if (!mounted || !props.visible || !references?.isSourceCurrent(request)) {
    message.warning(t('desktop.chat.quoteTargetChanged'))
    return
  }
  showRequest(request, x, y, null)
}
function captureMonaco(quote: BuddyResourceQuote): MonacoResourceQuoteMenu | null {
  if (!mounted || !props.visible || !references)
    return null
  const request = references.capture(props.viewId, quote)
  if (!request)
    return { label: t(buddyResourceQuoteSchema.safeParse(quote).success ? 'desktop.chat.quoteTargetChanged' : 'desktop.chat.quoteLimit'), actions: [] }
  const ownerKey = props.ownerKey
  const preferred = request.targets.find(target => target.id === request.defaultId)
  const targets = [...(preferred ? [preferred] : []), ...request.targets.filter(target => target !== preferred)]
  return {
    label: t(targets.length ? 'desktop.chat.quoteToCurrent' : 'desktop.chat.quoteNoTarget'),
    actions: targets.map(target => ({
      label: target.label,
      run: () => {
        if (!mounted || !props.visible || ownerKey !== props.ownerKey) {
          message.warning(t('desktop.chat.quoteTargetChanged'))
          return
        }
        showSelectionReferenceResult(message, t, references.add(request, target.id), target.label)
      },
    })),
  }
}
defineExpose({ open, prepare, close, openRequest, captureMonaco })
</script>

<script lang="ts">
let closeActiveMenu: (() => void) | undefined
</script>

<template>
  <SelectionQuoteDropdown
    :to="overlayTarget" :marker="marker"
    :show="pending !== null" :position="position" :options="menu.options" :compact="menu.compact"
    :label="t(menu.compact ? 'desktop.chat.quoteSelection' : 'desktop.chat.quoteChooseTarget')"
    @select="select" @clickoutside="event => event.button !== 2 && close()"
  />
</template>
