import type { LocalChangeSetSummary } from '@buddy-shared/changes/changeApi'
import type { ContextPanelSource } from '@buddy-shared/context-panel/contextPanel'
import type { LocalSpaceAdditionalDirectory } from '@buddy-shared/spaces/spaceApi'
import type { FileTarget, GrantFileTarget, SpaceFileTarget } from '@buddy-shared/spaces/spaceFileApi'
import type { BrowserLocalRestore } from '../../model/context-panel/browserTabRestore'
import type { FileTreeView } from '../../model/context-panel/fileTreeView'
import type { ContextPanelScope, TaskBrowserContextTab, TaskContextTab, TaskFilesContextTab, TaskTerminalContextTab } from '../../model/context-panel/taskContextPanel'
import type { UseTaskContextPanelOptions } from './typing'
import { absolutePathBasename } from '@buddy-shared/files/fileName'
import { getActiveSpaceDirectories } from '@buddy-shared/spaces/spaceApi'
import { isGrantFileTarget, sameFileDirectory, sameFileRoot, sameFileTarget, spaceFileTargetOnly } from '@buddy-shared/spaces/spaceFileApi'
import { computed, onScopeDispose, readonly, watch } from 'vue'
import { useContextPanelControl } from '@/platform/desktop/useContextPanelControl'
import { mapDocuments, openDocument, validDocumentPath } from '../../model/context-panel/fileDocuments'
import { fileTreeViewSchema, mapFileTreePaths, sameTreePaths } from '../../model/context-panel/fileTreeView'
import { readContextSelection, readContextTab } from '../../model/context-panel/readContextTab'
import { agentBrowserTab, browserTabId, contextTabSource, spaceTaskBrowserTab, taskContextPanelScope } from '../../model/context-panel/taskContextPanel'
import { resolveChatToolDirectoryTarget, resolveChatToolFileTarget } from '../../model/transcript/chatToolFileTarget'
import { useContextPanelTabs } from './useContextPanelTabs'

export interface TaskContextPanelOptions extends UseTaskContextPanelOptions {
  findBrowserTab?: (sessionId: string) => string | undefined
  canOpenInGroup?: (tab: TaskContextTab, groupId: string) => boolean
}

export function useTaskContextPanel(options: TaskContextPanelOptions) {
  const store = useContextPanelTabs({ mode: options.mode, scopeSpaceIds: options.scopeSpaceIds, conversationId: options.activeConversationId, draftId: options.activeDraftId })
  const linked = computed(() => options.mode.value !== 'independent')
  const getSource = () => contextTabSource(store.activeTab.value)
    ?? (linked.value && options.taskVisible.value ? currentSource() ?? null : null)
  const control = useContextPanelControl({
    api: options.control,
    getSource,
    onError: options.onError,
    onTarget: (target) => {
      const current = options.taskVisible.value && target.source.conversationId === options.activeConversationId.value
      if (target.manualSessionId) {
        const id = options.findBrowserTab?.(target.manualSessionId)
        if (id && current) {
          store.select(id)
          const group = store.groupOf(id)
          if (group !== 'main')
            options.focusContextGroup?.(group)
        }
        return
      }
      store.put(agentBrowserTab(target.source), options.mode.value === 'task' || current)
    },
  })
  let expectedOpenState: boolean | null = null
  let openStateOperation = 0
  function restoreOpenState(open: boolean) {
    const operation = ++openStateOperation
    expectedOpenState = open
    void control.setOpen(open).finally(() => {
      if (operation === openStateOperation)
        expectedOpenState = null
    })
  }
  function clearExpectedOpenState() {
    openStateOperation += 1
    expectedOpenState = null
  }
  function openPanel(source?: ContextPanelSource) {
    clearExpectedOpenState()
    return control.open(source)
  }
  watch([control.initialized, store.selectionScope, options.mode], ([initialized, scope, mode], [wasInitialized, previousScope, previousMode]) => {
    if (!initialized)
      return
    if (wasInitialized && previousMode !== 'independent' && (previousScope !== scope || previousMode !== mode)) {
      store.setOpen(previousScope, expectedOpenState ?? control.isOpen.value)
    }
    if (wasInitialized && previousMode === 'independent' && previousMode !== mode) {
      store.setOpen('independent', expectedOpenState ?? control.isOpen.value)
    }

    let nextOpenState: boolean | undefined
    if (wasInitialized && mode !== 'independent' && (previousScope !== scope || previousMode !== mode)) {
      nextOpenState = store.getOpen(scope) ?? false
    }
    else if (wasInitialized && mode === 'independent' && previousMode !== 'independent') {
      nextOpenState = store.getOpen('independent') ?? control.isOpen.value
      store.setOpen('independent', nextOpenState)
    }
    // A pending close may not have reached the renderer yet: still supersede it on the next scope.
    if (nextOpenState !== undefined && (expectedOpenState !== null || control.isOpen.value !== nextOpenState))
      restoreOpenState(nextOpenState)
  }, { flush: 'sync' })
  watch(control.isOpen, (open) => {
    // Intermediate IPC states belong to an earlier scope, not the current user's saved preference.
    if (expectedOpenState !== null)
      return
    store.setOpen(store.selectionScope.value, open)
  }, { flush: 'sync' })
  const fileSpaces = computed(() => options.spaces.value.filter(space => getActiveSpaceDirectories(space).length > 0))
  const currentFileSpace = computed(() => fileSpaces.value.find(space => space.id === options.activeSpace?.value?.id) ?? null)
  const fileEntry = computed(() => {
    if (!linked.value)
      return { kind: 'space-picker' as const }
    return options.taskVisible.value && currentFileSpace.value
      ? { kind: 'directory' as const, spaceId: currentFileSpace.value.id }
      : null
  })
  const canAddChanges = computed(() => linked.value && options.taskVisible.value
    && Boolean(options.activeConversationId.value)
    && !store.tabs.value.some(tab => tab.kind === 'changes' && tab.conversationId === options.activeConversationId.value))
  const changeRevision = computed(() => options.changeSets.value.filter(set => set.conversationId === options.activeConversationId.value)
    .map(set => `${set.changeSetId}:${set.updatedAt}`)
    .join('|'))

  watch(options.spaces, () => store.retain(isAvailable))
  watch([changeRevision, options.activeBranchId, options.activeConversationId, options.mode], ([revision, branchId]) => {
    store.update((tab) => {
      if (tab.kind !== 'changes' || tab.changeSet || tab.conversationId !== options.activeConversationId.value)
        return tab
      if (tab.branchId !== branchId)
        return linked.value && store.groupOf(tab.id) === 'main' ? { ...tab, branchId, revision, changeSet: null, source: currentSource() } : tab
      return tab.revision !== revision ? { ...tab, revision } : tab
    })
  })

  function resolveTargetGroup(tab: TaskContextTab, targetGroup?: string) {
    if (!targetGroup || targetGroup === 'main' || hasTab(tab.id))
      return 'main'
    if (!store.groupIds.value.includes(targetGroup))
      return 'main'
    if (options.canOpenInGroup && !options.canOpenInGroup(tab, targetGroup))
      return 'main'
    return targetGroup
  }

  function revealTab(id: string, targetGroup?: string, source?: ContextPanelSource) {
    const group = store.groupOf(id)
    if (group === 'main') {
      void openPanel(source ?? contextTabSource(store.activeTab.value) ?? undefined)
      if (targetGroup && targetGroup !== 'main')
        options.focusContextGroup?.('main')
    }
    else {
      store.focusGroup(group)
      options.focusContextGroup?.(group)
    }
  }

  function openTab(tab: TaskContextTab, targetGroup?: string) {
    const destination = resolveTargetGroup(tab, targetGroup)
    store.put(tab, true, destination === 'main' ? undefined : destination)
    if (hasTab(tab.id))
      revealTab(tab.id, targetGroup, tab.source)
  }

  function currentSource(): ContextPanelSource | undefined {
    const conversationId = options.activeConversationId.value
    const runId = options.activeRunId.value
    return conversationId && runId ? { conversationId, runId } : undefined
  }

  function openBrowser(source = currentSource(), browserKey?: string, targetGroup?: string, conversationId = source?.conversationId ?? options.activeConversationId.value) {
    const tab = spaceTaskBrowserTab(conversationId, browserKey)
    if (tab)
      openTab({ ...tab, source: source?.conversationId === conversationId ? source : undefined }, targetGroup)
  }

  function openChanges(target?: string | LocalChangeSetSummary, source?: ContextPanelSource, branchId = options.activeBranchId.value, targetGroup?: string) {
    const conversationId = source?.conversationId ?? options.activeConversationId.value
    if (!conversationId)
      return
    const changeSet = typeof target === 'string'
      ? options.changeSets.value.find(set => set.changeSetId === target)
      : target
    if (target && (!changeSet || changeSet.conversationId !== conversationId))
      return
    const overviewId = `changes:${conversationId}`
    const existing = store.resources.value.find(tab => tab.kind === 'changes' && tab.conversationId === conversationId && !tab.changeSet && (store.groupOf(tab.id) === 'main' || tab.branchId === branchId))
    const id = source && changeSet ? `change-set:${changeSet.changeSetId}` : existing?.id ?? (store.groupOf(overviewId) === 'main' ? overviewId : `${overviewId}:${crypto.randomUUID()}`)
    openTab({
      id,
      scope: taskContextPanelScope(conversationId),
      kind: 'changes',
      conversationId,
      branchId,
      revision: source && changeSet ? changeSet.updatedAt : changeRevision.value,
      changeSet: changeSet ?? null,
      source: source ?? currentSource(),
    }, targetGroup)
  }

  function manualBrowser(scope: ContextPanelScope, browserKey: string): TaskBrowserContextTab {
    return { id: browserTabId(null, browserKey), scope, kind: 'browser', conversationId: null, browserKey }
  }

  function addBrowser(targetGroup?: string) {
    const tab = manualBrowser(store.scope.value, crypto.randomUUID())
    openTab(tab, targetGroup)
    return tab
  }

  function registerChildBrowser(sourceId: string, browserKey: string, background: boolean) {
    const source = store.resources.value.find(tab => tab.id === sourceId)
    if (source?.kind !== 'browser')
      return false
    const group = store.groupOf(sourceId)
    const tab = manualBrowser(source.scope, browserKey)
    if (resolveTargetGroup(tab, group) !== group)
      return false
    const activate = !background && store.focusedTab.value?.id === sourceId
      && (group !== 'main' || (control.isOpen.value && options.taskVisible.value))
    return store.insertAfter(source, tab, activate)
  }

  const rootNameOf = (root: string) => absolutePathBasename(root) || root

  function openFiles(spaceId: string, directoryId?: string, targetGroup?: string) {
    const space = fileSpaces.value.find(space => space.id === spaceId)
    const directories = getActiveSpaceDirectories(space)
    const directory = directoryId ? directories.find(directory => directory.id === directoryId) : directories[0]
    if (!space || !directory)
      return
    openTab({
      id: `files:${crypto.randomUUID()}`,
      scope: store.scope.value,
      kind: 'files',
      rootName: rootNameOf(directory.root),
      target: { spaceId: space.id, directoryId: directory.id, revision: directory.revision, path: '' },
      source: linked.value ? currentSource() : undefined,
    }, targetGroup)
  }

  // Locating a folder clears the current preview and shows the folder in the tree.
  function locateFile(target: FileTarget, kind: 'file' | 'directory', source?: ContextPanelSource, linkPosition?: TaskFilesContextTab['linkPosition']) {
    let root: string
    if (isGrantFileTarget(target)) {
      root = target.root
    }
    else {
      const space = fileSpaces.value.find(space => space.id === target.spaceId)
      const directory = getActiveSpaceDirectories(space).find(directory => directory.id === target.directoryId && directory.revision === target.revision)
      if (!directory)
        throw new Error('FILE_DIRECTORY_UNAVAILABLE')
      root = directory.root
    }
    const opened = { ...target, path: kind === 'file' ? target.path : '' }
    const existing = (kind === 'file' ? findFilesTab(target, source, true) : undefined) ?? findFilesTab(opened, source)
    openTab({
      id: existing?.id ?? `files:${crypto.randomUUID()}`,
      scope: existing?.scope ?? (source ? taskContextPanelScope(source.conversationId) : store.scope.value),
      kind: 'files',
      rootName: rootNameOf(root),
      target: opened,
      linkPosition,
      treeTarget: { path: target.path, kind },
      tree: { visible: true, token: crypto.randomUUID() },
      source: source ?? existing?.source ?? currentSource(),
    })
  }

  function selectFile(tabId: string, path: string, linkPosition?: TaskFilesContextTab['linkPosition']) {
    store.update(tab => tab.id === tabId && tab.kind === 'files' ? openDocument(tab, path, linkPosition) : tab)
  }

  const pendingTrees = new Map<string, { target: FileTarget, view: FileTreeView }>()
  let treeTimer: ReturnType<typeof setTimeout> | undefined
  onScopeDispose(() => {
    clearTimeout(treeTimer)
    pendingTrees.clear()
  })

  function flushTreeViews() {
    clearTimeout(treeTimer)
    treeTimer = undefined
    if (!pendingTrees.size)
      return
    const changes = new Map<string, FileTreeView>()
    for (const tab of store.resources.value) {
      const pending = pendingTrees.get(tab.id)
      if (!pending || tab.kind !== 'files' || !isAvailable(tab))
        continue
      if (!sameFileRoot(tab.target, pending.target))
        continue
      const next = fileTreeViewSchema.parse(pending.view)
      const current = tab.treeView
      if (!current || current.treeWidth !== next.treeWidth || current.treeVisible !== next.treeVisible || current.searching !== next.searching || !sameTreePaths(current, next))
        changes.set(tab.id, next)
    }
    pendingTrees.clear()
    if (changes.size)
      store.update(tab => tab.kind === 'files' && changes.has(tab.id) ? { ...tab, treeView: changes.get(tab.id) } : tab)
  }

  function updateTreeView(tab: TaskFilesContextTab, view: FileTreeView, defer = false) {
    if (!hasTab(tab.id))
      return
    pendingTrees.set(tab.id, { target: tab.target, view })
    // Only resize and scroll need coalescing before the workbench snapshots all tabs.
    if (defer)
      treeTimer ??= setTimeout(flushTreeViews, 250)
    else
      flushTreeViews()
  }

  function mapFileDocuments(tabId: string, map: (path: string) => string) {
    flushTreeViews()
    store.update(tab => tab.id === tabId && tab.kind === 'files' ? mapFileTreePaths(mapDocuments(tab, map), map) : tab)
  }

  function openFileInTab(tabId: string, path: string) {
    const owner = store.resources.value.find(tab => tab.id === tabId)
    if (owner?.kind !== 'files' || !validDocumentPath(path))
      return
    const target = { ...owner.target, path }
    const existing = store.resources.value.find((tab): tab is TaskFilesContextTab => tab.kind === 'files'
      && tab.standalone === true && tab.id !== tabId && tab.scope === owner.scope && sameFileTarget(tab.target, target))
    const tab = existing ?? { ...newFilesTab(owner.rootName, target), scope: owner.scope, source: owner.source, standalone: true, tree: { visible: false, token: crypto.randomUUID() } }
    openTab(tab, store.groupOf(tabId))
  }

  function canPreviewFile(path: string) {
    return Boolean(resolveChatToolFileTarget(options.activeSpace?.value ?? null, path))
  }

  // treeVisible: false folds the tree away because the file is the point (the user can still open it); true shows it, even if the user folded it before.
  function previewFile(path: string, source?: ContextPanelSource, treeVisible?: boolean) {
    const space = options.activeSpace?.value ?? null
    const target = resolveChatToolFileTarget(space, path)
    const directory = getActiveSpaceDirectories(space).find(directory => directory.id === target?.directoryId)
    if (!target || !directory)
      return
    previewTarget(target, directory, source, treeVisible)
  }

  // Resolve a saved quote against any currently available space directory and refresh its revision.
  function resolveSpaceFile(target: FileTarget): { target: SpaceFileTarget, directory: LocalSpaceAdditionalDirectory } | null {
    if (isGrantFileTarget(target) || !target.path)
      return null
    const space = options.spaces.value.find(space => space.id === target.spaceId)
      ?? (options.activeSpace?.value?.id === target.spaceId ? options.activeSpace.value : undefined)
    const directory = getActiveSpaceDirectories(space).find(directory => directory.id === target.directoryId)
    // The saved revision can be older than the directory's; the file itself is checked by the caller's read.
    return directory ? { target: { ...target, revision: directory.revision }, directory } : null
  }

  // Opens a file the caller already has a target for (a quote's source) the way a card does.
  function openSpaceFile(target: FileTarget, treeVisible: boolean): { target: SpaceFileTarget, tabId: string } | null {
    const resolved = resolveSpaceFile(target)
    if (!resolved)
      return null
    previewTarget(resolved.target, resolved.directory, undefined, treeVisible)
    // The tab's own target is what the file surface opens, so the caller must open that one to share its view.
    const tab = store.activeTab.value
    const opened = tab?.kind === 'files' ? spaceFileTargetOnly(tab.target) : undefined
    if (!tab || !opened || opened.path !== resolved.target.path)
      return null
    return { target: { ...opened }, tabId: tab.id }
  }

  function previewTarget(target: SpaceFileTarget, directory: LocalSpaceAdditionalDirectory, source: ContextPanelSource | undefined, treeVisible: boolean | undefined) {
    showFile(target, rootNameOf(directory.root), source, treeVisible)
  }

  // Reuse a tab showing the same file across runs, or open the file in its own tab.
  function showFile(target: FileTarget, rootName: string, source: ContextPanelSource | undefined, treeVisible: boolean | undefined, link?: { scope: ContextPanelScope, group: string, position?: TaskFilesContextTab['linkPosition'] }) {
    const tree = treeVisible === undefined ? undefined : { visible: treeVisible, token: crypto.randomUUID() }
    const existing = link
      ? store.resources.value.find((item): item is TaskFilesContextTab => item.kind === 'files'
        && !item.standalone && item.scope === link.scope && sameFileTarget(item.target, target))
      : findFilesTab(target, source, true)
    if (existing) {
      const selected = existing.target.path === target.path ? existing : openDocument(existing, target.path)
      if (link)
        openTab({ ...selected, linkPosition: link.position, source: source ?? selected.source }, link.group)
      else
        activateFilesTab(selected, tree ? { tree } : {}, source)
      return
    }
    const tab = newFilesTab(rootName, target, source)
    openTab(link ? { ...tab, scope: link.scope, source, tree, linkPosition: link.position } : { ...tab, tree }, link?.group)
  }

  // Reuse keeps the tab's scope. A provided source replaces the previous run; it is never overwritten by the old one.
  function activateFilesTab(tab: TaskFilesContextTab, change: Partial<Pick<TaskFilesContextTab, 'target' | 'expand' | 'tree' | 'treeTarget'>>, source?: ContextPanelSource) {
    openTab({ ...tab, ...change, source: source ?? tab.source })
  }

  // A task reuses only its own tabs. Independent browsing may also use the current task's tabs, and a global tab when it already shows this exact file.
  // A different file must not take over an unrelated global tab. Another task's tab is never a candidate, including in space mode.
  function fileTabScopes(target: FileTarget, source: ContextPanelSource | undefined, exact: boolean): Set<ContextPanelScope> {
    const scopes = new Set<ContextPanelScope>()
    if (source) {
      scopes.add(taskContextPanelScope(source.conversationId))
    }
    else if (isGrantFileTarget(target)) {
      scopes.add(taskContextPanelScope(target.conversationId))
    }
    else if (options.mode.value !== 'independent') {
      scopes.add(store.scope.value)
    }
    else {
      scopes.add('independent')
      const conversationId = options.activeConversationId.value
      if (conversationId)
        scopes.add(taskContextPanelScope(conversationId))
    }
    if (exact && options.mode.value === 'independent')
      scopes.add('independent')
    return scopes
  }

  function findFilesTab(target: FileTarget, source: ContextPanelSource | undefined, exact = false, { preferEmpty = false } = {}) {
    const scopes = fileTabScopes(target, source, exact)
    const found = store.tabs.value.filter((tab): tab is TaskFilesContextTab =>
      tab.kind === 'files'
      && !tab.standalone
      && scopes.has(tab.scope)
      && sameFileDirectory(tab.target, target)
      && (!exact || tab.target.path === target.path))
    const empty = preferEmpty ? found.filter(tab => tab.target.path === '') : []
    const candidates = empty.length ? empty : found
    const activeId = store.activeTab.value?.id
    return candidates.find(tab => tab.id === activeId) ?? candidates.find(tab => tab.scope !== 'independent') ?? candidates[0]
  }

  function newFilesTab(rootName: string, target: FileTarget, source?: ContextPanelSource): TaskFilesContextTab {
    return {
      id: `files:${crypto.randomUUID()}`,
      scope: source ? taskContextPanelScope(source.conversationId) : store.scope.value,
      kind: 'files',
      rootName,
      target,
      source: source ?? currentSource(),
    }
  }

  function canOpenDirectory(path: string) {
    return Boolean(resolveChatToolDirectoryTarget(options.activeSpace?.value ?? null, path))
  }

  // Shows a folder in the file manager's tree without changing the file already open in the tab.
  function openDirectory(path: string, source?: ContextPanelSource) {
    const space = options.activeSpace?.value ?? null
    const target = resolveChatToolDirectoryTarget(space, path)
    const directory = getActiveSpaceDirectories(space).find(directory => directory.id === target?.directoryId)
    if (!target || !directory)
      return
    const expand = target.path ? { path: target.path, token: crypto.randomUUID() } : undefined
    const tree = { visible: true, token: crypto.randomUUID() }
    const spaceTab = findFilesTab(target, source, false, { preferEmpty: true })
    if (spaceTab) {
      // A folder shown by "locate" gives way to this one, so only one row stays highlighted.
      activateFilesTab(spaceTab, { expand, tree, treeTarget: undefined }, source)
      return
    }
    openTab({ ...newFilesTab(rootNameOf(directory.root), { ...target, path: '' }, source), expand, tree })
  }

  // A granted directory is not in the task's space; its files open in a tab rooted at that directory (Spec-044).
  function openGrantedFile(target: GrantFileTarget, source: ContextPanelSource | undefined, treeVisible: boolean | undefined) {
    showFile(target, rootNameOf(target.root), source, treeVisible)
  }

  // Shows a folder of a granted directory in the tree, like openDirectory does for a space folder; an empty path is the root itself.
  function openGrantedDirectory(target: GrantFileTarget, source?: ContextPanelSource) {
    const root = { ...target, path: '' }
    const expand = target.path ? { path: target.path, token: crypto.randomUUID() } : undefined
    const tree = { visible: true, token: crypto.randomUUID() }
    const existing = findFilesTab(root, source, false, { preferEmpty: true })
    if (existing) {
      activateFilesTab(existing, { expand, tree, treeTarget: undefined }, source)
      return
    }
    openTab({ ...newFilesTab(rootNameOf(target.root), root, source), expand, tree })
  }

  // Opens a quote's source file and returns the target that tab shows, so a caller can share its view.
  function openGrantedSourceFile(target: GrantFileTarget, treeVisible: boolean): { target: GrantFileTarget, tabId: string } | null {
    if (!target.path)
      return null
    showFile(target, rootNameOf(target.root), undefined, treeVisible)
    const tab = store.activeTab.value
    if (tab?.kind !== 'files' || !isGrantFileTarget(tab.target) || tab.target.path !== target.path)
      return null
    return { target: { ...tab.target }, tabId: tab.id }
  }

  function isAvailable(tab: TaskContextTab): boolean {
    if (tab.kind !== 'files')
      return true
    // A granted directory is checked by the service on every read, so a saved tab for one stays; space directories are checked here.
    const target = tab.target
    if (isGrantFileTarget(target))
      return true
    const space = fileSpaces.value.find(space => space.id === target.spaceId)
    const directory = getActiveSpaceDirectories(space).find(directory => directory.id === target.directoryId)
    return Boolean(directory && target.directoryId === directory.id && target.revision === directory.revision)
  }

  function hasTab(id: string) {
    return store.resources.value.some(tab => tab.id === id)
  }

  function restoreTab(value: unknown, groupId?: string) {
    const tab = readContextTab(value)
    if (tab && isAvailable(tab) && !hasTab(tab.id))
      store.put(tab, false, groupId)
  }

  return {
    restoreSnapshot(value: unknown) {
      if (!value || typeof value !== 'object') {
        if (options.mode.value === 'task')
          restoreOpenState(false)
        return
      }
      const snapshot = value as { tabs?: unknown, selections?: unknown, groups?: unknown, openStates?: unknown }
      if (Array.isArray(snapshot.tabs))
        snapshot.tabs.slice(0, 512).forEach(tab => restoreTab(tab))
      store.restoreGroups(snapshot.groups)
      if (Array.isArray(snapshot.openStates)) {
        store.restoreOpenStates(snapshot.openStates.filter((entry): entry is [typeof store.selectionScope.value, boolean] =>
          Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'boolean'))
      }
      if (options.mode.value !== 'independent') {
        restoreOpenState(store.getOpen(store.selectionScope.value) ?? false)
      }
      if (Array.isArray(snapshot.selections)) {
        for (const selection of snapshot.selections) {
          const parsed = readContextSelection(selection)
          if (parsed)
            store.restoreSelections([parsed])
        }
      }
    },
    place: store.place,
    acceptsSlot: store.acceptsSlot,
    originOf: store.originOf,
    openEmptyGroup: store.openEmptyGroup,
    closeEmptyGroup: store.closeEmptyGroup,
    groupIds: store.groupIds,
    groupOf: store.groupOf,
    groupTabs: store.groupTabs,
    groupActiveTab: store.groupActiveTab,
    focusedTab: store.focusedTab,
    focusGroup: store.focusGroup,
    openPanel,
    snapshot: store.snapshot,
    rememberBrowserFile(id: string, restore: BrowserLocalRestore) {
      store.update(tab => tab.kind === 'browser' && tab.id === id ? { ...tab, restore } : tab)
    },
    restoreSelections: store.restoreSelections,
    openView: (viewId: string, label: string, source?: ContextPanelSource, dirty = false, targetGroup?: string) => openTab({ kind: 'view', id: viewId, viewId, label, dirty, scope: source ? taskContextPanelScope(source.conversationId) : store.scope.value, ...(source ? { source } : {}) }, targetGroup),
    revealView: (viewId: string, source?: ContextPanelSource) => {
      store.select(viewId)
      revealTab(viewId, undefined, source)
    },
    updateView: (viewId: string, label: string, dirty = false) => store.update(tab => tab.kind === 'view' && tab.viewId === viewId && (tab.label !== label || !!tab.dirty !== dirty) ? { ...tab, label, dirty } : tab),
    removeView: store.close,
    allTabs: store.resources,
    activeTab: store.activeTab,
    tabs: store.tabs,
    selectionScope: store.selectionScope,
    isOpen: control.isOpen,
    mode: options.mode,
    fileEntry: readonly(fileEntry),
    fileSpaces: readonly(fileSpaces),
    canAddChanges: readonly(canAddChanges),
    scope: store.scope,
    resolveScope: store.resolveScope,
    replaceTerminal(id: string, tab: TaskTerminalContextTab) {
      const source = store.resources.value.find(item => item.id === id)
      if (source?.kind !== 'terminal' || source.scope !== tab.scope)
        return false
      const active = store.groupActiveTab(store.groupOf(id))?.id === id
      if (!store.insertAfter(source, { ...tab, pinned: source.pinned }, active))
        return false
      store.close(id)
      return true
    },
    registerTerminal(tab: TaskTerminalContextTab, activate: boolean, targetGroup?: string) {
      const destination = resolveTargetGroup(tab, targetGroup)
      store.put(tab, activate, destination === 'main' ? undefined : destination)
      if (!hasTab(tab.id))
        return false
      if (activate)
        revealTab(tab.id, targetGroup)
      return true
    },
    adoptDraft: store.adoptDraft,
    discardDraft: store.discardDraft,
    addBrowser,
    canOpenDirectory,
    canPreviewFile,
    closeTab: store.close,
    setTabPinned: store.setPinned,
    moveTab: store.move,
    discardConversation: (id: string) => store.discard(taskContextPanelScope(id)),
    hasTab,
    openBrowser,
    registerChildBrowser,
    registerAgentBrowser(source: ContextPanelSource) {
      const tab = agentBrowserTab(source)
      if (!hasTab(tab.id))
        store.put(tab, false)
    },
    openChanges,
    openDirectory,
    openFiles,
    locateFile,
    previewFile,
    openSpaceFile,
    openLinkedFile(target: FileTarget, root: string, tab: TaskContextTab, treeVisible: boolean, position?: TaskFilesContextTab['linkPosition']) {
      showFile(target, rootNameOf(root), contextTabSource(tab) ?? undefined, treeVisible, { scope: tab.scope, group: store.groupOf(tab.id), position })
    },
    openGrantedFile,
    openGrantedDirectory,
    openGrantedSourceFile,
    resolveSpaceFile: (target: FileTarget) => resolveSpaceFile(target)?.target ?? null,
    selectFile,
    mapFileDocuments,
    updateTreeView,
    flushTreeViews,
    openFileInTab,
    clearLinkPosition: (id: string) => store.update(tab => tab.kind === 'files' && tab.id === id && tab.linkPosition ? { ...tab, linkPosition: undefined } : tab),
    restoreTab,
    selectTab: store.select,
    getSource,
    closePanel: (source = getSource()) => {
      store.setOpen(store.selectionScope.value, false)
      const operation = ++openStateOperation
      expectedOpenState = false
      return control.close(source).finally(() => {
        if (operation === openStateOperation)
          expectedOpenState = null
      })
    },
    toggle: () => {
      clearExpectedOpenState()
      return control.toggle()
    },
  }
}
