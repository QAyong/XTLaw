<script setup lang="ts" generic="Tab extends { id: string, title: string, tooltip?: string, dirty?: boolean, pinned?: boolean }">
import type { WorkbenchLauncherAction } from './useWorkbenchLaunchers'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { Add20Regular, ArrowMaximize20Regular, ArrowMinimize20Regular, Dismiss16Regular, Pin16Regular } from '@vicons/fluent'
import { useResizeObserver } from '@vueuse/core'
import { NDropdown, NPopover, NTooltip } from 'naive-ui'
import { nextTick, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { scrollWheelHorizontally } from '@/shared/lib/scrollWheelHorizontally'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { useResourcePanelMenu } from './useResourcePanelMenu'
import WorkbenchLauncherIcon from './WorkbenchLauncherIcon.vue'

const props = withDefaults(defineProps<{
  activeTabId: string | null
  actions: readonly WorkbenchLauncherAction[]
  language: BuddyLocale
  maximized?: boolean
  tabs: readonly Tab[]
}>(), { maximized: undefined })
const emit = defineEmits<{
  add: [id: string]
  closeTab: [tabId: string]
  closeTabs: [tabIds: readonly string[]]
  pinTab: [tabId: string, pinned: boolean]
  selectTab: [tabId: string]
  toggleMaximize: []
}>()
defineSlots<{ default?: () => unknown, toolbar?: () => unknown, headerActions?: () => unknown, icon?: (props: { tab: Tab }) => unknown }>()
const { t } = useBuddyI18n(() => props.language)
const panelId = `context-${useId()}`
const menuOpen = shallowRef(false)
const tabMenu = useResourcePanelMenu({
  tabs: () => props.tabs,
  language: () => props.language,
  close: id => emit('closeTab', id),
  closeMany: ids => emit('closeTabs', ids),
  pin: (id, pinned) => emit('pinTab', id, pinned),
})
const tabsScrollRoot = useTemplateRef<HTMLElement>('tabsScrollRoot')
function open(id: string) {
  if (!props.actions.some(action => action.id === id && !action.disabled))
    return
  menuOpen.value = false
  emit('add', id)
}
async function navigateTab(event: KeyboardEvent, index: number) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey)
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
  document.getElementById(`${panelId}-${tab.id}`)?.focus()
}
async function revealActiveTab() {
  await nextTick()
  tabsScrollRoot.value?.querySelector('[aria-selected="true"]')?.closest('.desktop-task-context-panel__tab')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
watch(() => [props.activeTabId, props.tabs.length], revealActiveTab)
useResizeObserver(tabsScrollRoot, revealActiveTab)
</script>

<template>
  <section class="desktop-task-context-panel" data-testid="task-context-panel">
    <NDropdown class="min-w-36" trigger="manual" placement="bottom-start" :show="tabMenu.show.value" :x="tabMenu.position.value.x" :y="tabMenu.position.value.y" :options="tabMenu.entries.value" @clickoutside="tabMenu.clickOutside" @select="tabMenu.select" @update:show="show => !show && tabMenu.dismiss()" />
    <header class="desktop-task-context-panel__header" :style="{ '--tab-count': tabs.length }">
      <div v-if="tabs.length" ref="tabsScrollRoot" class="desktop-task-context-panel__tabs-scroll" @wheel="scrollWheelHorizontally">
        <div class="desktop-task-context-panel__tabs" role="tablist" :aria-label="t('desktop.context.tabCount', { count: tabs.length })">
          <div v-for="(tab, index) in tabs" :key="tab.id" :data-pinned="!!tab.pinned" class="desktop-task-context-panel__tab" :class="{ 'is-active': tab.id === activeTabId }" @contextmenu.prevent="tabMenu.open(tab.id, $event)">
            <NTooltip :disabled="!tab.tooltip" :delay="350" placement="bottom-start">
              <template #trigger>
                <button :id="`${panelId}-${tab.id}`" class="desktop-task-context-panel__tab-select" role="tab" :aria-description="tab.tooltip" type="button" :tabindex="tab.id === activeTabId ? 0 : -1" :aria-controls="panelId" :aria-selected="tab.id === activeTabId" @keydown="navigateTab($event, index)" @auxclick.middle.prevent="emit('closeTab', tab.id)" @click="emit('selectTab', tab.id)">
                  <slot name="icon" :tab="tab" />
                  <span>{{ tab.title }}</span>
                  <span v-if="tab.dirty" class="flex-none" data-document-dirty :aria-label="language === 'en-US' ? 'Unsaved' : '未保存'">●</span>
                </button>
              </template>
              <span class="desktop-task-context-panel__tooltip">{{ tab.tooltip }}</span>
            </NTooltip>
            <button class="desktop-task-context-panel__tab-close" type="button" :aria-label="tab.pinned ? t('desktop.context.unpin') : t('desktop.context.closeTab', { name: tab.title })" @click="tab.pinned ? emit('pinTab', tab.id, false) : emit('closeTab', tab.id)">
              <DesktopIcon :component="tab.pinned ? Pin16Regular : Dismiss16Regular" />
            </button>
          </div>
        </div>
      </div>
      <NPopover v-if="tabs.length && actions.length" v-model:show="menuOpen" trigger="click" placement="bottom-start" :show-arrow="false" :theme-overrides="{ padding: '4px' }">
        <template #trigger>
          <button class="desktop-task-context-panel__add" :class="{ 'is-open': menuOpen }" type="button" data-testid="context-add-tab" :aria-label="t('desktop.context.addTab')" :aria-expanded="menuOpen" aria-haspopup="menu">
            <DesktopIcon :component="Add20Regular" />
          </button>
        </template>
        <div class="desktop-task-context-panel__menu" role="menu">
          <button v-for="entry in actions" :key="entry.id" type="button" role="menuitem" :disabled="entry.disabled" @click="open(entry.id)">
            <WorkbenchLauncherIcon :icon="entry.icon" />
            <span>{{ entry.label }}</span>
          </button>
        </div>
      </NPopover>
      <div v-if="maximized !== undefined || $slots.headerActions" class="desktop-task-context-panel__header-actions">
        <NTooltip v-if="maximized !== undefined" :delay="350">
          <template #trigger>
            <button class="desktop-task-context-panel__add desktop-task-context-panel__maximize" type="button" data-testid="context-panel-maximize" :aria-label="t(maximized ? 'desktop.context.restore' : 'desktop.context.maximize')" :aria-pressed="maximized" @click="emit('toggleMaximize')">
              <DesktopIcon :component="maximized ? ArrowMinimize20Regular : ArrowMaximize20Regular" />
            </button>
          </template>
          {{ t(maximized ? 'desktop.context.restore' : 'desktop.context.maximize') }}
        </NTooltip>
        <slot name="headerActions" />
      </div>
    </header>
    <div v-if="$slots.toolbar" class="desktop-task-context-panel__toolbar">
      <slot name="toolbar" />
    </div>
    <div v-show="activeTabId" :id="panelId" class="desktop-task-context-panel__body" role="tabpanel" :aria-labelledby="activeTabId ? `${panelId}-${activeTabId}` : undefined">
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
  align-items: center;
  overflow: hidden;
  border: 0;
  border-radius: var(--buddy-icon-button-radius);
  background: transparent;
  color: var(--buddy-text-secondary);
  transition:
    background-color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing),
    color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing);
}

.desktop-task-context-panel__tab:hover {
  background: var(--buddy-state-hover);
  color: var(--buddy-text-strong);
}

.desktop-task-context-panel__tab.is-active {
  background: var(--buddy-nav-selected);
  color: var(--buddy-nav-foreground);
}

.desktop-task-context-panel__tab:active,
.desktop-task-context-panel__tab.is-active:hover {
  background: var(--buddy-nav-selected);
}

.desktop-task-context-panel__tab.is-active:active {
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
