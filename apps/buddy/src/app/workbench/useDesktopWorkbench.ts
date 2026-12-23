import type { LexoraDesktopApi } from '@buddy-electron/shared/desktopApi'
import type { BuddyCatalog } from '@buddy-shared/buddies/buddyApi'
import type { ContextPanelSource } from '@buddy-shared/context-panel/contextPanel'
import type { BuddyUserContentV1 } from '@buddy-shared/conversation/buddyUserContent'
import type { ClosePreparation } from '@buddy-shared/lifecycle/closePreparation'
import type { ApplicationEvents } from '@buddy-shared/observability/ApplicationEvents'
import type { FileTarget } from '@buddy-shared/spaces/spaceFileApi'
import type { ReadonlyJsonObject } from '@buddy-shared/workbench/workbenchState'
import type { Ref } from 'vue'
import type { Router } from 'vue-router'
import type { DesktopStores } from '../bootstrap/useDesktopAppState'
import type { useProvideFileOpening } from '@/modules/files'
import type { TaskIndexController } from '@/modules/tasks'
import type { TaskResourcePanel } from '@/modules/tasks/contracts'
import type { ChatReadingPositions } from '@/modules/tasks/ui'
import type { SelectionReferenceNavigate } from '@/shared/ui/selection/workbenchSelectionReferences'
import type { CommandContext, DropPosition, ResourceRef, SplitDirection, WorkbenchView } from '@/workbench/common/workbench'
import type { ViewCloseDecision } from '@/workbench/services/WorkbenchController'
import { contentWindowPlacementSchema } from '@buddy-electron/shared/contentWindowPlacement'
import { buddyUserContentToText, getBuddyUserContentResourceIds } from '@buddy-shared/conversation/buddyUserContent'
import { implicitFileHandlerId } from '@buddy-shared/extensions/extensionFileOpening'
import { resolveBuiltinFileOpening } from '@buddy-shared/files/fileOpening'
import { parseLocalChatPublicError } from '@buddy-shared/runtime/localChatError'
import { isSkillAvailable } from '@buddy-shared/skills/skillApi'
import { fileChangeAffects, fileChangeKey, fileTargetKey, readFileTarget, requireFileTarget } from '@buddy-shared/spaces/spaceFileApi'
import { computed, onScopeDispose, provide, shallowReactive, shallowRef } from 'vue'
import { translateBuddy } from '@/i18n/buddyI18n'
import { fileOpeningHandler } from '@/modules/files'
import { taskWindowActionsKey, useTaskCapability } from '@/modules/tasks'
import { contentWindows } from '@/platform/desktop/contentWindows'
import { desktopRouteLocations } from '@/shared/navigation/desktopRoutes'
import { TextEditorPool } from '@/workbench/browser/TextEditorPool'
import { TextModelPool } from '@/workbench/browser/TextModelPool'
import { ViewRendererRegistry } from '@/workbench/browser/ViewRendererRegistry'
import { workbenchWindowTargetKey } from '@/workbench/browser/workbenchWindowTarget'
import { panes, resourceKey } from '@/workbench/common/workbench'
import { workbenchLabels } from '@/workbench/common/workbenchLabels'
import { ContributionRegistry } from '@/workbench/services/ContributionRegistry'
import { WorkbenchController } from '@/workbench/services/WorkbenchController'
import { WorkbenchPersistence } from '@/workbench/services/WorkbenchPersistence'
import { WorkingCopyService } from '@/workbench/services/WorkingCopyService'
import { ActiveTaskProjection } from './ActiveTaskProjection'
import { ContextTabProjection } from './ContextTabProjection'
import { createDesktopSelectionReferences } from './createDesktopSelectionReferences'
import { DocumentSelections } from './DocumentSelections'
import { ExtensionDocumentRouter } from './extensionDocuments'
import { absolute, contains, FileOperationService } from './FileOperationService'
import { INITIAL_DRAFT_DEFERRED_KEY, runInitialDraftSettlement } from './initialDraftDeferral'
import { createQuoteSourceOpener } from './openQuoteSourceFile'
import { createFileClosePreparation } from './prepareFileClose'
import { registerDesktopContributions } from './registerDesktopContributions'
import { restoreTaskInputViews } from './restoreTaskInputViews'
import { revealOpenOfficeDocument } from './revealOpenOfficeDocument'
import { draftResource, parseTaskResource, resolveTaskResource, taskResource } from './taskResource'
import { TaskWindows } from './TaskWindows'
import { TaskWorkspacePool } from './TaskWorkspacePool'
import { useTaskInputLifecycle } from './useTaskInputLifecycle'
import { useTaskNavigation } from './useTaskNavigation'
import { useWorkbenchDialogs } from './useWorkbenchDialogs'
import { WorkbenchDiagnostics } from './WorkbenchDiagnostics'
import { WorkbenchResourceLifetime } from './WorkbenchResourceLifetime'
import { WorkingCopyAutoSave } from './WorkingCopyAutoSave'

export function useDesktopWorkbench(options: { beforeExtensionClose?: (viewId: string, signal?: AbortSignal) => Promise<ClosePreparation | false>, fileOpening?: ReturnType<typeof useProvideFileOpening>, buddyCatalog?: Readonly<Ref<BuddyCatalog | null>>, api: LexoraDesktopApi, events: ApplicationEvents, stores: DesktopStores, taskIndex: TaskIndexController, router: Router, resources: () => TaskResourcePanel, onError: (error: unknown) => void }) {
  const { api, stores, router } = options
  const language = stores.applicationSettings.language
  const presentation = computed(() => workbenchLabels(language.value))
  const labels = () => presentation.value
  const dialogs = useWorkbenchDialogs(language)
  const readingPositions: ChatReadingPositions = new Map()
  const backupError = shallowRef(false)
  const fileToolbarTargets = shallowReactive(new Map<string, HTMLElement>())
  const openingFiles = new Map<string, { tabId?: string, result: Promise<string | null | undefined> }>()
  const documents = new ExtensionDocumentRouter(api.extensions, options.fileOpening)
  const copies = new WorkingCopyService({
    read: resource => api.localChat.spaces.readDocument(requireFileTarget(resource.data)),
    save: (resource, document, operationId) => api.localChat.spaces.saveDocument({ ...requireFileTarget(resource.data), ...document, operationId }),
  })
  const controller = new WorkbenchController(new ContributionRegistry(), beforeClose)
  if (api.contentWindows) {
    const placements = (): ReadonlyJsonObject => {
      const stored = controller.layout.auxiliary.windowBounds
      return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as ReadonlyJsonObject : {}
    }
    onScopeDispose(contentWindows.bindHost(api.contentWindows, {
      read: id => contentWindowPlacementSchema.safeParse(placements()[id]).data,
      write(id, bounds) {
        if (!bounds && controller.windowRoot(id))
          return
        const next = { ...placements() }
        if (bounds)
          next[id] = { ...bounds }
        else
          delete next[id]
        controller.setAuxiliary('windowBounds', next)
      },
    }, options.onError))
  }
  const title = (resource: ResourceRef) => options.taskIndex.index.tasks.value.find(task => task.id === resource.id)?.title ?? labels().newTask
  const taskWindows = new TaskWindows(controller, contentWindows, resource => resolveTaskResource(controller, resource), title)
  const diagnostics = new WorkbenchDiagnostics({ controller, copies, events: options.events })
  const models = new TextModelPool(copies)
  const editors = new TextEditorPool()
  const renderers = new ViewRendererRegistry()
  registerDesktopContributions(controller, renderers, copies, () => language.value)
  const persistence = new WorkbenchPersistence(api.workbench, controller, copies, error => backupError.value = error !== null)
  const autoSave = new WorkingCopyAutoSave(copies, controller.configuration)
  const pool: TaskWorkspacePool = new TaskWorkspacePool({
    conversations: api.localChat.conversations,
    index: { applyConversation: options.taskIndex.data.applyConversation },
    onDraftCommitted: (draftId, id) => options.resources().adoptDraft(draftId, id),
    createTask: initial => useTaskCapability({
      ...initial,
      buddyCatalog: options.buddyCatalog,
      api,
      index: options.taskIndex,
      applicationSettings: stores.applicationSettings,
      modelProviders: stores.modelProviders,
      runtimeSupervisor: stores.runtimeSupervisor,
      openBranch: async (id, branchId, target): Promise<boolean> => {
        const views = Object.values(controller.layout.views).filter(view => view.location === 'main' && view.resource.scheme === 'task' && view.resource.id === id)
        const source = views.find(view => view.resource.data.branchId === target.sourceBranchId)
          ?? views.find(view => pool.peek(view.resource)?.workspace.session.activeBranchId.value === target.sourceBranchId)
          ?? (views.length === 1 ? views[0] : undefined)
        const pane = source && controller.owner(source.id)
        const sourceWindow = source && taskWindows.windowId(source.id)
        if (!source || !pane || (!sourceWindow && router.currentRoute.value.path !== '/tasks') || controller.navigation.entries.has(pane.id))
          return false
        const canvas = source.state.viewMode === 'canvas'
        await openTask(id, { branchId, paneId: pane.id, ...(canvas ? { state: { viewMode: 'canvas' } } : {}), ...(target.beside ? { direction: 'right' as const } : {}) })
        if (sourceWindow && controller.context.pane && controller.windowOfPane(controller.context.pane.id) === 'main')
          contentWindows.focus('main')
        const resource = taskResource(id, branchId)
        const task = pool.peek(resource)
        const selected = controller.context.view
        if (!task || !selected || resourceKey(selected.resource) !== resourceKey(resource))
          return false
        if (canvas && selected.state.viewMode !== 'canvas')
          controller.updateView(selected.id, { state: { ...selected.state, viewMode: 'canvas' } })
        if (!target.editMessageId)
          return true
        await task.initialize('interactive')
        return controller.context.view?.id === selected.id && pool.peek(resource) === task && task.workspace.restoration.state.value === 'ready'
          && task.workspace.execution.editUserMessage(target.editMessageId)
      },
    }),
  }, (previous, task, resource) => {
    for (const view of Object.values(controller.layout.views)) {
      if (resourceKey(view.resource) === resourceKey(previous))
        controller.adoptMainResource(view.id, resource, task.session.currentTitle.value)
    }
    if (previous.scheme === 'draft')
      void options.taskIndex.index.refresh()
  }, () => persistence.flush())
  const inputs = useTaskInputLifecycle({
    api,
    controller,
    persistence,
    pool,
    resources: options.resources,
    onError: options.onError,
  })
  const deletedTasks = new Set<string>()
  const initialized = shallowRef(false)
  const documentSelections = new DocumentSelections()
  const activity = new ActiveTaskProjection(controller, pool)
  const activeTask = activity.current
  const activeTaskId = activity.taskId
  const contextTabs = new ContextTabProjection(controller, options.resources, () => initialized.value)
  const resourceLifetime = new WorkbenchResourceLifetime(controller, pool, copies, () => initialized.value)
  const projections = { reconcile: () => {
    resourceLifetime.reconcile()
    activity.reconcile()
    contextTabs.reconcile()
  } }
  const fileOperations = new FileOperationService({
    api: api.localChat.spaces,
    spaces: () => options.resources().fileSpaces.value,
    writeClipboardText: text => api.clipboard.writeText(text),
    copies,
    controller,
    flush: () => persistence.flush(),
    confirmSave: dialogs.confirmSaveFiles,
    updateSelection: (source, destination) => {
      for (const tab of options.resources().allTabs.value) {
        if (tab.kind !== 'files')
          continue
        try {
          const root = fileOperations.root(tab.target)
          const base = absolute(root, '')
          options.resources().mapFileDocuments(tab.id, (path) => {
            const current = absolute(root, path)
            if (!contains(source, current))
              return path
            const next = destination ? destination + current.slice(source.length) : ''
            return next && contains(base, next) ? next.slice(base.length + 1) : ''
          })
        }
        catch {}
      }
    },
  })
  const fileRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const stopFileChanges = api.localChat.spaces.onFilesChanged((event) => {
    if (event.kind !== 'changed')
      return
    const key = fileChangeKey(event)
    clearTimeout(fileRefreshTimers.get(key))
    fileRefreshTimers.set(key, setTimeout(() => {
      fileRefreshTimers.delete(key)
      for (const copy of copies.copies.values()) {
        const target = readFileTarget(copy.resource.data)
        if (target && fileChangeAffects(event, target))
          void copies.refresh(copy.resource).catch(options.onError)
      }
    }, 200))
  })
  const navigation = useTaskNavigation({ api, controller, pool, router, center, focusWindow: id => taskWindows.focus(id), chooseReplacement: dialogs.promptUnsentDraftAction, confirmDiscard: dialogs.promptUnsentDraftCloseAction, onError: options.onError })
  provide(workbenchWindowTargetKey, id => taskWindows.entry(id))
  provide(taskWindowActionsKey, {
    locate: (resource) => {
      void contentWindows.windows.value
      void activity.viewId.value
      const id = taskWindows.resourceView(resource)
      return id ? { source: { viewId: id }, windowId: taskWindows.windowId(id) } : { source: { resource }, windowId: null }
    },
    async move(source, target, zone) {
      try {
        if (target === null)
          return await ('viewId' in source ? taskWindows.detachView(source.viewId, zone) : taskWindows.detachResource(source.resource, zone))
        const { paneId, position = 'center' } = zone
        if (target === 'main' && paneId === undefined) {
          const id = 'viewId' in source ? source.viewId : taskWindows.resourceView(source.resource)
          if (id && taskWindows.entry(id)) {
            const returned = taskWindows.returnView(id)
            if (returned)
              await router.push('/tasks')
            return returned
          }
        }
        const destination = paneId ?? controller.windowActivePane(target)
        if (!destination || controller.windowOfPane(destination) !== target)
          return false
        const resource = 'resource' in source ? source.resource : controller.layout.views[source.viewId]?.resource
        const opened = resource && await dropResource(resource, destination, position)
        if (opened && target === 'main' && controller.context.view?.id === opened)
          contentWindows.focus(target)
        return !!opened
      }
      catch (error) {
        options.onError(error)
        return false
      }
    },
  })
  function focusMainWindow() {
    const focused = controller.context.view
    if (focused && taskWindows.entry(focused.id))
      controller.activate(center())
  }
  globalThis.window?.addEventListener('focus', focusMainWindow)
  const { activateTask } = navigation
  const beforeFileClose = createFileClosePreparation({ controller, copies, persistence, confirm: dialogs.confirmFileClose, onError: options.onError })

  function center(): string {
    return controller.pane(controller.layout.activePane)?.id ?? panes(controller.layout.root)[0]!.id
  }
  async function openTask(id: string, destination: { signal?: AbortSignal, paneId?: string, direction?: SplitDirection, branchId?: string, state?: WorkbenchView['state'] } = {}): Promise<void> {
    const { branchId, ...placement } = destination
    await activateTask(taskResource(id, branchId), options.taskIndex.index.tasks.value.find(task => task.id === id)?.title ?? labels().tasks, placement)
  }
  function revealTask(id: string, signal: AbortSignal, branchId?: string): Promise<void> {
    const target = taskWindows.resourceView(taskResource(id, branchId))
    const sibling = !target && branchId
      ? panes(controller.layout.root).find((pane) => {
          const resource = pane.view && controller.layout.views[pane.view]?.resource
          return resource && resource.scheme === 'task' && resource.id === id
        })
      : undefined
    return openTask(id, { signal, branchId, paneId: sibling?.id })
  }
  async function openRecoveredDraft(id: string, signal: AbortSignal): Promise<boolean> {
    await activateTask(draftResource(id), labels().newTask, { direction: 'right', signal })
    const opened = () => {
      const view = controller.context.view
      return !signal.aborted && router.currentRoute.value.path === '/tasks'
        && view?.resource.scheme === 'draft' && view.resource.id === id
        && activeTask.value?.workspace.composer.draftId.value === id
    }
    if (!opened())
      return false
    await persistence.flush()
    return opened()
  }
  async function newTask(destination: { spaceId?: string | null, paneId?: string, direction?: SplitDirection } = {}): Promise<void> {
    const { spaceId = null, paneId = center(), direction } = destination
    await pool.newDraft(spaceId, resource => activateTask(resource, labels().newTask, { paneId, direction }))
  }
  async function prepareNewTaskInput(sourceViewId: string, prepare: (viewId: string) => Promise<boolean>, signal: AbortSignal): Promise<boolean> {
    let accepted = false
    const resource = draftResource(crypto.randomUUID())
    await activateTask(resource, labels().newTask, {
      signal,
      paneId: controller.owner(sourceViewId)?.id,
      direction: 'right',
      prepareInput: async (id) => {
        accepted = await prepare(id)
        return accepted
      },
    })
    return accepted
  }
  async function showTaskInput(id: string): Promise<void> {
    const view = controller.layout.views[id]
    if (!view || !pool.peek(view.resource))
      return
    if (!taskWindows.focus(id)) {
      controller.focus(id)
      await router.push('/tasks')
    }
  }
  async function showReferencePage(extensionId: string, navigate: SelectionReferenceNavigate): Promise<boolean> {
    const location = desktopRouteLocations.extensionPage(extensionId)
    const target = router.resolve(location).fullPath
    const origin = router.currentRoute.value.fullPath
    const valid = shallowRef(true)
    const stop = router.beforeEach((to) => {
      if (to.fullPath !== target)
        valid.value = false
    })
    try {
      return await navigate(async () => {
        await router.push(location)
        return router.currentRoute.value.fullPath === target
      }, () => valid.value && [origin, target].includes(router.currentRoute.value.fullPath))
    }
    finally { stop() }
  }
  function taskDestination(context: CommandContext) {
    const pane = context.pane ?? controller.pane(center())
    const view = pane?.view ? controller.layout.views[pane.view] : undefined
    const task = view ? pool.peek(view.resource) : undefined
    return task && pane ? { spaceId: task.session.spaceId.value, paneId: pane.id } : null
  }
  async function startTaskWithSkill(name: string, prompt: string, spaceId: string | null = null): Promise<void> {
    const version = navigation.version
    const catalog = await api.localChat.skills.list(spaceId, true)
    if (version !== navigation.version)
      return
    const skill = catalog.skills.find(skill => skill.name === name && isSkillAvailable(skill))
    if (!skill)
      throw new Error('SKILL_UNAVAILABLE')
    const content: BuddyUserContentV1 = { version: 1, panelResourceIds: [], body: [{ type: 'paragraph', content: [
      { type: 'prompt_directive', directive: 'skill', value: skill.name, skill: { id: skill.id, name: skill.name, revision: skill.revision } },
      { type: 'text', text: ` ${prompt}` },
    ] }] }
    await activateTask(draftResource(crypto.randomUUID(), spaceId), labels().newTask, { initialContent: content })
  }
  function dropResource(resource: ResourceRef, paneId: string, position: DropPosition) {
    const task = parseTaskResource(resource)
    if (!task)
      return null
    return activateTask(task, options.taskIndex.index.tasks.value.find(task => task.id === resource.id)?.title ?? labels().newTask, { paneId, direction: position === 'center' ? undefined : position, move: true })
  }
  function fileView(target: FileTarget, tabId: string) {
    return Object.values(controller.layout.views).find(view => ['file', 'file-preview'].includes(view.resource.scheme)
      && view.resource.id === fileTargetKey(target)
      && view.state.contextTabId === tabId)
  }
  function contextViews(tabIds: readonly string[]) {
    const ids = new Set(tabIds)
    return Object.values(controller.layout.views).filter(view => ids.has(view.id) || (typeof view.state.contextTabId === 'string' && ids.has(view.state.contextTabId))).map(view => view.id)
  }
  async function closeContextViews(tabIds: readonly string[], signal?: AbortSignal, windowId?: string) {
    const opening = [...openingFiles.values()].filter(entry => entry.tabId && tabIds.includes(entry.tabId))
    if (opening.length)
      await Promise.all(opening.map(entry => entry.result))
    return (await controller.closeMany(contextViews(tabIds), signal, windowId)).committed
  }
  async function closeFileViews(tabId: string, paths: readonly string[], windowId: string, signal?: AbortSignal): Promise<boolean> {
    const opening = [...openingFiles.values()].filter(entry => entry.tabId === tabId)
    if (opening.length)
      await Promise.all(opening.map(entry => entry.result))
    const tab = options.resources().allTabs.value.find(item => item.id === tabId)
    if (signal?.aborted || tab?.kind !== 'files')
      return false
    const wanted = new Set(paths.map(path => fileTargetKey({ ...tab.target, path })))
    const ids = Object.values(controller.layout.views)
      .filter(view => view.state.contextTabId === tabId && ['file', 'file-preview'].includes(view.resource.scheme) && wanted.has(view.resource.id))
      .map(view => view.id)
    if (!ids.length)
      return true
    return (await controller.closeMany(ids, signal, windowId)).committed
  }

  async function discardUnavailableTaskViews(): Promise<void> {
    const taskIds = new Set(Object.values(controller.layout.views)
      .filter(view => view.resource.scheme === 'task')
      .map(view => view.resource.id))
    for (const id of taskIds) {
      let unavailable = false
      try {
        const conversation = await api.localChat.conversations.get(id)
        unavailable = !conversation || Boolean(conversation.deletedAt)
      }
      catch (error) {
        if (error instanceof Error && parseLocalChatPublicError(error.message)?.code === 'VALIDATION_FAILED')
          unavailable = true
        else
          throw error
      }
      if (!unavailable)
        continue
      deletedTasks.add(id)
      options.resources().discardConversation(id)
      const viewIds = Object.values(controller.layout.views)
        .filter(view => view.resource.scheme === 'task' && view.resource.id === id)
        .map(view => view.id)
      if (viewIds.length)
        await controller.closeMany(viewIds)
    }
  }

  function openFile(target: FileTarget, tabId: string): Promise<string | null | undefined> {
    const key = JSON.stringify([tabId, fileTargetKey(target)])
    const pending = openingFiles.get(key)
    if (pending)
      return pending.result
    if (tabId) {
      const resources = options.resources()
      const closing = resources.pendingTabClose(tabId)
      if (closing)
        return closing.then(() => resources.hasTab(tabId) ? openFile(target, tabId) : null)
    }
    const result = createFile(target, tabId).finally(() => openingFiles.delete(key))
    openingFiles.set(key, { tabId, result })
    return result
  }
  async function createFile(target: FileTarget, tabId: string, current: () => boolean = () => true) {
    if (!current() || !options.resources().hasTab(tabId))
      return null
    if (!documents.loaded) {
      await documents.whenReady()
      if (!current())
        return null
    }
    await options.fileOpening?.ensureReady()
    if (!current())
      return null
    const extensionDocument = documents.isDocument(target.path)
    const openDocument = async (fallback: string | null) => {
      if (!extensionDocument || !fallback)
        return fallback
      const providerId = documents.providerId(target.path)
      const existing = Object.values(controller.layout.views).find(view => view.resource.scheme === 'extension'
        && implicitFileHandlerId(view.type) === providerId && controller.registry.views.has(view.type)
        && JSON.stringify(view.resource.data.fileTarget) === JSON.stringify(target))
      if (existing) {
        controller.focus(existing.id)
        return existing.id
      }
      try {
        return await api.extensions.openFile(target, providerId ?? undefined) ?? fallback
      }
      catch (error) {
        options.onError(error)
        return fallback
      }
    }
    const previous = fileView(target, tabId)
    if (previous)
      return openDocument(previous.id)
    let resource: ResourceRef = { scheme: 'file', id: fileTargetKey(target), data: { ...target, canonicalRoot: fileOperations.root(target) } }
    const provider = (options.fileOpening?.resolve(target.path, 'inline') ?? resolveBuiltinFileOpening(target.path, 'inline')).provider
    if (fileOpeningHandler(provider)?.input === 'resource' && !copies.get(resource))
      resource = { ...resource, scheme: 'file-preview' }
    const release = resourceLifetime.acquire(resource)
    try {
      if (extensionDocument || resource.scheme === 'file-preview') {
        resource = { ...resource, scheme: 'file-preview' }
      }
      else {
        const copy = await copies.open(resource)
        if (!copy.etag && copy.error) {
          copies.release(resource)
          resource = { ...resource, scheme: 'file-preview' }
        }
      }
      if (!current())
        return null
      if (!options.resources().hasTab(tabId)) {
        copies.release(resource)
        return null
      }
      return await openDocument(await controller.open(resource, target.path.split('/').at(-1) ?? target.path, { duplicate: true, focus: false, state: { contextTabId: tabId } }))
    }
    finally { release() }
  }

  controller.registry.register('lexora.navigation', (scope) => {
    scope.command({ id: 'task.moveToWindow', label: () => translateBuddy(language.value, 'desktop.tasks.moveToWindow'), enabled: ({ view, pane }) => !!pane && !!view && !!parseTaskResource(view.resource), execute: ({ view }) => taskWindows.detachView(view!.id) })
    scope.command({ id: 'task.returnToMain', label: () => translateBuddy(language.value, 'desktop.tasks.returnToMain'), enabled: ({ view }) => !!view && !!taskWindows.entry(view.id), execute: async ({ view }) => {
      if (taskWindows.returnView(view!.id))
        await router.push('/tasks')
    } })
    scope.command({ id: 'task.new', label: () => labels().newTask, keybinding: 'Mod+N', execute: context => newTask({ paneId: context.pane?.id }) })
    scope.command({
      id: 'task.newInSpace',
      label: () => labels().newTaskInSpace,
      slash: { name: 'new' },
      enabled: context => taskDestination(context) !== null,
      execute: (context) => {
        if (context.arguments?.trim())
          throw new Error('COMMAND_ARGUMENTS_UNSUPPORTED')
        const destination = taskDestination(context)
        if (!destination)
          throw new Error('TASK_UNAVAILABLE')
        return newTask(destination)
      },
    })
    for (const direction of ['left', 'right', 'up', 'down'] as const) {
      scope.command({ id: `view.split.${direction}`, label: () => labels()[direction === 'right' ? 'split' : direction === 'down' ? 'splitDown' : direction === 'left' ? 'splitLeft' : 'splitUp'], keybinding: direction === 'right' ? 'Mod+\\' : direction === 'down' ? 'Mod+Shift+\\' : undefined, execute: context => newTask({ ...taskDestination(context), paneId: context.pane?.id ?? center(), direction }) })
    }
    scope.command({ id: 'context.close', label: () => labels().closeContext, keybinding: 'Mod+W', shortcutScope: 'context', enabled: context => context.values['focus.area'] === 'context' && !!options.resources().focusedTab.value, execute: () => {
      const tab = options.resources().focusedTab.value
      if (!tab)
        return
      if (tab.kind === 'files' && tab.target.path)
        return options.resources().closeDocuments(tab.id, [tab.target.path])
      return options.resources().closeTab(tab.id)
    } })
  })

  async function settleInitialDraft(source: 'startup' | 'onboarding', restored = false) {
    await runInitialDraftSettlement({
      source,
      restored,
      hasView: () => panes(controller.layout.root).some(pane => pane.view),
      workspaceReady: () => panes(controller.layout.root).some((pane) => {
        const view = pane.view ? controller.layout.views[pane.view] : undefined
        return !!view && !!pool.peek(view.resource)
      }),
      deferred: () => controller.layout.auxiliary[INITIAL_DRAFT_DEFERRED_KEY] === true,
      onboardingCompleted: () => stores.applicationSettings.config.value?.desktop.onboardingCompleted,
      readWorkspace: async () => {
        const previous = await api.localChat.workspaceState.read()
        return previous
          ? { activeConversationId: previous.value.activeConversationId, spaceId: previous.value.spaceId }
          : null
      },
      openTask,
      createDraft: spaceId => newTask({ spaceId }),
      setDeferred: () => controller.setAuxiliary(INITIAL_DRAFT_DEFERRED_KEY, true),
      clearDeferred: () => controller.removeAuxiliary(INITIAL_DRAFT_DEFERRED_KEY),
    })
  }

  async function ensureInitialDraft() {
    if (!initialized.value)
      return
    await settleInitialDraft('onboarding')
  }

  async function initialize() {
    if (initialized.value)
      return
    const restored = await persistence.restore(layout => restoreTaskInputViews(layout, api.localChat.composerDrafts))
    const legacyDraftViews = Object.values(controller.layout.views).filter(view => view.resource.scheme === 'draft' && (view.resource.id === 'global' || view.resource.id === view.resource.data.spaceId))
    if (legacyDraftViews.length) {
      const drafts = await api.localChat.composerDrafts.list()
      for (const view of legacyDraftViews) {
        const previous = drafts.find(draft => draft.scope.kind === 'task'
          && draft.scope.spaceId === (view.resource.data.spaceId ?? null)
          && (buddyUserContentToText(draft.content).trim() || getBuddyUserContentResourceIds(draft.content).length))
        controller.updateView(view.id, { resource: { ...view.resource, id: previous?.draftId ?? crypto.randomUUID() } })
      }
    }
    const resources = options.resources()
    resources.restoreSnapshot(controller.layout.auxiliary.context)
    const legacy = controller.layout.auxiliary.legacyResources
    if (Array.isArray(legacy))
      legacy.forEach(tab => resources.restoreTab(tab))
    controller.removeAuxiliary('legacyResources')
    // Seed before the first await so the file-manager watcher sees the restored targets as already handled.
    documentSelections.seed(resources.allTabs.value)
    await discardUnavailableTaskViews()
    await settleInitialDraft('startup', restored)
    initialized.value = true
    projections.reconcile()
    await inputs.restore(restored)
    if (restored)
      await taskWindows.restore(options.onError)
    autoSave.start()
  }

  async function prepareTaskDeletion(id: string): Promise<boolean> {
    if (!await options.resources().confirmTerminalDiscard(`task:${id}`))
      return false
    return (await controller.closeMany(contextViews(options.resources().allTabs.value.filter(tab => tab.scope === `task:${id}`).map(tab => tab.id)))).status === 'closed'
  }

  async function discardTask(id: string, { openDraftIfEmpty = false } = {}): Promise<void> {
    deletedTasks.add(id)
    options.resources().discardConversation(id)
    const removed = Object.values(controller.layout.views).filter(view => view.resource.scheme === 'task' && view.resource.id === id).map(view => view.id)
    if (!removed.length)
      return
    if (openDraftIfEmpty && router.currentRoute.value.path === '/tasks' && panes(controller.layout.root).every(pane => pane.view && removed.includes(pane.view)))
      await newTask().catch(options.onError)
    const remainingViews = removed.filter(viewId => controller.layout.views[viewId])
    if (remainingViews.length)
      await controller.closeMany(remainingViews).catch(options.onError)
  }

  function closingFileResources(closing?: ReadonlySet<string>): ResourceRef[] {
    if (!closing?.size)
      return []
    const resources: ResourceRef[] = []
    for (const id of closing) {
      const candidate = controller.layout.views[id]?.resource
      if (candidate?.scheme === 'file')
        resources.push(candidate)
    }
    return resources
  }

  function beforeClose(view: WorkbenchView, closing?: ReadonlySet<string>, signal?: AbortSignal, windowId?: string): Promise<ViewCloseDecision> {
    // Context tabs can close files alongside other views. Hold the same pause
    // through their confirmations, validation, and cleanup.
    return autoSave.prepareClose(view.resource, () => prepareViewClose(view, closing, signal, windowId), closingFileResources(closing))
  }

  async function prepareViewClose(view: WorkbenchView, closing?: ReadonlySet<string>, signal?: AbortSignal, windowId?: string): Promise<ViewCloseDecision> {
    if (view.resource.scheme === 'task' && deletedTasks.has(view.resource.id))
      return true
    if (!await navigation.prepareClose(view, windowId, signal))
      return false
    try {
      const extension = view.resource.scheme === 'extension' ? await options.beforeExtensionClose?.(view.id, signal) : undefined
      if (extension === false || signal?.aborted)
        return false
      const preparedView = extension ? controller.layout.views[view.id] : undefined
      if (extension && !preparedView)
        return false
      const decision = ['task', 'draft'].includes(view.resource.scheme) ? await inputs.prepareClose(view, windowId) : await beforeFileClose(view, closing, windowId, signal)
      if (!decision)
        return false
      const children = Object.values(controller.layout.views).filter(child => child.state.inlineOwner === view.id).map(child => child.id)
      if (!children.length && !extension)
        return decision
      const plan = typeof decision === 'object' ? decision : {}
      return {
        ...plan,
        ...(extension ? { preparedView, validate: () => extension.validate() && (plan.validate?.() ?? true) } : {}),
        views: [...plan.views ?? [], ...children],
      }
    }
    catch (error) {
      options.onError(error)
      return false
    }
  }

  onScopeDispose(controller.onDidSettleClose((result) => {
    if (result.committed && result.status === 'cleanup-pending')
      options.onError(new AggregateError(result.failures, 'Workbench cleanup pending'))
  }).dispose)
  let disposal: Promise<void> | undefined
  function dispose(): Promise<void> {
    globalThis.window?.removeEventListener('focus', focusMainWindow)
    taskWindows.dispose()
    autoSave.dispose()
    controller.stop()
    stopFileChanges()
    for (const timer of fileRefreshTimers.values()) clearTimeout(timer)
    disposal ??= (async () => {
      await fileOperations.dispose()
      const failures: unknown[] = []
      const release = async (operation: () => unknown) => {
        try {
          await operation()
        }
        catch (error) { failures.push(error) }
      }
      await release(() => controller.dispose())
      activity.dispose()
      documents.dispose()
      contextTabs.dispose()
      resourceLifetime.dispose()
      await release(() => pool.flush())
      await release(() => pool.dispose())
      await release(() => editors.dispose())
      await release(() => models.dispose())
      await release(() => copies.stop())
      if (persistence.ready)
        await release(() => persistence.flush())
      await release(() => persistence.dispose())
      await release(() => copies.dispose())
      await release(() => controller.registry.dispose())
      diagnostics.dispose()
      if (failures.length)
        throw new AggregateError(failures, 'WORKBENCH_DISPOSAL_FAILED')
    })()
    return disposal
  }
  onScopeDispose(() => {
    void dispose().catch(options.onError)
  })
  async function flush() {
    const saved = await pool.flush()
    await controller.settle()
    await persistence.flush()
    await inputs.flush().catch(options.onError)
    return saved
  }
  const selectionReferences = createDesktopSelectionReferences({ controller, pool, documents, language, focusView: (id) => {
    if (!taskWindows.focus(id)) {
      controller.focus(id)
      contentWindows.focus('main')
    }
  }, openFile: createQuoteSourceOpener({ resources: options.resources, openInTab: openFile }), browser: api.browser, resources: options.resources, ready: () => initialized.value, independent: () => stores.applicationSettings.config.value?.desktop.contextPanelMode === 'independent', locateFile: target => api.localChat.spaces.readFile(target), navigationVersion: () => navigation.version })
  function revealOpenDocument(target: FileTarget, source?: ContextPanelSource) {
    const provider = options.fileOpening?.resolve(target.path, 'standalone').provider
    return revealOpenOfficeDocument(controller, options.resources(), target, { provider, source })
  }
  return { taskWindows, revealOpenOfficeDocument: revealOpenDocument, selectionReferences, documents, api, renderers, autoSave, fileOperations, fileToolbarTargets, fileView, documentSelections, closeContextViews, closeFileViews, readingPositions, discardTask, prepareTaskDeletion, activeViewId: activity.viewId, activeTask, readableTask: activity.readable, activeTaskId, activeResource: activity.resource, backupError, controller, copies, models, editors, pool, persistence, initialize, ensureInitialDraft, flush, dispose, openTask, revealTask, openRecoveredDraft, newTask, prepareNewTaskInput, showTaskInput, showReferencePage, startTaskWithSkill, openFile, dropResource, language, get initialized() {
    return initialized.value
  }, get navigationVersion() {
    return navigation.version
  } }
}
