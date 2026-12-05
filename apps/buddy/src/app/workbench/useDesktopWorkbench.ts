import type { LexoraDesktopApi } from '@buddy-electron/shared/desktopApi'
import type { BuddyCatalog } from '@buddy-shared/buddies/buddyApi'
import type { ContextPanelSource } from '@buddy-shared/context-panel/contextPanel'
import type { BuddyUserContentV1 } from '@buddy-shared/conversation/buddyUserContent'
import type { ClosePreparation } from '@buddy-shared/lifecycle/closePreparation'
import type { ApplicationEvents } from '@buddy-shared/observability/ApplicationEvents'
import type { FileTarget } from '@buddy-shared/spaces/spaceFileApi'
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
import { buddyUserContentToText, getBuddyUserContentResourceIds, hasBuddyUserContent } from '@buddy-shared/conversation/buddyUserContent'
import { implicitFileHandlerId } from '@buddy-shared/extensions/extensionFileOpening'
import { resolveBuiltinFileOpening } from '@buddy-shared/files/fileOpening'
import { parseLocalChatPublicError } from '@buddy-shared/runtime/localChatError'
import { isSkillAvailable } from '@buddy-shared/skills/skillApi'
import { fileChangeAffects, fileChangeKey, fileTargetKey, readFileTarget, requireFileTarget } from '@buddy-shared/spaces/spaceFileApi'
import { NButton, useDialog } from 'naive-ui'
import { computed, h, onScopeDispose, shallowReactive, shallowRef } from 'vue'
import { fileOpeningHandler } from '@/modules/files'
import { userContentToChatComposerDocument } from '@/modules/prompt-input'
import { desktopRouteLocations } from '@/shared/navigation/desktopRoutes'
import { TextEditorPool } from '@/workbench/browser/TextEditorPool'
import { TextModelPool } from '@/workbench/browser/TextModelPool'
import { ViewRendererRegistry } from '@/workbench/browser/ViewRendererRegistry'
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
import { registerDesktopContributions } from './registerDesktopContributions'
import { restoreTaskInputViews } from './restoreTaskInputViews'
import { revealOpenOfficeDocument } from './revealOpenOfficeDocument'
import { TaskWorkspacePool } from './TaskWorkspacePool'
import { useTaskInputLifecycle } from './useTaskInputLifecycle'
import { WorkbenchDiagnostics } from './WorkbenchDiagnostics'
import { WorkbenchResourceLifetime } from './WorkbenchResourceLifetime'
import { WorkingCopyAutoSave } from './WorkingCopyAutoSave'

export function useDesktopWorkbench(options: { beforeExtensionClose?: (viewId: string, signal?: AbortSignal) => Promise<ClosePreparation | false>, fileOpening?: ReturnType<typeof useProvideFileOpening>, buddyCatalog?: Readonly<Ref<BuddyCatalog | null>>, api: LexoraDesktopApi, events: ApplicationEvents, stores: DesktopStores, taskIndex: TaskIndexController, router: Router, resources: () => TaskResourcePanel, onError: (error: unknown) => void }) {
  const { api, stores, router } = options
  const dialog = useDialog()
  const language = stores.applicationSettings.language
  const presentation = computed(() => workbenchLabels(language.value))
  const labels = () => presentation.value
  const readingPositions: ChatReadingPositions = new Map()
  const backupError = shallowRef(false)
  const fileToolbarTargets = shallowReactive(new Map<string, HTMLElement>())
  const openingFiles = new Map<string, Promise<string | null | undefined>>()
  const documents = new ExtensionDocumentRouter(api.extensions, options.fileOpening)
  const copies = new WorkingCopyService({
    read: resource => api.localChat.spaces.readDocument(requireFileTarget(resource.data)),
    save: (resource, document, operationId) => api.localChat.spaces.saveDocument({ ...requireFileTarget(resource.data), ...document, operationId }),
  })
  const controller = new WorkbenchController(new ContributionRegistry(), beforeClose)
  const diagnostics = new WorkbenchDiagnostics({ controller, copies, events: options.events })
  const models = new TextModelPool(copies)
  const editors = new TextEditorPool()
  const renderers = new ViewRendererRegistry()
  registerDesktopContributions(controller, renderers, copies, () => language.value)
  const persistence = new WorkbenchPersistence(api.workbench, controller, copies, error => backupError.value = error !== null)
  const autoSave = new WorkingCopyAutoSave(copies, controller.configuration)
  const pool: TaskWorkspacePool = new TaskWorkspacePool({
    buddyCatalog: options.buddyCatalog,
    api,
    index: options.taskIndex,
    applicationSettings: stores.applicationSettings,
    modelProviders: stores.modelProviders,
    runtimeSupervisor: stores.runtimeSupervisor,
    onDraftCommitted: (draftId, id) => options.resources().adoptDraft(draftId, id),
    openBranch: async (id, branchId, target): Promise<boolean> => {
      const views = Object.values(controller.layout.views).filter(view => view.location === 'main' && view.resource.scheme === 'task' && view.resource.id === id)
      const source = views.find(view => view.resource.data.branchId === target.sourceBranchId)
        ?? views.find(view => pool.peek(view.resource)?.workspace.session.activeBranchId.value === target.sourceBranchId)
        ?? (views.length === 1 ? views[0] : undefined)
      const pane = source && controller.owner(source.id)
      if (!source || !pane || router.currentRoute.value.path !== '/tasks' || controller.navigation.entries.has(pane.id))
        return false
      const canvas = source.state.viewMode === 'canvas'
      await openTask(id, { branchId, paneId: pane.id, ...(canvas ? { state: { viewMode: 'canvas' } } : {}), ...(target.beside ? { direction: 'right' as const } : {}) })
      const resource = { scheme: 'task' as const, id, data: { branchId } }
      const task = pool.peek(resource)
      const viewId = controller.pane(controller.layout.activePane)?.view
      const selected = viewId ? controller.layout.views[viewId] : undefined
      if (!task || !selected || resourceKey(selected.resource) !== resourceKey(resource))
        return false
      if (canvas && selected.state.viewMode !== 'canvas')
        controller.updateView(selected.id, { state: { ...selected.state, viewMode: 'canvas' } })
      return target.editMessageId ? task.workspace.execution.editUserMessage(target.editMessageId) : true
    },
  }, (previous, task, id) => {
    for (const view of Object.values(controller.layout.views)) {
      if (resourceKey(view.resource) === resourceKey(previous))
        controller.updateView(view.id, { resource: { scheme: 'task', id, data: {} }, title: task.session.currentTitle.value })
    }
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
  const confirmedDraftCloses = new Set<string>()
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
    confirmSave: paths => new Promise((resolve) => {
      let settled = false
      const finish = (value: boolean) => {
        if (!settled) {
          settled = true
          resolve(value)
        }
      }
      const chinese = language.value === 'zh-CN'
      dialog.warning({ title: chinese ? '先保存打开的文件' : 'Save open files first', content: `${chinese ? '这些文件有未保存的修改：' : 'These files have unsaved changes:'}\n${[...new Set(paths)].join('\n')}`, positiveText: chinese ? '保存并继续' : 'Save and continue', negativeText: chinese ? '取消' : 'Cancel', onPositiveClick: () => finish(true), onNegativeClick: () => finish(false), onClose: () => finish(false), onMaskClick: () => finish(false), onEsc: () => finish(false) })
    }),
    updateSelection: (source, destination) => {
      for (const tab of options.resources().allTabs.value) {
        if (tab.kind !== 'files')
          continue
        try {
          const root = fileOperations.root(tab.target)
          const path = absolute(root, tab.target.path)
          if (!contains(source, path))
            continue
          const next = destination ? destination + path.slice(source.length) : ''
          const base = absolute(root, '')
          options.resources().selectFile(tab.id, contains(base, next) ? next.slice(base.length + 1) : '')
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
  let navigationVersion = 0
  let routeVersion = 0
  onScopeDispose(router.beforeEach((to) => {
    if (to.path !== '/tasks') {
      navigationVersion += 1
      routeVersion += 1
      controller.cancelNavigation()
    }
  }))

  function center(): string {
    return controller.pane(controller.layout.activePane)?.id ?? panes(controller.layout.root)[0]!.id
  }
  function openTask(id: string, destination: { signal?: AbortSignal, paneId?: string, direction?: SplitDirection, branchId?: string, state?: WorkbenchView['state'] } = {}): Promise<void> {
    const { branchId, ...placement } = destination
    return activateTask({ scheme: 'task', id, data: typeof branchId === 'string' ? { branchId } : {} }, options.taskIndex.index.tasks.value.find(task => task.id === id)?.title ?? labels().tasks, placement)
  }
  function newTask(destination: { spaceId?: string | null, paneId?: string, direction?: SplitDirection } = {}): Promise<void> {
    const { spaceId = null, paneId = center(), direction } = destination
    return activateTask({ scheme: 'draft', id: crypto.randomUUID(), data: { spaceId } }, labels().newTask, { paneId, direction })
  }
  async function prepareNewTaskInput(sourceViewId: string, prepare: (viewId: string) => Promise<boolean>, signal: AbortSignal): Promise<boolean> {
    let accepted = false
    const resource: ResourceRef = { scheme: 'draft', id: crypto.randomUUID(), data: { spaceId: null } }
    await activateTask(resource, labels().newTask, {
      signal,
      direction: controller.owner(sourceViewId) ? 'right' : undefined,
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
    controller.focus(id)
    await router.push('/tasks')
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
    const version = navigationVersion
    const catalog = await api.localChat.skills.list(spaceId, true)
    if (version !== navigationVersion)
      return
    const skill = catalog.skills.find(skill => skill.name === name && isSkillAvailable(skill))
    if (!skill)
      throw new Error('SKILL_UNAVAILABLE')
    const content: BuddyUserContentV1 = { version: 1, panelResourceIds: [], body: [{ type: 'paragraph', content: [
      { type: 'prompt_directive', directive: 'skill', value: skill.name, skill: { id: skill.id, name: skill.name, revision: skill.revision } },
      { type: 'text', text: ` ${prompt}` },
    ] }] }
    await activateTask({ scheme: 'draft', id: crypto.randomUUID(), data: { spaceId } }, labels().newTask, { initialContent: content })
  }
  async function isDraftDirty(view: WorkbenchView): Promise<boolean> {
    if (view.resource.scheme !== 'draft')
      return false
    const task = pool.peek(view.resource)
    if (task) {
      const text = task.workspace.composer.draft.value.trim()
      const resources = task.workspace.composer.resources.value.length
      const quotes = ((task.workspace.composer.composerContent.value?.attrs as { quotes?: unknown[] } | undefined)?.quotes?.length ?? 0) > 0
      const sessionReferences = ((task.workspace.composer.composerContent.value?.attrs as { sessionReferences?: unknown[] } | undefined)?.sessionReferences?.length ?? 0) > 0
      const resourceQuotes = (task.workspace.composer.composerContent.value?.attrs?.resourceQuotes?.length ?? 0) > 0
      return Boolean(text || resources || quotes || resourceQuotes || sessionReferences)
    }
    try {
      const draft = await api.localChat.composerDrafts.get(view.resource.id)
      return hasBuddyUserContent(draft.content)
    }
    catch {
      return false
    }
  }

  function promptUnsentDraftAction(): Promise<'split' | 'discard' | 'cancel'> {
    return new Promise((resolve) => {
      let settled = false
      const finish = (choice: 'split' | 'discard' | 'cancel') => {
        if (!settled) {
          settled = true
          resolve(choice)
        }
      }
      const modal = dialog.warning({
        title: labels().unsentDraftPrompt,
        content: labels().unsentDraftDetail,
        closable: true,
        onClose: () => finish('cancel'),
        onMaskClick: () => finish('cancel'),
        onEsc: () => finish('cancel'),
        action: () => h('div', { style: 'display:flex;gap:8px;justify-content:flex-end;width:100%' }, [
          h(NButton, {
            size: 'small',
            onClick: () => {
              finish('cancel')
              modal.destroy()
            },
          }, () => labels().cancel),
          h(NButton, {
            size: 'small',
            type: 'error',
            onClick: () => {
              finish('discard')
              modal.destroy()
            },
          }, () => labels().discardDraft),
          h(NButton, {
            size: 'small',
            type: 'primary',
            onClick: () => {
              finish('split')
              modal.destroy()
            },
          }, () => labels().splitOpen),
        ]),
      })
    })
  }

  function promptUnsentDraftCloseAction(): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false
      const finish = (confirmed: boolean) => {
        if (!settled) {
          settled = true
          resolve(confirmed)
        }
      }
      const modal = dialog.warning({
        title: labels().unsentDraftPrompt,
        content: labels().unsentDraftCloseDetail,
        closable: true,
        onClose: () => finish(false),
        onMaskClick: () => finish(false),
        onEsc: () => finish(false),
        action: () => h('div', { style: 'display:flex;gap:8px;justify-content:flex-end;width:100%' }, [
          h(NButton, {
            size: 'small',
            onClick: () => {
              finish(false)
              modal.destroy()
            },
          }, () => labels().cancel),
          h(NButton, {
            size: 'small',
            type: 'error',
            onClick: () => {
              finish(true)
              modal.destroy()
            },
          }, () => labels().discardDraft),
        ]),
      })
    })
  }

  async function activateTask(resource: ResourceRef, title: string, destination: { paneId?: string, direction?: SplitDirection, state?: WorkbenchView['state'], move?: boolean, signal?: AbortSignal, initialContent?: BuddyUserContentV1, prepareInput?: (viewId: string) => Promise<boolean> } = {}) {
    if (destination.signal?.aborted)
      return
    const targetPaneId = destination.paneId ?? center()
    const targetPane = controller.pane(targetPaneId)
    const currentViewId = targetPane?.view
    const currentView = currentViewId ? controller.layout.views[currentViewId] : null

    const isExistingTask = Object.values(controller.layout.views).some(view =>
      resourceKey(view.resource) === resourceKey(resource)
      && (view.location === 'main' || view.location === undefined),
    )

    if (!destination.direction && !isExistingTask && currentView && currentView.resource.scheme === 'draft') {
      if (resource.scheme === 'draft' && !destination.initialContent && !destination.prepareInput) {
        const currentSpaceId = (currentView.resource.data.spaceId as string | null) ?? null
        const targetSpaceId = (resource.data.spaceId as string | null) ?? null
        if (currentSpaceId === targetSpaceId) {
          controller.focus(currentView.id)
          await router.push('/tasks')
          return
        }
      }
      if (await isDraftDirty(currentView)) {
        if (destination.initialContent || destination.prepareInput)
          return activateTask(resource, title, { ...destination, direction: 'right' })
        const action = await promptUnsentDraftAction()
        if (action === 'cancel') {
          controller.focus(currentView.id)
          return
        }
        if (action === 'split') {
          return activateTask(resource, title, { ...destination, direction: 'right' })
        }
        confirmedDraftCloses.add(currentView.id)
      }
    }

    navigationVersion += 1
    const version = routeVersion
    let id: string | null = null
    try {
      if (!destination.prepareInput)
        await router.push('/tasks')
      if (destination.signal?.aborted || version !== routeVersion)
        return
      id = await controller.open(resource, title, { paneId: targetPaneId, ...destination })
    }
    finally {
      if (currentView)
        confirmedDraftCloses.delete(currentView.id)
    }
    if (!id || (!destination.prepareInput && (destination.signal?.aborted || version !== routeVersion)))
      return
    let prepared = !destination.prepareInput
    try {
      const opened = controller.layout.views[id]
      if (!opened)
        return
      const task = await pool.open(opened.resource)
      if (!destination.signal?.aborted && controller.layout.views[id] && version === routeVersion) {
        if (destination.prepareInput) {
          prepared = await destination.prepareInput(id)
          if (!prepared)
            return
          await router.push('/tasks')
        }
        if (destination.initialContent) {
          task.workspace.composer.updateComposerContent(buddyUserContentToText(destination.initialContent), userContentToChatComposerDocument(destination.initialContent))
          await task.flushDrafts()
        }
      }
    }
    catch (error) {
      if (controller.layout.views[id])
        options.onError(error)
    }
    finally {
      if (!prepared && !isExistingTask && controller.layout.views[id]) {
        const view = controller.layout.views[id]!
        if (view.resource.scheme !== 'draft' || !await isDraftDirty(view)) {
          await controller.close(id)
          if (version === routeVersion && currentView && controller.layout.views[currentView.id])
            controller.focus(currentView.id)
        }
      }
    }
  }
  function dropResource(resource: ResourceRef, paneId: string, position: DropPosition) {
    if (!['task', 'draft'].includes(resource.scheme))
      return
    return activateTask(resource, options.taskIndex.index.tasks.value.find(task => task.id === resource.id)?.title ?? labels().newTask, { paneId, direction: position === 'center' ? undefined : position, move: true })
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
  async function closeContextFiles(tabId: string) {
    return (await controller.closeMany(contextViews([tabId]))).status === 'closed'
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

  function openFile(target: FileTarget, tabId: string) {
    const key = JSON.stringify([tabId, fileTargetKey(target)])
    const pending = openingFiles.get(key)
    if (pending)
      return pending
    const opening = createFile(target, tabId).finally(() => openingFiles.delete(key))
    openingFiles.set(key, opening)
    return opening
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
    scope.command({ id: 'task.new', label: () => labels().newTask, keybinding: 'Mod+N', execute: () => newTask() })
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
    scope.command({ id: 'context.close', label: () => labels().closeContext, keybinding: 'Mod+W', shortcutScope: 'context', enabled: context => context.values['focus.area'] === 'context' && !!options.resources().activeTab.value, execute: () => {
      const tab = options.resources().activeTab.value
      if (tab)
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
      legacy.forEach(resources.restoreTab)
    controller.removeAuxiliary('legacyResources')
    // Seed before the first await so the file-manager watcher sees the restored targets as already handled.
    documentSelections.seed(resources.allTabs.value)
    await discardUnavailableTaskViews()
    await settleInitialDraft('startup', restored)
    initialized.value = true
    projections.reconcile()
    await inputs.restore(restored)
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

  function beforeClose(view: WorkbenchView, closing?: ReadonlySet<string>, signal?: AbortSignal): Promise<ViewCloseDecision> {
    // Context tabs can close files alongside other views. Hold the same pause
    // through their confirmations, validation, and cleanup.
    return autoSave.prepareClose(view.resource, () => prepareViewClose(view, closing, signal), closingFileResources(closing))
  }

  async function prepareViewClose(view: WorkbenchView, closing?: ReadonlySet<string>, signal?: AbortSignal): Promise<ViewCloseDecision> {
    if (view.resource.scheme === 'task' && deletedTasks.has(view.resource.id))
      return true
    if (view.resource.scheme === 'draft' && !confirmedDraftCloses.has(view.id)) {
      if (await isDraftDirty(view)) {
        const confirmed = await promptUnsentDraftCloseAction()
        if (!confirmed)
          return false
        confirmedDraftCloses.add(view.id)
      }
    }
    try {
      const extension = view.resource.scheme === 'extension' ? await options.beforeExtensionClose?.(view.id, signal) : undefined
      if (extension === false || signal?.aborted)
        return false
      const preparedView = extension ? controller.layout.views[view.id] : undefined
      if (extension && !preparedView)
        return false
      const decision = ['task', 'draft'].includes(view.resource.scheme) ? await inputs.prepareClose(view) : await beforeFileClose(view, closing)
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
    finally {
      confirmedDraftCloses.delete(view.id)
    }
  }

  async function beforeFileClose(view: WorkbenchView, closing: ReadonlySet<string> = new Set()): Promise<ViewCloseDecision> {
    const first = [...closing].find(id => resourceKey(controller.layout.views[id]?.resource ?? { scheme: '', id: '', data: {} }) === resourceKey(view.resource))
    if (first && first !== view.id)
      return true
    if (Object.values(controller.layout.views).some(other => other.id !== view.id && !closing.has(other.id) && resourceKey(other.resource) === resourceKey(view.resource)))
      return true
    const current = copies.get(view.resource)
    if (!current)
      return true
    if (!current.dirty)
      return { validate: () => copies.isCurrent(current) && !copies.dirty(view.resource) }
    return new Promise<ViewCloseDecision>((resolve) => {
      let settled = false
      const finish = (value: ViewCloseDecision) => {
        if (!settled) {
          settled = true
          resolve(value)
        }
      }
      const modal = dialog.warning({
        title: labels().savePrompt,
        content: view.title,
        onClose: () => finish(false),
        onMaskClick: () => finish(false),
        onEsc: () => finish(false),
        action: () => h('div', { style: 'display:flex;gap:8px;justify-content:flex-end;width:100%' }, [
          h(NButton, {
            size: 'small',
            onClick: () => {
              finish(false)
              modal.destroy()
            },
          }, () => labels().cancel),
          h(NButton, {
            size: 'small',
            type: 'error',
            onClick: () => {
              const accepted = copies.get(view.resource)
              finish(accepted
                ? {
                    validate: () => copies.isCurrent(accepted),
                    complete: async ({ revision }) => {
                      if (!copies.isCurrent(accepted))
                        throw new Error('WORKING_COPY_CHANGED_DURING_CLOSE')
                      copies.discard(view.resource)
                      await persistence.flushThrough({ layoutRevision: revision, backupRevision: persistence.backups.revision })
                    },
                  }
                : true)
              modal.destroy()
            },
          }, () => labels().discard),
          h(NButton, {
            size: 'small',
            type: 'primary',
            onClick: async () => {
              const result = await copies.save(view.resource)
              if ((result.status === 'saved' || result.status === 'unchanged') && !result.dirtyAfter) {
                const accepted = copies.get(view.resource)!
                try {
                  await persistence.flushThrough(persistence.capture())
                  finish({ validate: () => copies.isCurrent(accepted) && !copies.dirty(view.resource) })
                  modal.destroy()
                }
                catch {
                  finish(false)
                  modal.destroy()
                }
              }
            },
          }, () => labels().save),
        ]),
      })
    })
  }

  onScopeDispose(controller.onDidSettleClose((result) => {
    if (result.committed && result.status === 'cleanup-pending')
      options.onError(new AggregateError(result.failures, 'Workbench cleanup pending'))
  }).dispose)
  let disposal: Promise<void> | undefined
  function dispose(): Promise<void> {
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
  const selectionReferences = createDesktopSelectionReferences({ controller, pool, documents, language, openFile: createQuoteSourceOpener({ resources: options.resources, openInTab: openFile }), browser: api.browser, resources: options.resources, ready: () => initialized.value, independent: () => stores.applicationSettings.config.value?.desktop.contextPanelMode === 'independent', locateFile: target => api.localChat.spaces.readFile(target), navigationVersion: () => navigationVersion })
  function revealOpenDocument(target: FileTarget, source?: ContextPanelSource) {
    const provider = options.fileOpening?.resolve(target.path, 'standalone').provider
    return revealOpenOfficeDocument(controller, options.resources(), target, { provider, source })
  }
  return { revealOpenOfficeDocument: revealOpenDocument, selectionReferences, documents, api, renderers, autoSave, fileOperations, fileToolbarTargets, fileView, documentSelections, closeContextFiles, readingPositions, discardTask, prepareTaskDeletion, activeTask, activeTaskId, activeResource: activity.resource, backupError, controller, copies, models, editors, pool, persistence, initialize, ensureInitialDraft, flush, dispose, openTask, newTask, prepareNewTaskInput, showTaskInput, showReferencePage, startTaskWithSkill, openFile, dropResource, language, get initialized() {
    return initialized.value
  }, get navigationVersion() {
    return navigationVersion
  } }
}
