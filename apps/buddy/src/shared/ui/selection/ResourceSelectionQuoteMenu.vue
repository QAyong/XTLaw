<script setup lang="ts">
import type { BuddyResourceQuote } from '@buddy-shared/conversation/buddyUserContent'
import type { DropdownOption } from 'naive-ui'
import type { MonacoResourceQuoteMenu } from './useMonacoResourceQuote'
import type { SelectionReferenceRequest } from './workbenchSelectionReferences'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { buddyResourceQuoteSchema } from '@buddy-shared/conversation/buddyUserContent'
import { Copy20Regular, TextQuote20Regular } from '@vicons/fluent'
import { useEventListener } from '@vueuse/core'
import { useMessage } from 'naive-ui'
import { computed, h, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import SelectionQuoteDropdown from './SelectionQuoteDropdown.vue'
import { showSelectionReferenceResult, useSelectionReferences } from './workbenchSelectionReferences'

// `writeClipboardText` adds Copy for selected text (the markdown preview replaces the native menu, which would have offered it); without it only quote actions show.
const props = defineProps<{ viewId: string, ownerKey: string, language: BuddyLocale, visible: boolean, writeClipboardText?: (text: string) => Promise<void> }>()
const copyKey = 'copy-selection'
const references = useSelectionReferences()
const { t } = useBuddyI18n(() => props.language)
const message = useMessage()
let mounted = true
const pending = shallowRef<SelectionReferenceRequest | null>(null)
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
}
onBeforeUnmount(() => {
  mounted = false
  close()
})
watch([() => props.ownerKey, () => props.visible], close, { flush: 'sync' })
useEventListener(window, 'resize', close)
useEventListener(window, 'blur', close)
useEventListener(document, 'keydown', (event) => {
  if (event.key === 'Escape' || event.key === 'Tab')
    close()
})
function prepare(quote: BuddyResourceQuote, x: number, y: number): (() => void) | null {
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
      message.warning(t(buddyResourceQuoteSchema.safeParse(quote).success ? 'desktop.chat.quoteTargetChanged' : 'desktop.chat.quoteLimit'))
      return
    }
    position.value = { x, y }
    copyText.value = props.writeClipboardText ? quote.text : null
    pending.value = request
  }
}
function open(quote: BuddyResourceQuote, x: number, y: number): boolean {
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
  if (typeof targetId !== 'string' || !request || !references || !props.visible)
    return
  const result = references.add(request, targetId)
  showSelectionReferenceResult(message, t, result, request.targets.find(target => target.id === targetId)?.label ?? '')
}
function openRequest(request: SelectionReferenceRequest, x: number, y: number) {
  close()
  if (!mounted || !props.visible || !references?.isSourceCurrent(request)) {
    message.warning(t('desktop.chat.quoteTargetChanged'))
    return
  }
  position.value = { x, y }
  pending.value = request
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

<template>
  <SelectionQuoteDropdown
    :show="pending !== null" :position="position" :options="menu.options" :compact="menu.compact"
    :label="t(menu.compact ? 'desktop.chat.quoteSelection' : 'desktop.chat.quoteChooseTarget')"
    @select="select" @clickoutside="event => event.button !== 2 && close()"
  />
</template>
