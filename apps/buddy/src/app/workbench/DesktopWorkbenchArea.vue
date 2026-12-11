<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import type { DesktopShellBindings } from '../shell/desktopShellBindings'
import type { TaskContextTab } from '@/modules/tasks'
import type { DesktopSettingsCategory } from '@/shared/navigation/desktopRoutes'
import { computed, useTemplateRef } from 'vue'
import { RouterView } from 'vue-router'
import { useProvideArtifactActions } from '@/modules/tasks'
import { DesktopTaskIndexView, DesktopTaskResourcePanel } from '@/modules/tasks/ui'
import { desktopRouteLocations } from '@/shared/navigation/desktopRoutes'
import { useWorkbenchAnchor } from '@/shared/ui/contributions/workbenchUiContext'
import { useDesktopUi } from '@/shared/ui/desktopUiContext'
import WorkbenchLayout from '@/workbench/browser/layout/WorkbenchLayout.vue'
import WorkbenchMountPoint from '@/workbench/browser/mounts/WorkbenchMountPoint.vue'
import { useWorkbench } from '@/workbench/browser/workbenchContext'
import WorkbenchLayoutNode from '@/workbench/browser/WorkbenchLayoutNode.vue'
import WorkbenchSurface from '@/workbench/browser/WorkbenchSurface.vue'
import DesktopSidebarAccount from '../shell/DesktopSidebarAccount.vue'
import DesktopSidebarFooter from '../shell/DesktopSidebarFooter.vue'
import DesktopSidebarNavigation from '../shell/DesktopSidebarNavigation.vue'
import DesktopDirectoryFileSurface from './DesktopDirectoryFileSurface.vue'

const props = defineProps<{ bindings: DesktopShellBindings, tasksVisible: boolean, contextOnLeft: boolean, chatPaneHidden: boolean }>()
const emit = defineEmits<{ toggleContextMaximize: [] }>()
const { controller, layout, revision } = useWorkbench()
const taskWorkspace = useTemplateRef<HTMLElement>('taskWorkspace')
useWorkbenchAnchor('workbench.workspace', () => taskWorkspace.value)
const contextVisible = computed(() => props.bindings.lifecycle.state.value.hasBeenReady && (props.tasksVisible || props.bindings.contextPanelGlobal.value) && props.bindings.resources.isOpen.value)
const pendingTaskIds = computed(() => {
  void revision.value
  return [...controller.navigation.entries.values()].filter(entry => entry.status === 'loading' && entry.view.resource.scheme === 'task').map(entry => entry.view.resource.id)
})
const { language } = useDesktopUi()
useProvideArtifactActions({
  task: () => props.tasksVisible ? props.bindings.workbench.activeTask.value : null,
  resources: props.bindings.resources,
  revealFile: input => props.bindings.workbench.api.localChat.artifacts.revealFile(input),
  writeClipboardText: text => props.bindings.workbench.api.clipboard.writeText(text),
  language: () => language.value,
})
const sidebar = props.bindings.taskIndex.sidebar
const collapsed = computed({ get: () => sidebar.collapsed.value, set: value => void sidebar.setCollapsed(value) })
const width = computed({ get: () => sidebar.width.value, set: value => void sidebar.setWidth(value) })
const resourceView = computed(() => {
  const tab = props.bindings.resources.activeTab.value
  return tab?.kind === 'view' ? layout.value.views[tab.viewId] ?? null : null
})
function toolbarTarget(id: string, element: Element | ComponentPublicInstance | null) {
  if (element && 'nodeType' in element && element.nodeType === 1)
    props.bindings.workbench.fileToolbarTargets.set(id, element as HTMLElement)
  else
    props.bindings.workbench.fileToolbarTargets.delete(id)
}
function focusContext(tab: TaskContextTab | null) {
  const viewId = tab?.kind === 'view' ? tab.viewId : tab?.kind === 'files' ? props.bindings.workbench.fileView(tab.target, tab.id)?.id : null
  props.bindings.workbench.controller.focusContext(viewId ?? null)
}
function navigate(id: string) {
  const entry = props.bindings.pages.navigation.value.find(entry => entry.id === id)
  if (entry)
    void props.bindings.navigation.navigate(entry.location)
}
function openSettings(category?: DesktopSettingsCategory) {
  if (category)
    void props.bindings.navigation.navigate(desktopRouteLocations.settings(category))
  else
    navigate('lexora.settings')
}
</script>

<template>
  <WorkbenchLayout v-model:sidebar-collapsed="collapsed" v-model:sidebar-width="width" :language="language" :context-visible="contextVisible" :context-on-left="tasksVisible && contextOnLeft" :workspace-visible="!chatPaneHidden" :sidebar-collapsible="tasksVisible" :sidebar-resizable="tasksVisible">
    <template v-if="tasksVisible" #sidebar>
      <WorkbenchMountPoint target="workbench.sidebar">
        <DesktopTaskIndexView :pending-task-ids="pendingTaskIds" :index="bindings.taskIndex" :active-task-id="bindings.workbench.activeTaskId.value" @open-task="bindings.workbench.openTask" @new-task="spaceId => bindings.workbench.newTask({ spaceId })">
          <template #navigation>
            <DesktopSidebarNavigation :navigation="bindings.pages.navigation.value" @navigate="navigate" />
          </template>
          <template #footer>
            <DesktopSidebarFooter
              :language="language"
              :notification-items="bindings.notifications.items.value"
              :notification-loading="bindings.notifications.isLoading.value"
              :notification-unseen-count="bindings.notifications.unseenCount.value"
              @mark-all-notifications-seen="bindings.notifications.markAllSeen"
              @open-notification="bindings.navigation.openNotification"
              @refresh-notifications="bindings.notifications.load"
            >
              <template #account>
                <DesktopSidebarAccount :language="language" @open-settings="openSettings" />
              </template>
            </DesktopSidebarFooter>
          </template>
        </DesktopTaskIndexView>
      </WorkbenchMountPoint>
    </template>
    <div v-show="tasksVisible" ref="taskWorkspace" class="desktop-workbench-area__tasks" data-workbench-workspace>
      <WorkbenchLayoutNode :node="layout.root" />
    </div>
    <RouterView v-if="!tasksVisible" />
    <template #context>
      <div class="desktop-workbench-area__context" data-workbench-context>
        <DesktopTaskResourcePanel :maximized="chatPaneHidden" :panel="bindings.resources" :resource-view="resourceView" :context="bindings.resourceContext" :language="language" :visible="contextVisible" @focus-tab="focusContext" @toggle-maximize="emit('toggleContextMaximize')">
          <template #view="{ viewId, visible }">
            <WorkbenchSurface :view-id="viewId" :visible="visible" />
          </template>
          <template #file-toolbar="{ tab }">
            <div :ref="element => toolbarTarget(tab.id, element)" class="desktop-workbench-area__file-toolbar" />
          </template>
          <template #file="{ tab, wrap, setWrap, visible }">
            <DesktopDirectoryFileSurface :tab="tab" :wrap="wrap" :visible="visible" :bindings="bindings" @update-wrap="setWrap" />
          </template>
        </DesktopTaskResourcePanel>
      </div>
    </template>
  </WorkbenchLayout>
</template>

<style scoped>
.desktop-workbench-area__context { display: flex; flex: 1; min-width: 0; min-height: 0; }
.desktop-workbench-area__tasks { display: flex; flex: 1; min-width: 0; min-height: 0; }
.desktop-workbench-area__tasks > :deep(*) { flex: 1; }
.desktop-workbench-area__file-toolbar { display: flex; min-width: 0; flex: 1; }
</style>
