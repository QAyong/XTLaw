<script setup lang="ts" generic="Tab extends { id: string, title: string, icon?: string, tooltip?: string, dirty?: boolean, pinned?: boolean, movable?: boolean }">
import type { ContentWindowPlacement } from '@buddy-electron/shared/desktopApi'
import type { DragEndEvent, DragMoveEvent, DragStartEvent } from '@dnd-kit/vue'
import type { WorkbenchLauncherAction } from './useWorkbenchLaunchers'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import type { LiveDetachHandle, TabDragSource } from '@/platform/desktop/chromeTabDrag'
import { configure } from '@dnd-kit/abstract'
import { AutoScroller, Cursor, Feedback, PointerActivationConstraints, PreventSelection } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import { Add20Regular, ArrowMaximize20Regular, ArrowMinimize20Regular, Dismiss16Regular, Pin16Regular } from '@vicons/fluent'
import { useResizeObserver } from '@vueuse/core'
import { NDropdown } from 'naive-ui'
import { computed, nextTick, onScopeDispose, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { chromeTabDrag } from '@/platform/desktop/chromeTabDrag'
import { contentWindowDrag, vContentWindowDrop } from '@/platform/desktop/contentWindowDrag'
import { ContentWindowPopover, ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import { useContentTabDrag } from '@/platform/desktop/useContentTabDrag'
import { useContentWindowPopup } from '@/platform/desktop/useContentWindowPopup'
import { scrollWheelHorizontally } from '@/shared/lib/scrollWheelHorizontally'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { ContentWindowPointerSensor } from './contentWindowPointerSensor'
import { useResourcePanelMenu } from './useResourcePanelMenu'
import WorkbenchLauncherIcon from './WorkbenchLauncherIcon.vue'
import WorkbenchResourcePanelAction from './WorkbenchResourcePanelAction.vue'
import WorkbenchResourcePanelActions from './WorkbenchResourcePanelActions.vue'
import WorkbenchResourcePanelTab from './WorkbenchResourcePanelTab.vue'
import './resourcePanelMenu.scss'

const props = withDefaults(defineProps<{
  activeTabId: string | null
  presentationPending?: boolean
  groupId?: string
  acceptsTab?: (id: string, beforeId: string | null) => boolean
  detachTabLive?: (tabId: string, placement: ContentWindowPlacement) => Promise<LiveDetachHandle | null>
  windows?: readonly { id: string, title: string }[]
  actions: readonly WorkbenchLauncherAction[]
  language: BuddyLocale
  maximized?: boolean
  tabs: readonly Tab[]
}>(), { maximized: undefined })
const emit = defineEmits<{
  add: [id: string]
  closeTab: [tabId: string]
  closeTabs: [tabIds: readonly string[]]
  moveTab: [tabId: string, targetId: string]
  transferTab: [tabId: string, groupId: string, beforeId?: string | null, placement?: ContentWindowPlacement]
  transferGroup: [groupId: string]
  pinTab: [tabId: string, pinned: boolean]
  selectTab: [tabId: string]
  toggleMaximize: []
}>()
defineSlots<{
  'default'?: () => unknown
  'toolbar'?: () => unknown
  'headerActions'?: () => unknown
  'header-actions'?: () => unknown
  'icon'?: (props: { tab: Tab }) => unknown
}>()
const { t } = useBuddyI18n(() => props.language)
const selectedTabId = computed(() => props.presentationPending ? null : props.activeTabId)
const panelId = `context-${useId()}`
const menuOpen = shallowRef(false)
const tabsScrollRoot = useTemplateRef<HTMLElement>('tabsScrollRoot')
const tabMenu = useResourcePanelMenu({
  tabs: () => props.tabs,
  group: () => props.groupId,
  windows: () => props.windows ?? [],
  transfer: (id, target) => emit('transferTab', id, target),
  transferGroup: target => emit('transferGroup', target),
  language: () => props.language,
  close: id => emit('closeTab', id),
  closeMany: ids => emit('closeTabs', ids),
  pin: (id, pinned) => emit('pinTab', id, pinned),
  move: (id, targetId) => {
    emit('moveTab', id, targetId)
    void nextTick(() => tabsScrollRoot.value?.ownerDocument.getElementById(`${panelId}-${id}`)?.focus())
  },
})
const { preview, groupMenu } = tabMenu
const { overlayTarget, marker } = useContentWindowPopup(tabMenu.show, tabMenu.dismiss, undefined, true)
const tabMenuPlacement = computed(() => {
  const host = tabsScrollRoot.value?.ownerDocument.defaultView
  if (!host)
    return 'bottom-start'
  const { x, y } = tabMenu.position.value
  return y > host.innerHeight / 2
    ? x > host.innerWidth / 2 ? 'top-end' : 'top-start'
    : x > host.innerWidth / 2 ? 'bottom-end' : 'bottom-start'
})
const sensors = [configure(ContentWindowPointerSensor, {
  activationConstraints: event => event.pointerType === 'touch'
    ? [new PointerActivationConstraints.Delay({ value: 300, tolerance: 6 })]
    : [new PointerActivationConstraints.Distance({ value: 6 })],
})]
const plugins = [AutoScroller, Cursor, PreventSelection, Feedback.configure({ feedback: 'clone', dropAnimation: null })]
interface DropHint { element: HTMLElement, id: string, edge: 'left' | 'right' }
let dropHint: DropHint | null = null
let windowDragStarted = false
let fallbackSource: Element | undefined
const tabSlots = computed(() => new Map(props.tabs.map((tab, index) => [tab.id, { index, pinned: !!tab.pinned }])))
function highlight(hint: DropHint | null) {
  if (hint?.element === dropHint?.element && hint?.edge === dropHint?.edge)
    return
  dropHint?.element.removeAttribute('data-drop-edge')
  if (hint)
    hint.element.dataset.dropEdge = hint.edge
  dropHint = hint
}
onScopeDispose(() => highlight(null))
const pinnedCount = computed(() => props.tabs.filter(tab => tab.pinned).length)
function dropAt(sourceId: unknown, element: Element | null | undefined): DropHint | null {
  const hit = element?.closest<HTMLElement>('[data-resource-tab]')
  if (!hit || !tabsScrollRoot.value?.contains(hit))
    return null
  const id = hit.dataset.resourceTab
  const source = typeof sourceId === 'string' ? tabSlots.value.get(sourceId) : undefined
  const target = id && tabSlots.value.get(id)
  if (!source || !target || !id || id === sourceId || source.pinned !== target.pinned)
    return null
  return { element: hit, id, edge: target.index < source.index ? 'left' : 'right' }
}
function tabDragSource(handle: Element): TabDragSource | null {
  const id = handle.closest<HTMLElement>('[data-resource-tab]')?.dataset.resourceTab
  const tab = props.tabs.find(tab => tab.id === id)
  if (!tab?.movable)
    return null
  const singleWindow = () => props.groupId !== 'main' && props.tabs.length === 1 && props.tabs[0]?.id === tab.id
  return {
    previewElement: () => tabsScrollRoot.value?.closest<HTMLElement>('.desktop-task-context-panel') ?? null,
    detachOnOutsideDrop: !singleWindow(),
    kind: 'context',
    title: tab.title,
    icon: tab.icon,
    reuseWindow: singleWindow,
    detachLive: props.detachTabLive ? placement => props.detachTabLive!(tab.id, placement) : undefined,
    move: (target, zone) => emit('transferTab', tab.id, target ?? 'new', zone.beforeId, zone.placement),
    localHover(_, hit) {
      highlight(dropAt(tab.id, hit))
    },
    localDrop(_, hit) {
      const hint = dropAt(tab.id, hit)
      if (hint)
        emit('moveTab', tab.id, hint.id)
    },
    clearPreview: () => highlight(null),
  }
}
const { pointerDown, dragStart: dragTabNative, startPointer, native: useNativeTabDrag } = useContentTabDrag(tabDragSource)
function dragStart(event: DragStartEvent) {
  const source = event.operation.source
  fallbackSource = source?.element
  fallbackSource?.setAttribute('data-tab-sort-source', '')
  windowDragStarted = startPointer(event.nativeEvent, source?.element)
}
function dragMove(event: DragMoveEvent) {
  if (windowDragStarted)
    return
  const { x, y } = event.to ?? event.operation.position.current
  highlight(dropAt(event.operation.source?.id, tabsScrollRoot.value?.ownerDocument.elementFromPoint(x, y)))
}
function dragEnd(event: DragEndEvent) {
  fallbackSource?.removeAttribute('data-tab-sort-source')
  fallbackSource = undefined
  highlight(null)
  if (windowDragStarted) {
    windowDragStarted = false
    contentWindowDrag.finishPointer(event.nativeEvent, event.canceled)
    return
  }
  const id = event.operation.source?.id
  if (event.canceled || typeof id !== 'string' || event.nativeEvent?.type !== 'pointerup')
    return
  const { clientX, clientY } = event.nativeEvent as PointerEvent
  const target = dropAt(id, tabsScrollRoot.value?.ownerDocument.elementFromPoint(clientX, clientY))
  if (target)
    emit('moveTab', id, target.id)
}
function open(id: string) {
  if (!props.actions.some(action => action.id === id && !action.disabled))
    return
  menuOpen.value = false
  emit('add', id)
}
async function navigateTab(event: KeyboardEvent, index: number) {
  if (tabMenu.show.value || event.isComposing || event.ctrlKey || event.metaKey || event.altKey)
    return
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    const tab = props.tabs[index]
    if (tab)
      tabMenu.open(tab.id, event)
    return
  }
  const next = event.key === 'ArrowLeft'
    ? (index + props.tabs.length - 1) % props.tabs.length
    : event.key === 'ArrowRight'
      ? (index + 1) % props.tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? props.tabs.length - 1 : null
  const tab = next === null ? null : props.tabs[next]
  if (!tab)
    return
  event.preventDefault()
  emit('selectTab', tab.id)
  await nextTick()
  tabsScrollRoot.value?.ownerDocument.getElementById(`${panelId}-${tab.id}`)?.focus()
}
async function revealActiveTab() {
  await nextTick()
  if (chromeTabDrag.active.value || contentWindowDrag.session.value)
    return
  tabsScrollRoot.value?.querySelector('[aria-selected="true"]')?.closest('.desktop-task-context-panel__tab')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
watch(() => [selectedTabId.value, props.tabs.length], revealActiveTab)
useResizeObserver(tabsScrollRoot, revealActiveTab)
</script>

<template>
  <section class="desktop-task-context-panel" data-testid="task-context-panel" :data-context-group="groupId ?? 'main'" data-theme-surface="layout">
    <NDropdown :to="overlayTarget" :menu-props="() => marker" class="resource-panel-menu" role="menu" trigger="manual" :placement="tabMenuPlacement" :flip="!overlayTarget" :show="tabMenu.show.value" :x="tabMenu.position.value.x" :y="tabMenu.position.value.y" :options="tabMenu.entries.value" @clickoutside="tabMenu.clickOutside" @select="tabMenu.select" @update:show="show => !show && tabMenu.dismiss()" />
    <header v-content-window-drop="{ kind: 'context', acceptsTab }" data-content-tab-strip="context" class="desktop-task-context-panel__header" :style="{ '--tab-count': tabs.length }" data-theme-surface="header">
      <div v-if="tabs.length" ref="tabsScrollRoot" class="desktop-task-context-panel__tabs-scroll" @wheel="scrollWheelHorizontally">
        <DragDropProvider :sensors="sensors" :plugins="plugins" @drag-start="dragStart" @drag-move="dragMove" @drag-end="dragEnd">
          <div class="desktop-task-context-panel__tabs" role="tablist" :aria-label="t('desktop.context.tabCount', { count: tabs.length })">
            <WorkbenchResourcePanelTab v-for="(tab, index) in tabs" :key="tab.id" v-content-window-drop="{ kind: 'context', beforeId: tab.id }" :tab-id="tab.id" :movable="!useNativeTabDrag && (!!tab.movable || (tab.pinned ? pinnedCount : tabs.length - pinnedCount) > 1)" :data-pinned="!!tab.pinned" :data-preview-edge="preview?.move?.id === tab.id ? preview.move.edge : undefined" :data-preview-close="preview?.closing?.has(tab.id) || undefined" class="desktop-task-context-panel__tab" :data-tab-index="index" :style="{ '--tab-index': index }" :class="{ 'is-active': tab.id === selectedTabId }" @contextmenu.prevent="tabMenu.open(tab.id, $event)">
              <div data-tab-face class="desktop-task-context-panel__tab-face">
                <ContentWindowTooltip :disabled="!tab.tooltip || tab.tooltip === tab.title" :delay="650" placement="bottom-start">
                  <template #trigger>
                    <button :id="`${panelId}-${tab.id}`" :draggable="useNativeTabDrag && !!tab.movable" class="desktop-task-context-panel__tab-select" role="tab" :aria-description="tab.tooltip" type="button" :tabindex="tab.id === activeTabId || (!activeTabId && index === 0) ? 0 : -1" :aria-controls="panelId" :aria-selected="tab.id === selectedTabId" @pointerdown.capture="pointerDown" @dragstart="dragTabNative" @keydown="navigateTab($event, index)" @auxclick.middle.prevent="emit('closeTab', tab.id)" @click="emit('selectTab', tab.id)">
                      <slot name="icon" :tab="tab" />
                      <span>{{ tab.title }}</span>
                      <span v-if="tab.dirty" class="flex-none" data-document-dirty :aria-label="language === 'en-US' ? 'Unsaved' : '未保存'">●</span>
                    </button>
                  </template>
                  <span class="desktop-task-context-panel__tooltip">{{ tab.tooltip }}</span>
                </ContentWindowTooltip>
                <button class="desktop-task-context-panel__tab-close" type="button" :aria-label="tab.pinned ? t('desktop.context.unpin') : t('desktop.context.closeTab', { name: tab.title })" @click="tab.pinned ? emit('pinTab', tab.id, false) : emit('closeTab', tab.id)">
                  <DesktopIcon :component="tab.pinned ? Pin16Regular : Dismiss16Regular" />
                </button>
              </div>
            </WorkbenchResourcePanelTab>
          </div>
        </DragDropProvider>
      </div>
      <ContentWindowPopover v-if="tabs.length && actions.length" v-model:show="menuOpen" over-browser trigger="click" placement="bottom-start" :show-arrow="false" :theme-overrides="{ padding: '4px' }">
        <template #trigger="triggerProps">
          <button v-bind="triggerProps" class="desktop-task-context-panel__add" :class="{ 'is-open': menuOpen }" type="button" data-testid="context-add-tab" :aria-label="t('desktop.context.addTab')" :aria-expanded="menuOpen" aria-haspopup="menu">
            <DesktopIcon :component="Add20Regular" />
          </button>
        </template>
        <div class="desktop-task-context-panel__menu" role="menu">
          <button v-for="entry in actions" :key="entry.id" type="button" role="menuitem" :disabled="entry.disabled" @click="open(entry.id)">
            <WorkbenchLauncherIcon :icon="entry.icon" />
            <span>{{ entry.label }}</span>
          </button>
        </div>
      </ContentWindowPopover>
      <div v-if="groupMenu.entries.length || maximized !== undefined || $slots.headerActions || $slots['header-actions']" class="desktop-task-context-panel__header-actions">
        <WorkbenchResourcePanelActions v-if="groupMenu.entries.length" :language="language" :group-menu="groupMenu" />
        <WorkbenchResourcePanelAction
          v-if="maximized !== undefined"
          :icon="maximized ? ArrowMinimize20Regular : ArrowMaximize20Regular"
          :label="t(maximized ? 'desktop.context.restore' : 'desktop.context.maximize')"
          data-testid="context-panel-maximize"
          :aria-pressed="maximized"
          @click="emit('toggleMaximize')"
        />
        <slot v-if="$slots.headerActions" name="headerActions" />
        <slot v-else name="header-actions" />
      </div>
    </header>
    <div v-if="$slots.toolbar" class="desktop-task-context-panel__toolbar">
      <slot name="toolbar" />
    </div>
    <div v-show="activeTabId" :id="panelId" class="desktop-task-context-panel__body" role="tabpanel" :aria-busy="presentationPending || undefined" :aria-labelledby="activeTabId ? `${panelId}-${activeTabId}` : undefined">
      <slot />
    </div>
    <div v-if="!activeTabId" class="desktop-task-context-panel__empty">
      <div class="desktop-task-context-panel__launchers">
        <button v-for="entry in actions" :key="entry.id" type="button" :disabled="entry.disabled" :data-testid="`task-context-open-${entry.id}`" @click="open(entry.id)">
          <WorkbenchLauncherIcon :icon="entry.icon" />
          <span>{{ entry.label }}</span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.desktop-task-context-panel {
  display: flex;
  width: 100%;
  min-width: 0;
  min-height: 0;
  flex: none;
  flex-direction: column;
  background: var(--buddy-surface-base);
}

.desktop-task-context-panel:not([data-context-group="main"]) { flex: 1; }

.desktop-task-context-panel__header {
  display: flex;
  height: var(--buddy-region-header-height);
  min-width: 0;
  flex: none;
  align-items: stretch;
  border-bottom: 1px solid var(--buddy-border-subtle);
  background: var(--buddy-surface-base);
}

.desktop-task-context-panel__tabs-scroll {
  min-width: 0;
  flex: 0 1 calc(var(--tab-count) * 11rem);
  overflow-x: auto;
  scrollbar-width: none;
}

:deep(.desktop-task-context-panel__tabs-scrollbar) {
  width: 100%;
  height: 100%;
}

.desktop-task-context-panel__tabs {
  display: flex;
  width: 100%;
  min-width: calc(var(--tab-count) * 7.5rem);
  height: 100%;
  align-items: center;
  gap: 0.25rem;
  padding: 0 0.375rem;
}

.desktop-task-context-panel__tab {
  position: relative;
  display: flex;
  height: 2rem;
  min-width: 7.5rem;
  max-width: 14rem;
  flex: 0 1 11rem;
}

.desktop-task-context-panel__tab[data-preview-edge]::after {
  content: '';
  position: absolute;
  inset-block: 5px;
  width: 2px;
  background: var(--buddy-accent-solid);
  border-radius: var(--buddy-radius-micro);
  pointer-events: none;
}
.desktop-task-context-panel__tab[data-preview-edge='left']::after { left: 0; }
.desktop-task-context-panel__tab[data-preview-edge='right']::after { right: 0; }
.desktop-task-context-panel__tab[data-preview-close] [data-tab-face],
.desktop-task-context-panel__tab[data-preview-close] .desktop-task-context-panel__tab-close {
  color: var(--buddy-status-warning-text);
}
.desktop-task-context-panel__tab-face {
  position: absolute;
  inset: 0 auto 0 0;
  display: flex;
  width: 100%;
  align-items: center;
  overflow: hidden;
  border-radius: var(--buddy-icon-button-radius);
  color: var(--buddy-text-secondary);
  transition: background-color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing);
}

.desktop-task-context-panel__tab[data-movable] .desktop-task-context-panel__tab-select {
  cursor: grab;
  touch-action: pan-x;
}
@media (hover: hover) {
  .desktop-task-context-panel__tab:not(:hover, :focus-within, .is-active, [data-pinned='true'], [data-preview-close]) .desktop-task-context-panel__tab-close {
    opacity: 0;
  }
}

.desktop-task-context-panel__tabs:has([data-content-pointer-drag], [data-content-insert], [data-tab-sort-source]) [data-tab-face] {
  transition: transform var(--buddy-motion-state-duration) var(--buddy-motion-state-easing);
  pointer-events: none;
}
.desktop-task-context-panel__header[data-incoming-tab] .desktop-task-context-panel__tab-close {
  display: none;
}
.desktop-task-context-panel__header[data-incoming-tab='expanded'] .desktop-task-context-panel__tabs-scroll {
  overflow: visible;
  clip-path: inset(0 calc(-1 * var(--slot-overhang)) 0 0);
}
.desktop-task-context-panel__header[data-incoming-tab='expanded'] > :not(.desktop-task-context-panel__tabs-scroll) {
  visibility: hidden;
}
.desktop-task-context-panel__tab:has([data-content-pointer-drag]) [data-tab-face] {
  opacity: 0;
}
.desktop-task-context-panel__tab:is([data-tab-lifted], [data-tab-sort-source]) ~ .desktop-task-context-panel__tab:is([data-drop-edge='right'], :has(~ [data-drop-edge='right'])) [data-tab-face] {
  transform: translateX(calc(-100% - 0.25rem));
}
.desktop-task-context-panel__tab[data-drop-edge='left'] [data-tab-face],
.desktop-task-context-panel__tab[data-drop-edge='left'] ~ .desktop-task-context-panel__tab:has(~ :is([data-tab-lifted], [data-tab-sort-source])) [data-tab-face] {
  transform: translateX(calc(100% + 0.25rem));
}
.desktop-task-context-panel__tab[data-native-insert] [data-tab-face] {
  width: calc(100% - 24px);
  pointer-events: none;
}
.desktop-task-context-panel__tab[data-native-insert='before'] [data-tab-face] {
  transform: translateX(24px);
}
.desktop-task-context-panel__header[data-incoming-tab] [data-tab-face] {
  width: calc(100% - var(--tab-compression));
  transform: translateX(calc(var(--slot-offset) + (var(--first-visible-tab) - var(--tab-index)) * var(--tab-compression) + clamp(0, var(--tab-index) - var(--incoming-tab-index) + 1, 1) * var(--incoming-tab-step)));
}
@media (prefers-reduced-motion: reduce) {
  .desktop-task-context-panel__tabs .desktop-task-context-panel__tab [data-tab-face] {
    transition: none;
  }
}

.desktop-task-context-panel__tab:hover [data-tab-face] {
  background: var(--buddy-state-hover);
  color: var(--buddy-text-strong);
}

.desktop-task-context-panel__tab.is-active [data-tab-face] {
  background: var(--buddy-nav-selected);
  color: var(--buddy-nav-foreground);
}

.desktop-task-context-panel__tab:active [data-tab-face],
.desktop-task-context-panel__tab.is-active:hover [data-tab-face] {
  background: var(--buddy-nav-selected);
}

.desktop-task-context-panel__tab.is-active:active [data-tab-face] {
  background: var(--buddy-nav-pressed);
}

.desktop-task-context-panel__tab-select {
  display: flex;
  min-width: 0;
  height: 100%;
  flex: 1;
  align-items: center;
  gap: 0.375rem;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 0 0.2rem 0 0.625rem;
  text-align: left;
}

.desktop-task-context-panel__tab-select span {
  overflow: hidden;
  font-size: 0.76rem;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.desktop-task-context-panel__tab.is-active .desktop-task-context-panel__tab-select span {
  font-weight: 600;
}

.desktop-task-context-panel__tab-select:focus-visible,
.desktop-task-context-panel__tab-close:focus-visible {
  outline: 2px solid var(--buddy-focus-ring);
  outline-offset: -2px;
}

.desktop-task-context-panel__tab-close {
  display: grid;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: var(--buddy-icon-button-radius);
  background: transparent;
  color: var(--buddy-text-secondary);
  cursor: pointer;
}

.desktop-task-context-panel__tab-close {
  width: 1.5rem;
  height: 1.5rem;
  margin-right: 0.25rem;
}

.desktop-task-context-panel__tab-close :deep(.n-icon) {
  width: 0.875rem;
  height: 0.875rem;
  font-size: 0.875rem;
}

.desktop-task-context-panel__tab-close:hover {
  background: var(--buddy-state-hover);
  color: var(--buddy-text-strong);
}

.desktop-task-context-panel__empty {
  display: grid;
  min-width: 0;
  min-height: 0;
  flex: 1;
  place-items: center;
}

.desktop-task-context-panel__toolbar { display: flex; min-width: 0; flex: none; min-height: var(--buddy-context-toolbar-height); align-items: center; border-bottom: 1px solid var(--buddy-border-subtle); }
.desktop-task-context-panel__body { display: flex; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.desktop-task-context-panel__add { display: grid; width: 2rem; height: 2rem; flex: none; align-self: center; place-items: center; border: 0; border-radius: var(--buddy-icon-button-radius); background: transparent; color: var(--buddy-text-secondary); cursor: pointer; }
.desktop-task-context-panel__header-actions { display: flex; flex: none; align-items: center; gap: 0.25rem; margin-left: auto; margin-right: 0.375rem; }
.desktop-task-context-panel__add:hover, .desktop-task-context-panel__add.is-open { background: var(--buddy-state-hover); color: var(--buddy-text-strong); }
.desktop-task-context-panel__add :deep(.n-icon) { transition: transform 150ms var(--buddy-motion-state-easing); }
.desktop-task-context-panel__add.is-open :deep(.n-icon) { transform: rotate(45deg); }
.desktop-task-context-panel__launchers { display: grid; width: min(70%, 26rem); gap: 0.375rem; }
.desktop-task-context-panel__launchers button, .desktop-task-context-panel__menu button { display: flex; align-items: center; gap: 0.75rem; border: 0; border-radius: var(--buddy-icon-button-radius); background: transparent; color: var(--buddy-text-primary); cursor: pointer; padding: 0.75rem; font: inherit; text-align: left; }
.desktop-task-context-panel__launchers button:hover:not(:disabled), .desktop-task-context-panel__menu button:hover:not(:disabled) {
  background: var(--buddy-state-hover);
}
.desktop-task-context-panel__launchers button:disabled, .desktop-task-context-panel__menu button:disabled {
  color: var(--buddy-text-secondary);
  cursor: not-allowed;
  opacity: 0.6;
}
.desktop-task-context-panel__launchers :deep(.n-icon) { color: var(--buddy-text-secondary); }
.desktop-task-context-panel__menu { display: grid; min-width: 10rem; }
.desktop-task-context-panel__menu button { min-height: 1.875rem; gap: 0.5rem; padding: 0.25rem 0.5rem; font-size: 0.75rem; line-height: 1.125rem; }
.desktop-task-context-panel__add:focus-visible, .desktop-task-context-panel__launchers button:focus-visible, .desktop-task-context-panel__menu button:focus-visible { outline: 2px solid var(--buddy-focus-ring); outline-offset: -2px; }
@media (prefers-reduced-motion: reduce) { .desktop-task-context-panel__add :deep(.n-icon) { transition: none; } }
.desktop-task-context-panel__tooltip {
  display: block;
  max-width: min(26rem, 80vw);
  overflow-wrap: anywhere;
}
</style>
