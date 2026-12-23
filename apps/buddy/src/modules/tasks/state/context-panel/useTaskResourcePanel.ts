import type { DesktopBrowserApi, DesktopBrowserState } from '@buddy-electron/shared/desktopApi'
import type { ArtifactFileRoot, LocalArtifact } from '@buddy-shared/artifacts/artifactApi'
import type { BrowserPreferences } from '@buddy-shared/browser/browserPreferences'
import type { LocalChangeSetSummary } from '@buddy-shared/changes/changeApi'
import type { ContextPanelSource } from '@buddy-shared/context-panel/contextPanel'
import type { ExtensionFileOpeningSource } from '@buddy-shared/extensions/extensionFileOpening'
import type { FileOpeningProvider } from '@buddy-shared/files/fileOpening'
import type { TaskFile, TaskFileLink } from '@buddy-shared/files/taskFileApi'
import type { FileTarget } from '@buddy-shared/spaces/spaceFileApi'
import type { Ref } from 'vue'
import type { TaskContextTab, TaskFilesContextTab } from '../../model/context-panel/taskContextPanel'
import type { UseTaskContextPanelOptions } from './typing'
import type { PrepareContextMove } from './useContextPanelWindows'
import type { TerminalPanelPort } from './useTaskTerminalSessions'
import type { WebLinkOpenMode } from '@/shared/ui/markdown/fileLinkMenu'
import { INCOGNITO_TAB_PREFIX } from '@buddy-shared/browser/browserDesktopApi'
import { localFileLinkPath } from '@buddy-shared/files/fileLink'
import { resolveBuiltinFileOpening } from '@buddy-shared/files/fileOpening'
import { isAbsolutePath } from '@buddy-shared/runtime/apiValidation'
import { getActiveSpaceDirectories } from '@buddy-shared/spaces/spaceApi'
import { fileTargetSchema, isGrantFileTarget, sameFileRoot, sameFileTarget } from '@buddy-shared/spaces/spaceFileApi'
import { computed, onScopeDispose, readonly, shallowRef, watch, watchEffect } from 'vue'
import { documentLinkPath, documentLinkPosition, fileOpeningHandler, pathInsideGrant } from '@/modules/files'
import { BrowserGuestCatalog } from '@/platform/browser/BrowserGuestCatalog'
import { artifactFileTarget } from '../../model/artifacts/artifactFileTarget'
import { browserTaskId, snapshotBrowserTab } from '../../model/context-panel/browserTabRestore'
import { documentPaths, validDocumentPath } from '../../model/context-panel/fileDocuments'
import { browserTabId, contextTabSource } from '../../model/context-panel/taskContextPanel'
import { resolveChatArtifactTarget, resolveChatToolFileTarget } from '../../model/transcript/chatToolFileTarget'
import { useContextPanelWindows } from './useContextPanelWindows'
import { useTaskBrowserSessions } from './useTaskBrowserSessions'
import { useTaskContextPanel } from './useTaskContextPanel'
import { useTaskTerminalSessions } from './useTaskTerminalSessions'

export interface FileOpeningResource {
  name: string
  kind: 'file' | 'directory'
  source: ExtensionFileOpeningSource
  context?: ContextPanelSource
}

interface TaskResourcePanelOptions extends UseTaskContextPanelOptions {
  guestCatalog?: BrowserGuestCatalog
  browserTabTasks?: {
    title: (id: string) => string | null | undefined
    loadTitles: (ids: string[]) => Promise<ReadonlyMap<string, string | null>>
    revealTask: (id: string, signal: AbortSignal) => Promise<void>
    revealDraft: (id: string, signal: AbortSignal) => Promise<boolean>
  }
  terminal: TerminalPanelPort
  fileOpening?: {
    ensureReady: () => Promise<void>
    resolve: (name: string, location: 'standalone') => { provider: FileOpeningProvider | null, candidates?: FileOpeningProvider[] }
    open: (resource: FileOpeningResource, provider: FileOpeningProvider, current: () => boolean, signal: AbortSignal) => Promise<void>
  }
  files: { resolve: (input: TaskFileLink) => Promise<TaskFile> }
  onError: (error?: unknown) => void
  onInvalidFileLink: () => void
  // Where an output sits inside the directory it was written to; the file manager opens that directory as its root (Spec-044).
  artifactFileRoot?: (artifactId: string) => Promise<ArtifactFileRoot>
  autoCollapse: Readonly<Ref<boolean>>
  linkOpening: Readonly<Ref<BrowserPreferences['linkOpening']>>
  closeView?: (id: string) => Promise<boolean>
  closeFiles?: (tabId: string) => Promise<boolean>
  closeFileViews?: (tabId: string, paths: readonly string[], windowId: string, signal?: AbortSignal) => Promise<boolean>
  isFileDirty?: (target: FileTarget) => boolean
  revealOpenOfficeDocument?: (target: FileTarget, source?: ContextPanelSource) => boolean
  closeContextViews?: (tabIds: readonly string[], signal?: AbortSignal, windowId?: string) => Promise<boolean>
  // Confirms a cross-window move of file and view tabs, including the child views they own, before it commits (a moved iframe reloads).
  prepareContextMove?: PrepareContextMove
  browser: Pick<DesktopBrowserApi, 'setManualTabTask' | 'ensureSession' | 'close' | 'openArtifact' | 'openFile' | 'chooseHtml' | 'onStateChanged' | 'onChildTabOpened' | 'onDetachedPageClosed' | 'onGuestsChanged' | 'listGuests' | 'listDetachedSessions' | 'navigate'>
}

// Office files open in a document plugin tab beside the file manager, so the file manager keeps its tree for browsing.
const isOfficePath = (path: string) => /\.(?:docx|xlsx|pptx)$/i.test(path)

export function useTaskResourcePanel(options: TaskResourcePanelOptions) {
  let focusWindow: (id: string) => void = () => {}
  let canOpenInGroup: (tab: TaskContextTab, groupId: string) => boolean = () => true
  const taskContext = useTaskContextPanel({
    ...options,
    findBrowserTab,
    focusContextGroup: id => focusWindow(id),
    canOpenInGroup: (tab, groupId) => canOpenInGroup(tab, groupId),
  })
  const groupWindows = useContextPanelWindows(taskContext, closeGroup, options.onError, options.prepareContextMove)
  focusWindow = groupWindows.focusWindow
  canOpenInGroup = groupWindows.canOpenInGroup
  const terminals = useTaskTerminalSessions(options.terminal, taskContext)
  let activeTargetGroup = 'main'
  const groupOperations = new Map<string, number>()
  const fileSpacePickerOpen = shallowRef(false)
  const fileSpacePickerGroup = shallowRef('main')
  const filePickerSpaces = computed(() => {
    const entry = taskContext.fileEntry.value
    return entry?.kind === 'directory' ? taskContext.fileSpaces.value.filter(space => space.id === entry.spaceId) : taskContext.fileSpaces.value
  })
  watch(taskContext.groupIds, (ids) => {
    const live = new Set(ids)
    for (const id of groupOperations.keys()) {
      if (!live.has(id))
        groupOperations.delete(id)
    }
    if (fileSpacePickerOpen.value && fileSpacePickerGroup.value !== 'main' && !live.has(fileSpacePickerGroup.value)) {
      fileSpacePickerOpen.value = false
      fileSpacePickerGroup.value = 'main'
    }
  })
  function resolveTargetGroup(groupId?: string) {
    return groupId ?? activeTargetGroup
  }
  function runInGroup<T>(groupId: string, action: () => T): T {
    const previous = activeTargetGroup
    activeTargetGroup = groupId
    try {
      return action()
    }
    finally {
      activeTargetGroup = previous
    }
  }
  function setFileSpacePickerOpen(open: boolean) {
    fileSpacePickerOpen.value = open
    if (!open)
      fileSpacePickerGroup.value = 'main'
  }
  function requestFiles(groupId?: string) {
    const targetGroup = resolveTargetGroup(groupId)
    const entry = taskContext.fileEntry.value
    if (entry?.kind === 'space-picker' || (entry?.kind === 'directory' && getActiveSpaceDirectories(filePickerSpaces.value[0]).length > 1)) {
      fileSpacePickerGroup.value = targetGroup
      fileSpacePickerOpen.value = true
    }
    else if (entry?.kind === 'directory') {
      actInGroup(targetGroup, () => taskContext.openFiles(entry.spaceId, undefined, targetGroup))
    }
  }
  const closingTabs = new Map<string, Promise<boolean>>()
  let disposed = false
  const guestCatalog = options.guestCatalog ?? new BrowserGuestCatalog(options.browser)
  if (!options.guestCatalog)
    onScopeDispose(() => guestCatalog.dispose())
  const browserSessions = useTaskBrowserSessions({ ...options, guestCatalog, context: taskContext, closingTabs })
  const { browserStates, updateBrowserState, retainBrowserSession, ensureBrowserSession } = browserSessions
  function findBrowserTab(sessionId: string) {
    return Object.entries(browserStates.value).find(([, state]) => state.sessionId === sessionId)?.[0]
  }
  const activeBrowserState = computed(() => {
    const tab = taskContext.activeTab.value
    return tab?.kind === 'browser' ? browserStates.value[tab.id] ?? null : null
  })
  const operation = shallowRef(0)
  let interaction = 0
  watch(() => taskContext.activeTab.value?.id, (_, previous) => {
    operation.value += 1
    if (!previous || !closingTabs.has(previous) || taskContext.hasTab(previous))
      interaction += 1
  }, { flush: 'sync' })
  watch([options.activeConversationId, options.activeBranchId, options.activeDraftId], () => {
    operation.value += 1
    interaction += 1
  }, { flush: 'sync' })
  watch(taskContext.selectionScope, () => {
    operation.value += 1
    interaction += 1
  }, { flush: 'sync' })
  watch(taskContext.isOpen, (open) => {
    interaction += 1
    if (!open)
      operation.value += 1
  }, { flush: 'sync' })
  onScopeDispose(() => {
    disposed = true
    operation.value += 1
    interaction += 1
  })

  function act<T>(action: () => T): T {
    operation.value += 1
    interaction += 1
    return action()
  }

  function actInGroup<T>(groupId: string, action: () => T): T {
    if (groupId === 'main')
      return act(action)
    groupOperations.set(groupId, (groupOperations.get(groupId) ?? 0) + 1)
    return action()
  }

  function currentOperation() {
    const version = operation.value
    const activeTabId = taskContext.activeTab.value?.id
    return () => !disposed && version === operation.value
      && taskContext.activeTab.value?.id === activeTabId
  }

  function currentOperationFor(groupId: string) {
    if (groupId === 'main')
      return currentOperation()
    const version = groupOperations.get(groupId) ?? 0
    const activeTabId = taskContext.groupActiveTab(groupId)?.id
    return () => !disposed && taskContext.groupIds.value.includes(groupId)
      && (groupOperations.get(groupId) ?? 0) === version
      && taskContext.groupActiveTab(groupId)?.id === activeTabId
  }

  const closingDocuments = new Set<string>()
  // A slow view close must never replace a newer selection or a document edited in the meantime.
  const previews = new Map<string, { path: string, controller: AbortController, keep: boolean }>()
  onScopeDispose(() => {
    for (const request of previews.values()) request.controller.abort()
    previews.clear()
  })
  function keepDocument(tabId: string, path: string) {
    const pending = previews.get(tabId)
    if (pending?.path === path)
      pending.keep = true
    taskContext.keepDocument(tabId, path)
  }

  async function browseFile(tabId: string, path: string, position?: TaskFilesContextTab['linkPosition']) {
    const group = taskContext.groupOf(tabId)
    const tab = taskContext.groupActiveTab(group)
    if (disposed || tab?.id !== tabId || tab.kind !== 'files' || closingTabs.has(tabId) || closingDocuments.has(tabId) || !validDocumentPath(path))
      return
    const pending = previews.get(tabId)
    if (pending?.path === path && !pending.controller.signal.aborted && !position)
      return
    pending?.controller.abort()
    const previous = tab.previewPath
    const dirty = (item: string) => options.isFileDirty?.({ ...tab.target, path: item })
    if (documentPaths(tab).includes(path)) {
      taskContext.selectFile(tabId, path, position)
      return
    }
    const request = { path, controller: new AbortController(), keep: false }
    if (previous && !dirty(previous)) {
      previews.set(tabId, request)
      const stop = watch(() => taskContext.groupActiveTab(group), (current) => {
        if (current !== tab)
          request.controller.abort()
      }, { flush: 'sync' })
      try {
        const closed = await options.closeFileViews?.(tabId, [previous], group, request.controller.signal)
        if (closed === false || request.controller.signal.aborted || disposed || taskContext.groupActiveTab(group) !== tab)
          return
      }
      catch (error) {
        if (!request.controller.signal.aborted)
          options.onError(error)
        return
      }
      finally {
        stop()
        if (previews.get(tabId) === request)
          previews.delete(tabId)
      }
    }
    if (previous && dirty(previous))
      taskContext.keepDocument(tabId, previous)
    taskContext.previewDocumentInTab(tabId, path, position)
    if (request.keep || dirty(path))
      taskContext.keepDocument(tabId, path)
  }

  async function closeDocuments(tabId: string, paths: readonly string[]): Promise<boolean> {
    const tab = taskContext.allTabs.value.find(item => item.id === tabId)
    if (disposed || closingTabs.has(tabId) || closingDocuments.has(tabId) || tab?.kind !== 'files')
      return false
    const requested = new Set(paths)
    const removed = new Set(documentPaths(tab).filter(path => requested.has(path)))
    if (!removed.size)
      return false
    previews.get(tabId)?.controller.abort()
    closingDocuments.add(tabId)
    try {
      if (options.closeFileViews && !await options.closeFileViews(tabId, [...removed], taskContext.groupOf(tabId)))
        return false
      const current = taskContext.allTabs.value.find(item => item.id === tabId)
      if (disposed || current?.kind !== 'files' || !sameFileRoot(tab.target, current.target))
        return false
      taskContext.mapFileDocuments(tabId, path => removed.has(path) ? '' : path)
      return true
    }
    catch (error) {
      options.onError(error)
      return false
    }
    finally {
      closingDocuments.delete(tabId)
    }
  }

  function closeTab(tabId: string): Promise<boolean> {
    if (closingDocuments.has(tabId))
      return Promise.resolve(false)
    previews.get(tabId)?.controller.abort()
    const pending = closingTabs.get(tabId)
    if (pending)
      return pending
    const accepted = Promise.withResolvers<boolean>()
    closingTabs.set(tabId, accepted.promise)
    void closeResource(tabId).finally(() => closingTabs.delete(tabId)).then(accepted.resolve, accepted.reject)
    return accepted.promise
  }

  async function closeTabs(tabIds: readonly string[], groupId = 'main'): Promise<void> {
    const requested = new Set(tabIds)
    const targets = taskContext.groupTabs(groupId).filter(tab => requested.has(tab.id) && !tab.pinned)
    let cancelled = false
    const stop = watch(taskContext.selectionScope, () => cancelled = groupId === 'main', { flush: 'sync' })
    try {
      for (const target of targets) {
        if (disposed || cancelled)
          break
        const tab = taskContext.groupTabs(groupId).find(tab => tab.id === target.id)
        if (!tab || tab.pinned)
          continue
        if (!await closeTab(tab.id))
          break
      }
    }
    catch (error) {
      options.onError(error)
    }
    finally {
      stop()
    }
  }

  async function closeGroup(groupId: string, signal: AbortSignal): Promise<boolean> {
    const members = taskContext.groupTabs(groupId)
    if (!members.length) {
      if (!taskContext.groupIds.value.includes(groupId))
        return false
      taskContext.closeEmptyGroup(groupId)
      return true
    }
    if (members.some(tab => closingTabs.has(tab.id) || closingDocuments.has(tab.id)))
      return false
    const accepted = Promise.withResolvers<boolean>()
    for (const tab of members) closingTabs.set(tab.id, accepted.promise)
    const changed = new AbortController()
    const guard = AbortSignal.any([signal, changed.signal])
    const stop = watch(() => taskContext.groupTabs(groupId), (current) => {
      if (current.length !== members.length || current.some((tab, i) => tab !== members[i]))
        changed.abort()
    }, { flush: 'sync' })
    let closed = false
    try {
      if (!await terminals.confirmTabs(members, groupId) || disposed || guard.aborted)
        return false
      if (!await closeViews(members, guard, groupId) || signal.aborted)
        return false
      // Closing a workbench view also removes its projected tab during the commit.
      stop()
      const results = await Promise.all(members.filter(tab => taskContext.groupOf(tab.id) === groupId).map(tab => closeResource(tab.id, true)))
      closed = results.every(Boolean) && !taskContext.groupTabs(groupId).length
      if (!closed)
        options.onError()
      return closed
    }
    catch (error) {
      options.onError(error)
      return false
    }
    finally {
      stop()
      for (const tab of members) closingTabs.delete(tab.id)
      accepted.resolve(closed)
    }
  }

  async function closeViews(tabs: readonly TaskContextTab[], signal?: AbortSignal, windowId?: string) {
    const views = tabs.filter(tab => tab.kind === 'files' || tab.kind === 'view')
    if (!views.length)
      return true
    if (options.closeContextViews)
      return options.closeContextViews(views.map(tab => tab.id), signal, windowId)
    for (const tab of views) {
      if (signal?.aborted)
        return false
      const closed = tab.kind === 'files' ? await options.closeFiles?.(tab.id) : await options.closeView?.(tab.viewId)
      if (closed === false)
        return false
    }
    return true
  }

  async function closeResource(tabId: string, prepared = false): Promise<boolean> {
    const tab = taskContext.allTabs.value.find(item => item.id === tabId)
    if (!tab)
      return false
    const closingScope = taskContext.selectionScope.value
    const closingSource = contextTabSource(tab) ?? taskContext.getSource()
    const wasVisible = taskContext.tabs.value.some(item => item.id === tabId)
    operation.value += 1
    const version = ++interaction
    const group = taskContext.groupOf(tabId)
    const windowId = group === 'main' ? undefined : group
    if (!prepared && !await closeViews([tab], undefined, windowId))
      return false
    if (tab.kind === 'browser' && !await browserSessions.close(tab))
      return false
    if (tab.kind === 'terminal' && ((!prepared && !await terminals.confirmTabs([tab], windowId)) || !await terminals.release(tab)))
      return false
    const current = taskContext.allTabs.value.find(item => item.id === tabId)
    if (current && current !== tab && tab.kind !== 'terminal')
      return true
    operation.value += 1
    taskContext.closeTab(tabId)
    if (options.autoCollapse.value && wasVisible && !disposed && interaction === version
      && taskContext.selectionScope.value === closingScope && !taskContext.tabs.value.length) {
      await taskContext.closePanel(closingSource)
    }
    return true
  }

  function findArtifact(id: string) {
    return options.runOutputs.value.flatMap(output => output.artifacts).find(item => item.artifactId === id)
  }

  async function locateArtifact(artifact: LocalArtifact): Promise<void> {
    operation.value += 1
    const isCurrent = currentOperation()
    const source = { conversationId: artifact.conversationId, runId: artifact.runId }
    const target = artifact.conversationId === options.activeConversationId.value
      ? artifactFileTarget(options.activeSpace?.value ?? null, artifact.path)
      : null
    if (target) {
      act(() => taskContext.locateFile(target, artifact.kind, source))
      return
    }
    if (!options.artifactFileRoot)
      throw new Error('ARTIFACT_FILE_TARGET_UNAVAILABLE')
    const located = await options.artifactFileRoot(artifact.artifactId)
    if (isCurrent())
      act(() => taskContext.locateFile({ conversationId: located.conversationId, root: located.root, path: located.path }, located.kind, source))
  }

  // Files and folders in the active task space use its space-file target; everything else uses the authorized directory root.
  function openInTaskSpace(conversationId: string, path: string, kind: 'file' | 'directory', source?: ContextPanelSource): boolean {
    if (conversationId !== options.activeConversationId.value)
      return false
    if (kind === 'directory' && taskContext.canOpenDirectory(path)) {
      act(() => taskContext.openDirectory(path, source))
      return true
    }
    if (kind === 'file' && taskContext.canPreviewFile(path)) {
      act(() => {
        const target = resolveChatToolFileTarget(options.activeSpace?.value ?? null, path)
        if (!target || !options.revealOpenOfficeDocument?.(target, source))
          taskContext.previewFile(path, source, !!target && isOfficePath(target.path))
      })
      return true
    }
    return false
  }

  function openArtifactInTaskSpace(artifact: LocalArtifact): boolean {
    return openInTaskSpace(artifact.conversationId, artifact.path, artifact.kind, { conversationId: artifact.conversationId, runId: artifact.runId })
  }

  // An output outside the task's space (a granted folder, the task's own workspace, another task's space) opens in a tab rooted at the directory it was written to.
  async function openInGrantedDirectory(artifact: LocalArtifact, current: () => boolean): Promise<boolean> {
    if (!options.artifactFileRoot)
      return false
    let located: ArtifactFileRoot
    try {
      located = await options.artifactFileRoot(artifact.artifactId)
    }
    catch (error) {
      // The output is not reachable any more (authorization revoked, task deleted, file moved): say so instead of falling back to a weaker preview.
      if (current())
        options.onError(error)
      return true
    }
    if (!current())
      return true
    const source = { conversationId: artifact.conversationId, runId: artifact.runId }
    if (located.kind === 'directory') {
      act(() => taskContext.openGrantedDirectory({ conversationId: located.conversationId, root: located.root, path: located.path }, source))
      return true
    }
    const target = { conversationId: located.conversationId, root: located.root, path: located.path }
    act(() => {
      if (!options.revealOpenOfficeDocument?.(target, source))
        taskContext.openGrantedFile(target, source, isOfficePath(target.path))
    })
    return true
  }

  // Where a quote's "locate source" opens its file: the route an output card takes (Spec-043). Null when no file manager tab can show it.
  function openQuoteSourceFile(target: FileTarget): { target: FileTarget, tabId: string, viewId?: string } | null {
    if (isGrantFileTarget(target)) {
      return act(() => {
        if (isOfficePath(target.path) && options.revealOpenOfficeDocument?.(target)) {
          const tab = taskContext.activeTab.value
          return tab?.kind === 'view' ? { target, tabId: tab.id, viewId: tab.viewId } : null
        }
        return taskContext.openGrantedSourceFile(target, isOfficePath(target.path))
      })
    }
    const current = taskContext.resolveSpaceFile(target)
    if (!current)
      return null
    return act(() => {
      if (isOfficePath(current.path) && options.revealOpenOfficeDocument?.(current)) {
        const tab = taskContext.activeTab.value
        return tab?.kind === 'view' ? { target: current, tabId: tab.id, viewId: tab.viewId } : null
      }
      return taskContext.openSpaceFile(current, isOfficePath(current.path))
    })
  }

  // Browser and explicit extension providers keep their own openers. Built-in readers and ordinary files go through the file manager.
  function usesFileManager(provider: FileOpeningProvider | null, providerId?: string) {
    return provider?.renderer !== 'browser' && !(provider?.renderer === 'extension' && (providerId || !provider.implicit))
  }

  async function resolveFileManagerOpening(name: string, kind: 'file' | 'directory', providerId: string | undefined, current: () => boolean): Promise<'file-manager' | 'resource' | 'abort'> {
    try {
      await options.fileOpening?.ensureReady()
    }
    catch (error) {
      if (current())
        options.onError(error)
      return 'abort'
    }
    if (!current())
      return 'abort'
    const opening = kind === 'file'
      ? options.fileOpening?.resolve(name, 'standalone') ?? resolveBuiltinFileOpening(name, 'standalone')
      : null
    const provider = providerId ? opening?.candidates?.find(candidate => candidate.id === providerId) ?? null : opening?.provider ?? null
    // An unknown provider is reported by openResource, which preserves the existing FILE_OPENER_UNAVAILABLE error.
    if (providerId && !provider)
      return 'resource'
    return usesFileManager(provider, providerId) ? 'file-manager' : 'resource'
  }

  async function openInFileManager(artifact: LocalArtifact, providerId?: string): Promise<boolean> {
    operation.value += 1
    const requestCurrent = currentOperation()
    const destination = await resolveFileManagerOpening(artifact.name, artifact.kind, providerId, requestCurrent)
    if (destination === 'abort')
      return true
    if (destination === 'resource')
      return false
    return openArtifactInTaskSpace(artifact) || await openInGrantedDirectory(artifact, requestCurrent)
  }

  async function openArtifact(target: string | LocalArtifact, providerId?: string): Promise<void> {
    const artifact = typeof target === 'string'
      ? findArtifact(target)
      : target
    if (!artifact) {
      options.onError()
      return
    }
    if (await openInFileManager(artifact, providerId))
      return
    // What is left is a browser or plugin opening, which openResource runs; a plain document has nowhere else to go.
    await openResource({ name: artifact.name, kind: artifact.kind, source: { kind: 'artifact', artifactId: artifact.artifactId }, context: { conversationId: artifact.conversationId, runId: artifact.runId } }, () => {
      throw new Error('FILE_OPENER_UNAVAILABLE')
    }, providerId)
  }

  async function openResource(
    resource: FileOpeningResource,
    document: (provider: FileOpeningProvider | null, current: () => boolean, signal: AbortSignal) => void | Promise<void>,
    providerId?: string,
    link?: { group: string, current: () => boolean, browser: () => Promise<void> },
  ) {
    const group = link?.group ?? 'main'
    if (!link)
      operation.value += 1
    const current = link ? actInGroup(group, () => currentOperationFor(group)) : currentOperation()
    const isCurrent = () => current() && (!link || link.current())
    const cancellation = new AbortController()
    const stop = watchEffect(() => {
      if (!isCurrent())
        cancellation.abort()
    }, { flush: 'sync' })
    try {
      await options.fileOpening?.ensureReady()
      if (!isCurrent())
        return
      const opening = options.fileOpening?.resolve(resource.name, 'standalone') ?? resolveBuiltinFileOpening(resource.name, 'standalone')
      const provider = resource.kind === 'directory'
        ? null
        : providerId
          ? opening.candidates?.find(candidate => candidate.id === providerId) ?? null
          : opening.provider
      if (providerId && !provider)
        throw new Error('FILE_OPENER_UNAVAILABLE')
      const handler = fileOpeningHandler(provider)
      const actions = {
        document: () => document(provider, isCurrent, cancellation.signal),
        browser: async () => {
          if (link)
            return link.browser()
          const conversationId = resource.source.kind === 'task' ? resource.source.target.conversationId : resource.context?.conversationId
          if (!conversationId)
            throw new Error('FILE_OPENER_UNAVAILABLE')
          const source = resource.source
          if (source.kind === 'artifact')
            await openInTaskBrowser(conversationId, resource.context, id => browserSessions.openLocal(id, { kind: 'artifact', artifactId: source.artifactId }))
          else if (source.kind === 'task')
            await openInTaskBrowser(conversationId, resource.context, id => browserSessions.openLocal(id, { kind: 'file', target: source.target }))
        },
        extension: async () => {
          if (!provider || !options.fileOpening)
            throw new Error('FILE_OPENER_UNAVAILABLE')
          await options.fileOpening.open(resource, provider, isCurrent, cancellation.signal)
        },
      }
      if (handler && !(link && usesFileManager(provider, providerId)))
        await handler.open(actions)
      else
        await actions.document()
    }
    catch (error) {
      if (isCurrent())
        options.onError(error)
    }
    finally {
      stop()
    }
  }

  async function openBrowserAddressFile(sessionId: string, path: string) {
    const id = findBrowserTab(sessionId)
    const tab = taskContext.allTabs.value.find(tab => tab.id === id)
    if (tab?.kind !== 'browser' || browserStates.value[tab.id]?.owner)
      throw new Error('BROWSER_PERMISSION_DENIED')
    const conversationId = browserTaskId(tab)
    if (!conversationId) {
      const state = await options.browser.chooseHtml(sessionId, path)
      if (state)
        browserSessions.rememberLocal(state, { kind: 'selection', path })
      return !!state
    }
    const href = path.split('/').map(part => encodeURIComponent(part)).join('/')
    const file = await options.files.resolve({ conversationId, href })
    if (disposed || closingTabs.has(tab.id) || browserStates.value[tab.id]?.sessionId !== sessionId)
      return false
    if (!tab.conversationId)
      await options.browser.setManualTabTask(sessionId, conversationId)
    await browserSessions.openLocal(sessionId, { kind: 'file', target: file.target })
    return true
  }

  async function openInTaskBrowser(
    conversationId: string,
    source: ContextPanelSource | undefined,
    navigate: (sessionId: string) => Promise<DesktopBrowserState>,
    newTab = false,
  ) {
    operation.value += 1
    let isCurrent = currentOperation()
    function select(key?: string) {
      act(() => taskContext.openBrowser(source, key, undefined, conversationId))
      isCurrent = currentOperation()
    }
    try {
      let key = newTab ? crypto.randomUUID() : undefined
      const existing = !newTab && taskContext.hasTab(browserTabId(conversationId))
      if (!existing)
        select(key)
      let state = await ensureBrowserSession(conversationId, key, false)
      retainBrowserSession(state, key)
      if (!isCurrent())
        return
      if (!key) {
        const detached = await options.browser.listDetachedSessions()
        if (!isCurrent())
          return
        if (detached.includes(state.sessionId) || taskContext.groupOf(browserTabId(conversationId)) !== 'main') {
          key = crypto.randomUUID()
          select(key)
          state = await ensureBrowserSession(conversationId, key, false)
          retainBrowserSession(state, key)
          if (!isCurrent())
            return
        }
        else if (existing) {
          select()
        }
      }
      const next = await navigate(state.sessionId)
      if (isCurrent())
        updateBrowserState(next)
    }
    catch (error) {
      if (isCurrent())
        options.onError(error)
    }
  }

  async function openWebLink(
    url: string,
    source?: ContextPanelSource,
    mode: WebLinkOpenMode = 'default',
  ): Promise<void> {
    if (!/^https?:\/\//i.test(url))
      return
    const target = mode === 'default' ? options.linkOpening.value : mode
    if (target === 'system') {
      window.open(url, '_blank', 'noopener,noreferrer')
      return
    }
    const conversationId = source?.conversationId ?? options.activeConversationId.value
    if (!conversationId)
      return
    await openInTaskBrowser(conversationId, source, id => options.browser.navigate(id, url), target === 'in-app-new-tab')
  }

  function fileArtifact(path: string, source?: ContextPanelSource) {
    const conversationId = source?.conversationId ?? options.activeConversationId.value
    return resolveChatArtifactTarget(options.runOutputs.value.flatMap(output => output.artifacts)
      .filter(artifact => artifact.conversationId === conversationId), path)
  }

  function canPreviewFile(path: string) {
    return Boolean(options.activeConversationId.value && localFileLinkPath(path))
  }

  function documentRoot(target: FileTarget) {
    if (isGrantFileTarget(target))
      return target.root
    const space = taskContext.fileSpaces.value.find(space => space.id === target.spaceId)
    return getActiveSpaceDirectories(space).find(directory => directory.id === target.directoryId && directory.revision === target.revision)?.canonicalRoot
  }

  async function openLinkedHtml(tab: TaskContextTab, target: FileTarget, root: string) {
    const source = contextTabSource(tab) ?? undefined
    const conversationId = isGrantFileTarget(target) ? target.conversationId : source?.conversationId ?? (tab.scope.startsWith('task:') ? tab.scope.slice(5) : null)
    const path = `${root.replaceAll('\\', '/').replace(/\/$/, '')}/${target.path}`
    if (conversationId) {
      return openInTaskBrowser(conversationId, source, id => browserSessions.openLocal(id, { kind: 'file', target: { conversationId, path } }))
    }
    // An independent space has no task grant. Keep the browser's native file confirmation.
    const group = taskContext.groupOf(tab.id)
    const browser = actInGroup(group, () => taskContext.addBrowser(group))
    const current = currentOperationFor(group)
    const restoreSource = async () => {
      if (!current() || taskContext.groupActiveTab(group)?.id !== browser.id)
        return
      if (taskContext.hasTab(tab.id) && taskContext.groupOf(tab.id) === group)
        taskContext.selectTab(tab.id)
      await closeTab(browser.id)
    }
    try {
      const state = await ensureBrowserSession(null, browser.browserKey, false)
      retainBrowserSession(state, browser.browserKey)
      if (!current() || taskContext.groupActiveTab(group)?.id !== browser.id)
        return
      const opened = await openBrowserAddressFile(state.sessionId, path)
      if (!opened)
        await restoreSource()
    }
    catch (error) {
      if (current()) {
        options.onError(error)
        await restoreSource()
      }
    }
  }

  async function openDocumentLink(tabId: string, document: FileTarget, href: string) {
    const group = taskContext.groupOf(tabId)
    const tab = taskContext.groupActiveTab(group)
    if (disposed || tab?.id !== tabId || closingTabs.has(tabId) || !href || /^[#?]/.test(href))
      return
    if (tab.kind === 'files' ? !sameFileTarget(tab.target, document) : tab.kind !== 'view')
      return
    const path = documentLinkPath(document.path, href)
    if (!path)
      return options.onInvalidFileLink()
    let target: FileTarget | null = { ...document, path }
    if (isAbsolutePath(path)) {
      if (isGrantFileTarget(document)) {
        const relative = pathInsideGrant(document.root, path)
        target = relative ? { ...document, path: relative } : null
      }
      else {
        const space = taskContext.fileSpaces.value.find(space => space.id === document.spaceId)
        target = artifactFileTarget(space ?? null, path)
      }
    }
    if (!target?.path || !fileTargetSchema.safeParse(target).success)
      return options.onInvalidFileLink()
    const root = documentRoot(target)
    if (!root)
      return options.onInvalidFileLink()
    if (tab.kind === 'files')
      keepDocument(tabId, document.path)
    const owner = taskContext.groupActiveTab(group)
    const source = contextTabSource(tab) ?? undefined
    const file = target
    const name = file.path.split('/').at(-1)!
    return openResource({ name, kind: 'file', source: { kind: 'space', target: file }, context: source }, () => {
      if (options.revealOpenOfficeDocument?.(file, source))
        return
      const position = documentLinkPosition(href)
      if (tab.kind === 'files' && sameFileRoot(tab.target, file) && !isOfficePath(file.path)) {
        keepDocument(tab.id, file.path)
        taskContext.selectFile(tab.id, file.path, position)
      }
      else {
        taskContext.openLinkedFile(file, root, tab, isOfficePath(file.path), position)
      }
    }, undefined, {
      group,
      current: () => !closingTabs.has(tabId) && taskContext.groupActiveTab(group) === owner && documentRoot(file) === root,
      browser: () => openLinkedHtml(tab, file, root),
    })
  }

  async function previewFile(path: string, source?: ContextPanelSource, providerId?: string) {
    const artifact = fileArtifact(path, source)
    if (artifact) {
      await openArtifact(artifact, providerId)
      return
    }
    const conversationId = source?.conversationId ?? options.activeConversationId.value
    if (!conversationId) {
      options.onError()
      return
    }
    const context = source ?? (options.activeRunId.value ? { conversationId, runId: options.activeRunId.value } : undefined)
    operation.value += 1
    const isCurrent = currentOperation()
    try {
      const file = await options.files.resolve({ conversationId, href: path })
      if (!isCurrent())
        return
      const destination = await resolveFileManagerOpening(file.name, file.kind, providerId, isCurrent)
      if (destination === 'abort')
        return
      if (destination === 'file-manager') {
        if (openInTaskSpace(file.target.conversationId, file.target.path, file.kind, context))
          return
        const target = { conversationId: file.target.conversationId, root: file.root, path: file.relativePath }
        act(() => {
          if (file.kind === 'directory')
            taskContext.openGrantedDirectory(target, context)
          else if (!options.revealOpenOfficeDocument?.(target, context))
            taskContext.openGrantedFile(target, context, isOfficePath(target.path))
        })
        return
      }
      await openResource({ name: file.name, kind: file.kind, source: { kind: 'task', target: file.target }, context }, () => {
        throw new Error('FILE_OPENER_UNAVAILABLE')
      }, providerId)
    }
    catch (error) {
      if (isCurrent())
        options.onError(error)
    }
  }

  return {
    ...taskContext,
    ...groupWindows,
    browseFile,
    keepDocument,
    snapshot: () => taskContext.snapshot(tab => snapshotBrowserTab(tab, browserStates.value[tab.id])),
    openBrowserAddressFile,
    activeBrowserState,
    browserTabTasks: options.browserTabTasks,
    browserGuestSnapshot: guestCatalog.snapshot,
    browserStates: readonly(browserStates),
    fileSpacePickerOpen: readonly(fileSpacePickerOpen),
    fileSpacePickerGroup: readonly(fileSpacePickerGroup),
    setFileSpacePickerOpen,
    filePickerSpaces,
    requestFiles,
    runInGroup,
    updateBrowserState,
    retainBrowserSession,
    ensureBrowserSession,
    async addIncognitoTab(sourceId: string, currentUrl = false) {
      const key = INCOGNITO_TAB_PREFIX + crypto.randomUUID()
      const source = browserStates.value[sourceId]
      const url = currentUrl && source?.profileMode === 'default' ? URL.parse(source.url) : null
      if (currentUrl && (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password))
        return
      if (!actInGroup(taskContext.groupOf(sourceId), () => taskContext.registerChildBrowser(sourceId, key, false)) || !url)
        return
      try {
        const state = await ensureBrowserSession(null, key, false)
        retainBrowserSession(state, key)
        if (state.profileMode === 'incognito' && !disposed && taskContext.hasTab(browserTabId(null, key)))
          updateBrowserState(await options.browser.navigate(state.sessionId, url.href))
      }
      catch (error) {
        options.onError(error)
      }
    },
    addBrowser: (groupId?: string) => {
      const target = resolveTargetGroup(groupId)
      return actInGroup(target, () => taskContext.addBrowser(target))
    },
    terminalApi: options.terminal.api,
    addTerminal: (groupId?: string) => {
      const target = resolveTargetGroup(groupId)
      return actInGroup(target, () => terminals.create(options.scopeSpaceIds.value.get(taskContext.scope.value) ?? null, currentOperationFor(target), target))
    },
    confirmTerminalDiscard: terminals.confirmDiscard,
    adoptDraft(id: string, conversationId: string) {
      terminals.adoptDraft(id, conversationId)
      taskContext.adoptDraft(id, conversationId)
    },
    openFiles: (spaceId: string, directoryId?: string, groupId?: string) => {
      const target = resolveTargetGroup(groupId)
      return actInGroup(target, () => taskContext.openFiles(spaceId, directoryId, target))
    },
    locateFile: (...args: Parameters<typeof taskContext.locateFile>) => act(() => taskContext.locateFile(...args)),
    openWebLink,
    canPreviewFile,
    previewFile,
    openDocumentLink,
    openQuoteSourceFile,
    closeTab,
    closeDocuments,
    closeTabs,
    pendingTabClose: (tabId: string) => closingTabs.get(tabId),
    discardDraft: (id: string) => {
      operation.value += 1
      interaction += 1
      const removed = taskContext.discardDraft(id)
      const removedIds = new Set(removed.map(tab => tab.id))
      const releaseTerminals = terminals.discard(`draft:${id}`, removed)
      const releaseBrowsers = browserSessions.detachTabs(removedIds)
      return async () => {
        await Promise.all([releaseTerminals(), releaseBrowsers()])
      }
    },
    discardConversation: (id: string) => act(() => {
      const removed = taskContext.discardConversation(id)
      const removedIds = new Set(removed.map(tab => tab.id))
      void terminals.discard(`task:${id}`, removed)().catch(options.terminal.onError)
      browserSessions.discardConversation(id, removedIds)
    }),
    findArtifact,
    locateArtifact,
    fileArtifact,
    onFileError: options.onError,
    openArtifact,
    openBrowser: () => act(taskContext.openBrowser),
    openChanges: (target?: string | LocalChangeSetSummary, source?: ContextPanelSource, branchId?: string | null, groupId?: string) => {
      const destination = resolveTargetGroup(groupId)
      return actInGroup(destination, () => taskContext.openChanges(target, source, branchId, destination))
    },
    openView: (viewId: string, label: string, source?: ContextPanelSource, dirty?: boolean, groupId?: string) => {
      const destination = resolveTargetGroup(groupId)
      return actInGroup(destination, () => taskContext.openView(viewId, label, source, dirty, destination))
    },
    selectTab: (id: string) => {
      const group = taskContext.groupOf(id)
      return actInGroup(group, () => taskContext.selectTab(id))
    },
    toggle: () => act(taskContext.toggle),
  }
}

export type TaskResourcePanel = ReturnType<typeof useTaskResourcePanel>
