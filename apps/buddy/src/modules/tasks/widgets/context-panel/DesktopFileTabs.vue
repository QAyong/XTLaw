<script setup lang="ts">
import type { DropdownOption } from 'naive-ui'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { Dismiss16Regular } from '@vicons/fluent'
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { ContentWindowDropdown, ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import { scrollWheelHorizontally } from '@/shared/lib/scrollWheelHorizontally'
import { FileIcon } from '@/shared/ui/file-icon'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'

const props = defineProps<{
  documents: readonly string[]
  active: string
  dirty?: ReadonlySet<string>
  previewPath?: string
  language: BuddyLocale
}>()
const emit = defineEmits<{
  select: [path: string]
  close: [paths: string[]]
  openInTab: [path: string]
  copy: [path: string]
  keep: [path: string]
}>()
const { t } = useBuddyI18n(() => props.language)
const list = useTemplateRef<HTMLElement>('list')
const scrolling = shallowRef(false)
// Keep menu visibility separate from coordinates: dismissing the menu never resets its last position.
const menuOpen = shallowRef(false)
const menuPosition = shallowRef({ x: 0, y: 0 })
const menuPath = shallowRef<string>()
const tabs = computed(() => {
  const items = props.documents.map(path => ({ path, label: path.split('/').filter(Boolean).at(-1) || path }))
  const counts = new Map<string, number>()
  for (const item of items)
    counts.set(item.label, (counts.get(item.label) ?? 0) + 1)
  return items.map(item => ({
    ...item,
    parent: (counts.get(item.label) ?? 0) > 1 ? item.path.split('/').slice(0, -1).join('/') : '',
  }))
})
const options = computed<DropdownOption[]>(() => [
  { key: 'keep', label: t('desktop.files.keepOpen'), show: isPreview(menuPath.value) },
  { key: 'close', label: t('desktop.context.closeCurrent') },
  { key: 'others', label: t('desktop.context.closeOthers'), show: props.documents.length > 1 },
  { key: 'all', label: t('desktop.files.closeAll'), show: props.documents.length > 1 },
  { key: 'copy-divider', type: 'divider' },
  { key: 'copy', label: t('desktop.artifacts.copyPath') },
  { key: 'openInTab', label: t('desktop.files.openInTab') },
])
function closeMenu() {
  menuOpen.value = false
}
function updateMenuShow(show: boolean) {
  if (!show)
    closeMenu()
}
function openMenu(path: string, event: MouseEvent) {
  menuPath.value = path
  menuPosition.value = { x: event.clientX, y: event.clientY }
  menuOpen.value = true
}
function menuAction(key: string) {
  const path = menuPath.value
  closeMenu()
  if (!path || !props.documents.includes(path))
    return
  if (key === 'close')
    emit('close', [path])
  else if (key === 'others')
    emit('close', props.documents.filter(entry => entry !== path))
  else if (key === 'all')
    emit('close', [...props.documents])
  else if (key === 'copy')
    emit('copy', path)
  else if (key === 'openInTab')
    emit('openInTab', path)
  else if (key === 'keep' && isPreview(path))
    emit('keep', path)
}
function isPreview(path?: string) {
  return Boolean(path) && path === props.previewPath
}
function keepPreview(path: string) {
  if (isPreview(path))
    emit('keep', path)
}
function close(path: string) {
  emit('close', [path])
}
function scroll() {
  list.value?.querySelector('[aria-selected="true"]')?.closest('[data-file-tab]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}
useResizeObserver(list, scroll)
watch([() => props.active, () => props.documents, list], scroll, { flush: 'post' })
function cycle(delta: number) {
  const count = props.documents.length
  if (!count)
    return
  const index = props.documents.indexOf(props.active)
  const next = index < 0 ? (delta > 0 ? 0 : count - 1) : (index + delta + count) % count
  emit('select', props.documents[next]!)
  if (list.value?.matches(':focus-within'))
    void nextTick(() => list.value?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true }))
}
defineExpose({ cycle })
</script>

<template>
  <div class="file-tabs" data-file-secondary-tabs>
    <div
      ref="list"
      role="tablist"
      :aria-label="t('desktop.context.files')"
      class="file-tabs__list"
      :class="{ 'is-scrolling': scrolling }"
      @scroll="scrolling = true"
      @scrollend="scrolling = false"
      @wheel="scrollWheelHorizontally"
      @keydown.left.prevent="cycle(-1)"
      @keydown.right.prevent="cycle(1)"
    >
      <div
        v-for="({ path, label, parent }, index) in tabs"
        :key="path"
        class="file-tab"
        :class="{ 'is-active': path === active, 'is-preview': isPreview(path) }"
        :data-file-tab="path"
        @click="emit('select', path)"
        @dblclick="keepPreview(path)"
        @mousedown.middle.prevent
        @mousedown.right.prevent
        @auxclick.middle.prevent="close(path)"
        @contextmenu.prevent="openMenu(path, $event)"
      >
        <ContentWindowTooltip trigger="hover" :delay="500" :keep-alive-on-hover="false" :style="{ pointerEvents: 'none' }">
          <template #trigger>
            <button
              type="button"
              role="tab"
              :aria-label="parent ? path : label"
              :aria-selected="path === active"
              :tabindex="path === active || (!active && index === 0) ? 0 : -1"
              class="file-tab__select"
            >
              <FileIcon :name="path" class="file-tab__icon" />
              <span v-if="dirty?.has(path)" data-document-dirty :aria-label="language === 'en-US' ? 'Unsaved' : '未保存'">●</span>
              <span class="file-tab__label">{{ label }}</span>
              <span v-if="parent" class="file-tab__parent">{{ parent }}</span>
            </button>
          </template>
          {{ path }}
        </ContentWindowTooltip>
        <button
          type="button"
          class="file-tab__close"
          :aria-label="t('desktop.context.closeTab', { name: label })"
          @mousedown.left.prevent
          @click.stop="close(path)"
          @dblclick.stop
        >
          <DesktopIcon :component="Dismiss16Regular" :size="12" />
        </button>
      </div>
    </div>
    <ContentWindowDropdown
      over-browser
      :show="menuOpen"
      :x="menuPosition.x"
      :y="menuPosition.y"
      :options="options"
      trigger="manual"
      placement="bottom-start"
      size="small"
      @select="menuAction"
      @clickoutside="closeMenu"
      @update:show="updateMenuShow"
    />
  </div>
</template>

<style scoped>
.file-tabs {
  display: flex;
  flex: none;
  min-width: 0;
  height: 29px;
  align-items: center;
  border-bottom: 1px solid var(--buddy-border-subtle);
  background: var(--buddy-surface-subtle, var(--buddy-surface-base));
}

.file-tabs__list {
  display: flex;
  height: 100%;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 0 4px;
  scrollbar-width: thin;
}

.file-tabs__list::-webkit-scrollbar {
  height: 3px;
}

.file-tabs__list::-webkit-scrollbar-track {
  background: transparent;
}

.file-tabs__list::-webkit-scrollbar-thumb {
  border-radius: 2px;
  background: transparent;
}

.file-tabs__list:hover::-webkit-scrollbar-thumb,
.file-tabs__list:focus-within::-webkit-scrollbar-thumb,
.file-tabs__list.is-scrolling::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, currentColor 24%, transparent);
}

.file-tab {
  display: flex;
  flex: 0 0 auto;
  box-sizing: border-box;
  width: auto;
  max-width: min(200px, 100%);
  height: 24px;
  align-items: center;
  gap: 2px;
  padding: 0 4px 0 8px;
  border-radius: 4px;
  color: var(--buddy-text-muted);
  cursor: default;
  font-size: 12px;
  user-select: none;
}

.file-tab:hover {
  background: var(--buddy-state-hover);
  color: var(--buddy-text-primary);
}

.file-tab.is-active {
  background: var(--buddy-surface-base);
  box-shadow: inset 0 -2px var(--buddy-accent-solid, var(--buddy-focus-ring));
  color: var(--buddy-text-primary);
}

.file-tab__select {
  display: flex;
  height: 100%;
  min-width: 0;
  flex: 1 1 auto;
  align-items: center;
  gap: 5px;
  overflow: hidden;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.file-tab__select:focus-visible {
  border-radius: 3px;
  outline: 2px solid var(--buddy-focus-ring);
  outline-offset: -2px;
}

.file-tab__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-tab.is-preview .file-tab__label {
  font-style: italic;
}

.file-tab__parent {
  max-width: 72px;
  overflow: hidden;
  color: var(--buddy-text-muted);
  direction: rtl;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-tab :deep(.buddy-file-icon) {
  width: 14px;
  height: 14px;
  flex: none;
}

.file-tab__close {
  display: grid;
  width: 18px;
  height: 18px;
  flex: none;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  opacity: 0;
  cursor: pointer;
}

.file-tab:hover .file-tab__close,
.file-tab:focus-within .file-tab__close,
.file-tab.is-active .file-tab__close {
  opacity: 1;
}

.file-tab__close:hover,
.file-tab__close:focus-visible {
  background: color-mix(in srgb, currentColor 12%, transparent);
  outline: none;
  opacity: 1;
}

@media (max-width: 360px) {
  .file-tab__parent {
    display: none;
  }
}
</style>
