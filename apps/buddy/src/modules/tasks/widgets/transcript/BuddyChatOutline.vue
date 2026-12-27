<script setup lang="ts">
import type { DesktopChatOutlinePosition } from '@buddy-electron/shared/desktopApi'
import type { VirtualListInst } from 'naive-ui'

import type { ChatOutlineItem } from '../../model/transcript/chatOutline'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { Bot20Regular, Person20Regular, Wand20Regular } from '@vicons/fluent'
import { NVirtualList } from 'naive-ui'
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'

import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'

const props = defineProps<{
  activeMessageId: string | null
  isLoading: boolean
  failed?: boolean
  items: ReadonlyArray<ChatOutlineItem>
  language: BuddyLocale
  position: DesktopChatOutlinePosition
}>()

const emit = defineEmits<{
  prepare: []
  select: [messageId: string]
  scrollTranscript: [deltaY: number]
}>()

const MAX_RAIL_ITEM_COUNT = 48
const OUTLINE_ROW_HEIGHT = 32
// Keep the custom scrollbar visible and flush against the panel's inner right border like the chat scrollport.
const outlineScrollbarProps = {
  trigger: 'none',
  verticalRailStyle: {
    '--n-scrollbar-width': '6px',
    'width': '6px',
    'top': '4px',
    'bottom': '4px',
    'right': '0',
  },
} as const

const { t } = useBuddyI18n(() => props.language)
const root = useTemplateRef<HTMLElement>('root')
const list = useTemplateRef<VirtualListInst>('list')
const isExpanded = shallowRef(false)
const scrollTop = shallowRef(0)
const virtualItems = computed(() => [...props.items])
const activeIndex = computed(() => props.items.findIndex(item => item.messageId === props.activeMessageId
  || item.answers.some(answer => answer.id === props.activeMessageId)))
const activeId = computed(() => props.items[activeIndex.value]?.messageId)
const railItems = computed(() => {
  if (props.items.length <= MAX_RAIL_ITEM_COUNT)
    return props.items

  const indexes = Array.from({ length: MAX_RAIL_ITEM_COUNT }, (_, index) => (
    Math.round(index * (props.items.length - 1) / (MAX_RAIL_ITEM_COUNT - 1))
  ))
  if (activeIndex.value >= 0 && !indexes.includes(activeIndex.value)) {
    let nearestIndex = 0
    for (let index = 1; index < indexes.length; index += 1) {
      if (Math.abs(indexes[index] - activeIndex.value) < Math.abs(indexes[nearestIndex] - activeIndex.value))
        nearestIndex = index
    }
    indexes[nearestIndex] = activeIndex.value
  }

  return [...new Set(indexes)]
    .sort((left, right) => left - right)
    .map(index => props.items[index])
})

watch(list, async (value) => {
  if (!value)
    return
  await nextTick()
  value.scrollTo({ top: scrollTop.value })
}, { flush: 'post' })

function handleListScroll(event: Event) {
  const element = event.target as HTMLElement | null
  if (element)
    scrollTop.value = element.scrollTop
}

async function handleListKeydown(event: KeyboardEvent, index: number) {
  const scrollport = root.value?.querySelector<HTMLElement>('.v-vl')
  const pageSize = Math.max(1, Math.floor((scrollport?.clientHeight ?? OUTLINE_ROW_HEIGHT) / OUTLINE_ROW_HEIGHT))
  const targets: Record<string, number> = {
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    End: props.items.length - 1,
    Home: 0,
    PageDown: index + pageSize,
    PageUp: index - pageSize,
  }
  const target = targets[event.key]
  if (target === undefined || event.altKey || event.ctrlKey || event.metaKey)
    return
  event.preventDefault()
  const nextIndex = Math.max(0, Math.min(props.items.length - 1, target))
  root.value?.focus({ preventScroll: true })
  list.value?.scrollTo({ index: nextIndex })
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await nextTick()
  if (isExpanded.value)
    root.value?.querySelector<HTMLButtonElement>(`[data-outline-index="${nextIndex}"]`)?.focus({ preventScroll: true })
}

function expand() {
  isExpanded.value = true
  emit('prepare')
}

function collapse() {
  isExpanded.value = false
}

function handleFocusOut(event: FocusEvent) {
  if (!root.value?.contains(event.relatedTarget as Node | null))
    isExpanded.value = false
}

function roleLabel(item: ChatOutlineItem): string {
  return t(item.kind === 'input' ? 'desktop.chat.outlineInput' : 'desktop.chat.outlineOutput')
}

function itemText(item: ChatOutlineItem): string {
  return item.attachmentOnly ? t('desktop.chat.outlineAttachment') : item.text
}

function itemAriaLabel(item: ChatOutlineItem): string {
  return t('desktop.chat.outlineNavigate', {
    role: roleLabel(item),
    text: itemText(item),
  })
}

function roleIcon(item: ChatOutlineItem) {
  return item.kind === 'input' ? Person20Regular : Bot20Regular
}

function handleRailWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX)
    ? event.deltaY
    : event.deltaX
  const multiplier = event.deltaMode === WheelEvent.DOM_DELTA_LINE
    ? 16
    : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
      ? root.value?.ownerDocument.defaultView?.innerHeight ?? 1
      : 1
  emit('scrollTranscript', delta * multiplier)
}

function select(messageId: string) {
  collapse()
  emit('select', messageId)
}
</script>

<template>
  <button v-if="failed" type="button" class="absolute z-4 top-4 right-4 rounded-micro bg-raised px-2 py-1 text-caption text-muted ui-focus-ring" @click="emit('prepare')">
    {{ t('desktop.tasks.retryHistory') }}
  </button>
  <aside
    v-if="items.length"
    ref="root"
    class="buddy-chat-outline"
    :class="{ 'is-left': position.endsWith('left'), 'is-center': position.startsWith('center'), 'is-bottom': position.startsWith('bottom') }"
    tabindex="-1"
    :aria-label="t('desktop.chat.outline')"
    @focusin="expand"
    @focusout="handleFocusOut"
    @mouseleave="collapse"
  >
    <section
      v-if="isExpanded"
      class="buddy-chat-outline__panel"
      :style="{ '--buddy-outline-content-height': `${items.length * OUTLINE_ROW_HEIGHT}px` }"
    >
      <div v-if="isLoading" class="buddy-chat-outline__loading" role="status">
        {{ t('desktop.chat.outlineLoading') }}
      </div>
      <NVirtualList
        ref="list"
        class="buddy-chat-outline__list"
        :items="virtualItems"
        :item-size="OUTLINE_ROW_HEIGHT"
        :default-scroll-index="Math.floor(scrollTop / OUTLINE_ROW_HEIGHT)"
        key-field="messageId"
        visible-items-tag="ol"
        :visible-items-props="{ class: 'buddy-chat-outline__visible-items' }"
        :scrollbar-props="outlineScrollbarProps"
        @scroll="handleListScroll"
      >
        <template #default="{ item, index }">
          <li
            :key="item.messageId"
            class="buddy-chat-outline__item"
            :class="[`is-${item.kind}`, { 'is-active': item.messageId === activeId }]"
            :aria-posinset="index + 1"
            :aria-setsize="items.length"
          >
            <button
              type="button"
              class="buddy-chat-outline__item-button"
              :data-outline-index="index"
              :aria-label="itemAriaLabel(item)"
              :aria-current="item.messageId === activeId ? 'location' : undefined"
              @click="select(item.messageId)"
              @keydown="handleListKeydown($event, index)"
            >
              <DesktopIcon
                class="buddy-chat-outline__role-icon"
                :component="roleIcon(item)"
                :title="roleLabel(item)"
                aria-hidden="true"
              />
              <span class="buddy-chat-outline__text">{{ itemText(item) }}</span>
            </button>
            <button
              v-for="answer in item.answers"
              :key="answer.id"
              type="button"
              class="flex h-full flex-none items-center rounded-micro border-0 bg-transparent px-1 text-muted hover:text-accent-text ui-focus-ring cursor-pointer"
              :aria-label="t('desktop.chat.outlineNavigate', { role: answer.sender.kind === 'assistant' && answer.sender.name || t('desktop.chat.outlineOutput'), text: answer.text || t('desktop.chat.outlineAttachment') })"
              :title="answer.text || t('desktop.chat.outlineAttachment')"
              @click="select(answer.id)"
            >
              <DesktopIcon :component="Wand20Regular" :size="14" />
            </button>
          </li>
        </template>
      </NVirtualList>
    </section>

    <ol class="buddy-chat-outline__rail" @wheel.prevent="handleRailWheel">
      <li
        v-for="item in railItems"
        :key="item.messageId"
        class="buddy-chat-outline__indicator"
        :class="{ 'is-active': item.messageId === activeId }"
      >
        <button
          type="button"
          class="buddy-chat-outline__indicator-button"
          :aria-label="itemAriaLabel(item)"
          :aria-current="item.messageId === activeId ? 'location' : undefined"
          @click="select(item.messageId)"
          @mouseenter="expand"
        >
          <span class="buddy-chat-outline__indicator-line" />
        </button>
      </li>
    </ol>
  </aside>
</template>

<style scoped lang="scss">
.buddy-chat-outline {
  position: absolute;
  z-index: 4;
  top: 1rem;
  right: 0.875rem;
  width: 14px;
  height: calc(100% - 2rem);
  pointer-events: none;

  &.is-left {
    right: auto;
    left: 0.875rem;

    .buddy-chat-outline__panel {
      right: auto;
      left: calc(100% + 0.5rem);

      &::after {
        right: auto;
        left: -0.5rem;
      }
    }

    .buddy-chat-outline__indicator-button {
      justify-content: flex-start;
    }
  }

  &.is-center {
    .buddy-chat-outline__rail {
      justify-content: center;
    }

    .buddy-chat-outline__panel {
      top: 50%;
      transform: translateY(-50%);
    }
  }

  &.is-bottom {
    .buddy-chat-outline__rail {
      justify-content: flex-end;
    }

    .buddy-chat-outline__panel {
      top: auto;
      bottom: 0;
    }
  }
}

.buddy-chat-outline__panel {
  position: absolute;
  top: 0;
  right: calc(100% + 0.5rem);
  box-sizing: border-box;
  display: flex;
  width: 15rem;
  height: calc(var(--buddy-outline-content-height) + 1.25rem + 2px);
  max-height: 100%;
  flex-direction: column;
  gap: 0.25rem;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: var(--buddy-radius-micro);
  background: var(--buddy-surface-raised);
  box-shadow: var(--buddy-shadow-overlay);
  // Horizontal row spacing lives on the items so the scrollbar reaches the inner right edge.
  padding: 0.625rem 0;
  pointer-events: auto;

  &::after {
    position: absolute;
    top: 0;
    right: -0.5rem;
    width: 0.5rem;
    height: 100%;
    content: '';
  }
}

.buddy-chat-outline__loading {
  color: var(--buddy-text-secondary);
  font-size: 0.68rem;
  line-height: 1.5;
  padding: 0.125rem 0.625rem;
}

.buddy-chat-outline__list {
  min-height: 0;
  flex: 1;

  :deep(.v-vl) {
    overscroll-behavior: contain;
  }

  :deep(.n-scrollbar-rail .n-scrollbar-rail__scrollbar) {
    border-radius: 999px;
    background-color: var(--buddy-border-strong);

    &:hover {
      background-color: var(--buddy-text-disabled);
    }
  }
}

:deep(.buddy-chat-outline__visible-items) {
  margin: 0;
  padding: 0;
  list-style: none;
}

.buddy-chat-outline__item {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  height: 32px;
  min-width: 0;
  margin-inline: 0.625rem 0.75rem;
  border-radius: var(--buddy-radius-micro);
  color: var(--buddy-text-primary);
  padding-block: 2px;

  &.is-active .buddy-chat-outline__item-button {
    background: var(--buddy-accent-surface);
    color: var(--buddy-accent-on-surface);
  }

  &:not(.is-active) .buddy-chat-outline__item-button:hover {
    background: var(--buddy-state-hover);
  }
}

.buddy-chat-outline__item-button {
  box-sizing: border-box;
  display: grid;
  flex: 1;
  width: auto;
  height: 100%;
  min-width: 0;
  grid-template-columns: 1rem minmax(0, 1fr);
  align-items: center;
  gap: 0.375rem;
  border: 0;
  border-radius: inherit;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 0 0.5rem;
  text-align: left;

  &:focus-visible {
    outline: 2px solid var(--buddy-focus-ring);
    outline-offset: -2px;
  }
}

.buddy-chat-outline__role-icon {
  font-size: 1rem;

  .buddy-chat-outline__item.is-input & {
    color: var(--buddy-text-primary);
  }

  .buddy-chat-outline__item.is-output & {
    color: var(--buddy-accent-text);
  }
}

.buddy-chat-outline__text {
  overflow: hidden;
  font-size: 0.75rem;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.buddy-chat-outline__rail {
  box-sizing: border-box;
  display: flex;
  width: 100%;
  height: 100%;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  margin: 0;
  overflow: hidden;
  padding: 0.125rem 0;
  list-style: none;
}

.buddy-chat-outline__indicator {
  display: flex;
  width: 100%;
  max-height: 6px;
  flex: 1 1 6px;
  justify-content: flex-end;
}

.buddy-chat-outline__indicator-button {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: flex-end;
  border: 0;
  background: transparent;
  cursor: pointer;
  padding: 0;
  pointer-events: auto;

  &:focus-visible {
    outline: 0;
  }
}

.buddy-chat-outline__indicator-line {
  display: block;
  width: 10px;
  height: min(2px, 100%);
  border-radius: 1px;
  background: var(--buddy-border-strong);
}

.buddy-chat-outline__indicator.is-active .buddy-chat-outline__indicator-line,
.buddy-chat-outline__indicator-button:focus-visible .buddy-chat-outline__indicator-line {
  width: 14px;
  background: var(--buddy-accent-solid);
}
</style>
