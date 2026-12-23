<script setup lang="ts">
import type { TaskFilesContextTab } from '../../model/context-panel/taskContextPanel'
import type { useWorkspaceFilePreview, WorkspaceFilesApi } from './useWorkspaceFilePreview'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { isSpaceWorkspaceDirectoryId } from '@buddy-shared/spaces/spaceApi'
import { fileTargetKey, isGrantFileTarget } from '@buddy-shared/spaces/spaceFileApi'
import { computed, shallowRef, toRef } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { WorkspaceExplorer } from '@/modules/files/ui'
import DesktopContextSplit from '@/shared/ui/files/DesktopContextSplit.vue'
import DesktopFileToolbar from '@/shared/ui/files/DesktopFileToolbar.vue'
import WorkbenchPanelContent from '@/workbench/browser/WorkbenchPanelContent.vue'
import { documentPaths } from '../../model/context-panel/fileDocuments'
import DesktopDirectorySearch from './DesktopDirectorySearch.vue'
import DesktopFileTabs from './DesktopFileTabs.vue'

const props = defineProps<{
  tab: TaskFilesContextTab | null
  files: WorkspaceFilesApi
  filePreview: ReturnType<typeof useWorkspaceFilePreview>
  language: BuddyLocale
  dirtyPaths?: ReadonlySet<string>
  closeDocuments?: (tabId: string, paths: readonly string[]) => Promise<boolean>
  openFileInTab?: (tabId: string, path: string) => void
}>()
const emit = defineEmits<{
  select: [id: string, path: string]
  browse: [id: string, path: string, position?: TaskFilesContextTab['linkPosition']]
  keep: [id: string, path: string]
  copy: [tabId: string, path: string]
}>()
const { t } = useBuddyI18n(() => props.language)
const fileTab = toRef(() => props.tab)
const fileView = props.filePreview.current
const searchRevision = shallowRef(0)
const documents = computed(() => fileTab.value ? documentPaths(fileTab.value) : [])
const closingDocuments = shallowRef(false)
function keepDocument(path: string) {
  if (fileTab.value)
    emit('keep', fileTab.value.id, path)
}
function selectDocument(path: string) {
  if (fileTab.value)
    emit('select', fileTab.value.id, path)
}
async function closeDocumentPaths(paths: readonly string[]) {
  const tab = fileTab.value
  if (!tab || closingDocuments.value || !paths.length)
    return
  closingDocuments.value = true
  try {
    await props.closeDocuments?.(tab.id, paths)
  }
  catch {
    // closeDocuments reports failures through the resource panel's error handling.
  }
  finally {
    closingDocuments.value = false
  }
}
function openDocumentInTab(path: string) {
  if (fileTab.value)
    props.openFileInTab?.(fileTab.value.id, path)
}
function copyDocumentPath(path: string) {
  if (fileTab.value)
    emit('copy', fileTab.value.id, path)
}
function toggleSearch() {
  const view = fileView.value
  if (!view)
    return
  view.searching = !(view.treeVisible && view.searching)
  view.treeVisible = true
}
function toggleTree() {
  const view = fileView.value
  if (!view)
    return
  view.treeVisible = !view.treeVisible || view.searching
  view.searching = false
}
function openHit(path: string, selection?: { line: number, column: number, length?: number }) {
  if (fileTab.value && fileView.value?.searching)
    emit('browse', fileTab.value.id, path, selection && { lineNumber: selection.line, column: selection.column, length: selection.length })
}
const treeTarget = computed(() => fileTab.value ? { ...fileTab.value.target, path: fileTab.value.treeTarget?.path ?? fileTab.value.target.path } : null)
const rootName = computed(() => {
  const target = fileTab.value?.target
  return target && !isGrantFileTarget(target) && isSpaceWorkspaceDirectoryId(target.directoryId) ? t('desktop.context.defaultFolder') : fileTab.value?.rootName ?? ''
})
</script>

<template>
  <WorkbenchPanelContent v-if="fileTab && fileView">
    <template #toolbar>
      <DesktopFileToolbar searchable :preview="documents.length === 1 && fileTab.previewPath === fileTab.target.path" :path="fileTab.target.path" :root-name="rootName" :language="language" :wrap="fileView.wrap" :tree-visible="fileView.treeVisible && !fileView.searching" :searching="fileView.treeVisible && fileView.searching" @keep="keepDocument(fileTab.target.path)" @toggle-search="toggleSearch" @toggle-wrap="fileView.wrap = !fileView.wrap" @toggle-tree="toggleTree" @refresh="fileView.searching ? searchRevision++ : filePreview.refresh()">
        <template v-if="fileTab.target.path" #default>
          <slot name="file-toolbar" :tab="fileTab" />
        </template>
      </DesktopFileToolbar>
    </template>
    <DesktopContextSplit v-model:width="fileView.treeWidth" :tree-visible="fileView.treeVisible">
      <div class="context-files-body">
        <DesktopFileTabs
          v-if="documents.length > 1 || (documents.length && !fileTab.target.path)"
          :preview-path="fileTab.previewPath"
          :dirty="dirtyPaths"
          :documents="documents"
          :active="fileTab.target.path"
          :language="language"
          @select="selectDocument"
          @keep="keepDocument"
          @close="closeDocumentPaths"
          @open-in-tab="openDocumentInTab"
          @copy="copyDocumentPath"
        />
        <slot v-if="fileTab.target.path" name="file" :tab="fileTab" :wrap="fileView.wrap" :set-wrap="(value: boolean) => fileView!.wrap = value" />
        <div v-else class="context-resource-state grid flex-1 min-w-0 min-h-0 p-[20px] text-[12px] text-muted">
          {{ t('desktop.context.selectFile') }}
        </div>
      </div>
      <template #tree>
        <DesktopDirectorySearch v-if="fileView.searching" :key="fileTargetKey({ ...fileTab.target, path: '' }) + searchRevision" :target="fileTab.target" :api="files" :search="fileView.search" :language="language" @open="openHit" @keep="keepDocument" />
        <div v-else-if="fileView.treeFailed" class="context-tree-error flex items-center justify-between gap-[8px] py-[8px] px-[12px] text-[11px] text-muted">
          <span>{{ t('desktop.context.directoryLoadFailed') }}</span>
          <button type="button" class="context-tree-retry border-0 bg-transparent p-0 text-accent cursor-pointer underline text-[11px] hover:opacity-85" @click="filePreview.refresh()">
            {{ t('desktop.context.retry') }}
          </button>
        </div>
        <WorkspaceExplorer v-if="!fileView.searching && treeTarget" :key="`${fileTab.id}:${fileTargetKey({ ...fileTab.target, path: '' })}`" v-model:expanded-keys="fileView.expandedKeys" :nodes="fileView.nodes" :loading-keys="fileView.loadingKeys" :target="treeTarget" :reveal="fileTab.expand" :language="language" :load="filePreview.load" :refresh="filePreview.refresh" :api="files" @select="emit('browse', fileTab.id, $event)" @keep="keepDocument" />
      </template>
    </DesktopContextSplit>
  </WorkbenchPanelContent>
</template>

<style scoped lang="scss">
.context-files-body { display: flex; flex: 1; min-width: 0; min-height: 0; flex-direction: column; }
.context-resource-state { place-content: center; }
</style>
