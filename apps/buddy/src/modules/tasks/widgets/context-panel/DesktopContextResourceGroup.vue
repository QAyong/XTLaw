<script setup lang="ts">
import type { ContentWindowPlacement, DesktopBrowserApi } from '@buddy-electron/shared/desktopApi'
import type { ContextResourceViews } from './useContextResourceViews'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import type { TaskChatWorkspace } from '@/modules/tasks/contracts'
import type { ContextPanelGroupTarget, ContextPanelTab, TaskContextTab } from '@/modules/tasks/model/context-panel/taskContextPanel'
import type { TaskResourcePanel } from '@/modules/tasks/state/context-panel/useTaskResourcePanel'
import type { LiveDetachHandle } from '@/platform/desktop/chromeTabDrag'
import { fileTargetKey } from '@buddy-shared/spaces/spaceFileApi'
import { useMessage } from 'naive-ui'
import { computed, defineAsyncComponent, inject, onScopeDispose, shallowRef } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { fileOperationsKey } from '@/modules/files/ui'
import { useTaskEnvironment } from '@/modules/tasks/taskContext'
import { contentWindows } from '@/platform/desktop/contentWindows'
import { useWorkbenchLaunchers } from '@/workbench/browser/useWorkbenchLaunchers'
import { useWorkbench } from '@/workbench/browser/workbenchContext'
import { documentPaths } from '../../model/context-panel/fileDocuments'
import DesktopBrowserContextSurface from './DesktopBrowserContextSurface.vue'
import DesktopChangesContextSurface from './DesktopChangesContextSurface.vue'
import DesktopFilesContextSurface from './DesktopFilesContextSurface.vue'
import DesktopTaskContextPanel from './DesktopTaskContextPanel.vue'

const props = withDefaults(defineProps<{
  panel: TaskResourcePanel
  browserApi: DesktopBrowserApi
  groupId: string
  hostWindow: Window
  windows: ContextPanelGroupTarget[]
  tabs: ContextPanelTab[]
  views: ContextResourceViews
  context: TaskChatWorkspace['context']
  language: BuddyLocale
  visible: boolean
  maximized?: boolean
}>(), { maximized: undefined })

const emit = defineEmits<{ focusTab: [tab: TaskContextTab | null], toggleMaximize: [] }>()
const DesktopBrowserTabOverview = defineAsyncComponent(() => import('./DesktopBrowserTabOverview.vue'))
const DesktopTerminalContextSurface = defineAsyncComponent(() => import('./terminal/DesktopTerminalContextSurface.vue'))

const { t } = useBuddyI18n(() => props.language)
const { controller, copies } = useWorkbench()
const message = useMessage()
const { actions, launch } = useWorkbenchLaunchers(controller)
const { browserGuests } = useTaskEnvironment()
const main = computed(() => props.groupId === 'main')
const overviewOpen = shallowRef(false)
const detachBlocked = computed(() => {
  if (!main.value || props.tabs.every(tab => tab.movable))
    return undefined
  if (props.tabs.some(tab => props.panel.browserStates.value[tab.id]?.profileMode === 'incognito'))
    return t('desktop.context.groupPrivate')
  if (props.tabs.some(tab => tab.icon === 'browser' && !tab.movable && !props.panel.browserStates.value[tab.id]))
    return t('desktop.context.groupBrowserPending')
  return t('desktop.context.groupMoveUnsupported')
})
function detachGroup() {
  if (main.value && !detachBlocked.value)
    void props.panel.transferGroup('main', 'new')
}
const activeTab = computed(() => props.panel.groupActiveTab(props.groupId))
const dirtyRevision = shallowRef(0)
onScopeDispose(copies.onDidChangeDirty(() => dirtyRevision.value++).dispose)
onScopeDispose(copies.onDidRelease(() => dirtyRevision.value++).dispose)
const dirtyPaths = computed(() => {
  void dirtyRevision.value
  const tab = activeTab.value
  if (tab?.kind !== 'files')
    return new Set<string>()
  return new Set(documentPaths(tab).filter(path => copies.dirty({ scheme: 'file', id: fileTargetKey({ ...tab.target, path }), data: {} })))
})
const presentedBrowserTab = shallowRef<string | null>(null)
const unsupported = computed(() => props.groupId !== 'main' && (activeTab.value?.kind === 'files' || activeTab.value?.kind === 'view') && !props.panel.canTransferTab(activeTab.value.id))
const presentationPending = computed(() => activeTab.value?.kind === 'browser' && activeTab.value.id !== presentedBrowserTab.value)
function focus() {
  props.panel.focusGroup(props.groupId)
  emit('focusTab', activeTab.value)
}
function windowFocused() {
  props.panel.focusGroup(props.groupId)
  if (props.groupId !== 'main' || props.hostWindow.document.activeElement?.closest('[data-workbench-context]'))
    focus()
}
props.hostWindow.addEventListener('focus', windowFocused)
// Cycle inner file tabs only in the focused, visible file manager group; keep editor focus in place.
function cycleFileDocument(event: KeyboardEvent) {
  if (event.key !== 'Tab' || !event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.defaultPrevented)
    return
  const tab = activeTab.value
  if (!props.visible || unsupported.value || tab?.kind !== 'files' || props.panel.focusedTab.value?.id !== tab.id)
    return
  const target = event.target as Element | null
  if (typeof target?.closest !== 'function' || target.closest('[role="dialog"], .n-modal') || target.closest('[data-context-group]')?.getAttribute('data-context-group') !== props.groupId)
    return
  const paths = documentPaths(tab)
  if (paths.length < 2)
    return
  event.preventDefault()
  event.stopPropagation()
  const index = paths.indexOf(tab.target.path)
  const next = index < 0 ? (event.shiftKey ? paths.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + paths.length) % paths.length
  props.panel.selectFile(tab.id, paths[next]!)
}
props.hostWindow.addEventListener('keydown', cycleFileDocument, true)
onScopeDispose(() => {
  props.hostWindow.removeEventListener('focus', windowFocused)
  props.hostWindow.removeEventListener('keydown', cycleFileDocument, true)
})
const fileOperations = inject(fileOperationsKey, null)
async function copyDocumentPath(tabId: string, path: string) {
  const tab = props.panel.allTabs.value.find(item => item.id === tabId)
  if (tab?.kind !== 'files' || !fileOperations)
    return
  try {
    await fileOperations.copyPath({ ...tab.target, path })
  }
  catch {
    message.error(t('desktop.artifacts.copyPathFailed'))
  }
}
async function add(id: string) {
  try {
    await props.panel.runInGroup(props.groupId, () => launch(id))
  }
  catch {
    message.error(t('desktop.context.controlFailed'))
  }
}
async function detachTabLive(tabId: string, placement: ContentWindowPlacement): Promise<LiveDetachHandle | null> {
  const newGroupId = await props.panel.detachTabLive(tabId, placement)
  if (!newGroupId)
    return null
  const entry = contentWindows.windows.value.find(item => item.id === newGroupId)
  if (!entry) {
    void props.panel.transferTab(tabId, 'origin')
    return null
  }
  return {
    nativeName: entry.nativeName,
    commitFloat: () => props.panel.focusWindow(newGroupId),
    commitToTarget: (targetId, zone) => props.panel.transferTab(tabId, targetId, zone.beforeId, zone.placement),
    revert: () => {
      void props.panel.transferTab(tabId, 'origin')
    },
  }
}
</script>

<template>
  <DesktopTaskContextPanel :class="{ 'flex-1 min-h-0': groupId !== 'main' }" :active-tab-id="activeTab?.id ?? null" :presentation-pending="presentationPending" :group-id="groupId" :accepts-tab="(id, before) => panel.canInsertTab(id, groupId, before)" :detach-tab-live="detachTabLive" :windows="windows" :tabs="tabs" :language="language" :actions="actions" :maximized="maximized" @toggle-maximize="emit('toggleMaximize')" @focusin.capture="focus" @pointerdown.capture="focus" @add="add" @close-tab="panel.closeTab" @close-tabs="panel.closeTabs($event, groupId)" @move-tab="panel.moveTab" @transfer-tab="panel.transferTab" @transfer-group="panel.transferGroup(groupId, $event)" @pin-tab="panel.setTabPinned" @select-tab="panel.selectTab">
    <template v-if="main && $slots['header-actions']" #headerActions>
      <slot name="header-actions" :detach-group="{ disabledReason: detachBlocked, run: detachGroup, empty: !tabs.length }" />
    </template>
    <DesktopBrowserTabOverview v-if="overviewOpen" :panel="panel" :guests="browserGuests" :language="language" @dismiss="overviewOpen = false" />
    <div v-if="unsupported" class="m-auto max-w-80 p-4 text-sm text-muted" role="status">
      {{ t('desktop.context.moveUnsupported') }}
    </div>
    <DesktopFilesContextSurface
      v-if="!unsupported && activeTab?.kind === 'files'"
      :key="activeTab.id"
      :tab="activeTab"
      :file-preview="views.files(activeTab.id)"
      :files="context.files"
      :language="language"
      :dirty-paths="dirtyPaths"
      :close-documents="panel.closeDocuments"
      :open-file-in-tab="panel.openFileInTab"
      @select="panel.selectFile"
      @browse="panel.browseFile"
      @keep="panel.keepDocument"
      @copy="copyDocumentPath"
    >
      <template #file-toolbar="bindings">
        <slot name="file-toolbar" v-bind="bindings" />
      </template>
      <template #file="bindings">
        <slot name="file" v-bind="bindings" :visible="visible" />
      </template>
    </DesktopFilesContextSurface>
    <DesktopChangesContextSurface v-if="activeTab?.kind === 'changes'" :key="activeTab.id" :tab="activeTab" :changes="views.changes(activeTab.id)" :language="language" />
    <DesktopBrowserContextSurface :tab="activeTab?.kind === 'browser' ? activeTab : null" :api="browserApi" :open-local-file="panel.openBrowserAddressFile" :guest-host="browserGuests" :state="activeTab ? panel.browserStates.value[activeTab.id] ?? null : null" :can-move-tab="!!activeTab && panel.canTransferTab(activeTab.id)" :update-state="panel.updateBrowserState" :session-ready="panel.retainBrowserSession" :language="language" :visible="visible && activeTab?.kind === 'browser'" @new-incognito-tab="activeTab && panel.addIncognitoTab(activeTab.id, $event)" @detach-tab="activeTab && panel.transferTab(activeTab.id, 'new')" @manage-tabs="overviewOpen = true" @presented="presentedBrowserTab = $event" />
    <DesktopTerminalContextSurface v-if="visible && activeTab?.kind === 'terminal'" :key="activeTab.id" :tab="activeTab" :api="panel.terminalApi" :language="language" />
    <slot v-if="!unsupported && activeTab?.kind === 'view'" name="view" :view-id="activeTab.viewId" :visible="visible" />
  </DesktopTaskContextPanel>
</template>
