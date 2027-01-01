<script setup lang="ts">
import type { DesktopUserProfileConfig } from '@buddy-electron/shared/desktopApi'
import type { DesktopShellBindings } from '../shell/desktopShellBindings'
import type { DesktopBrowserGuestSurfaceHost } from '@/platform/browser/browserGuestSurface'
import { DEFAULT_DESKTOP_CHAT_PREFERENCES } from '@buddy-electron/shared/desktopApi'
import { executionTargetSchema } from '@buddy-shared/executions/executionPresentationApi'
import { composerMentionShortcuts } from '@buddy-shared/shortcuts/composerMentionShortcut'
import { useMessage } from 'naive-ui'
import { computed, nextTick, onMounted, onScopeDispose, provide, ref, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { resolveBuddyLocale, translateBuddy } from '@/i18n/buddyI18n'
import { useProvideAutomationContext } from '@/modules/automations'
import { useProvideBuddiesContext } from '@/modules/buddies'
import { ExtensionWindowStyleController, useExtensionState, useExtensionUiContributions, useExtensionViews, useProvideExtensionContext } from '@/modules/extensions'
import { DesktopExtensionControl, DesktopExtensionFrameHost, DesktopExtensionMenu, DesktopExtensionOverlays, DesktopExtensionReviewHost, DesktopExtensionSlot } from '@/modules/extensions/ui'
import { useProvideFileOpening } from '@/modules/files'
import { fileOperationsKey } from '@/modules/files/ui'
import { DesktopSiteNoticeHost } from '@/modules/notifications/ui'
import { useDesktopOnboarding, useFeatureDiscovery } from '@/modules/onboarding'
import { resolveUserProfile, useCloudBackupFeedback, usePluginSettings, useProvideSettingsContext, useSettingsRegistry } from '@/modules/settings'
import { useProvideSkillsContext } from '@/modules/skills'
import { DesktopSkillReviewHost } from '@/modules/skills/ui'
import { createConversationExport, provideExecutionEnvironment, sessionReferenceNavigationKey, useProvideTaskEnvironment, useTaskIndex, useTaskResourcePanel } from '@/modules/tasks'
import { registerTaskProjectionRenderer } from '@/modules/tasks/ui'
import { useProvideDesktopUpdates } from '@/modules/updates'
import { DesktopUpdateHost } from '@/modules/updates/ui'
import { BrowserGuestCatalog } from '@/platform/browser/BrowserGuestCatalog'
import DesktopBrowserGuestHost from '@/platform/browser/DesktopBrowserGuestHost.vue'
import { useBrowserGuestHost } from '@/platform/browser/useBrowserGuestHost'
import { requireDesktopApi } from '@/platform/desktop/desktopApi'
import { createRendererDiagnostics, rendererDiagnosticKey } from '@/platform/runtime/RendererDiagnostics'
import { runtimeAvailabilityKey } from '@/platform/runtime/runtimeAvailability'
import { resolveLocalChatErrorMessage } from '@/shared/lib/localChatError'
import { desktopRouteLocations } from '@/shared/navigation/desktopRoutes'
import { useProvideWorkbenchCommands } from '@/shared/ui/contributions/workbenchCommands'
import { useProvideWorkbenchUi } from '@/shared/ui/contributions/workbenchUiContext'
import { useProvideDesktopUi } from '@/shared/ui/desktopUiContext'
import { useProvideBrowserDraftAttachmentHost } from '@/shared/ui/selection/browserDraftAttachmentContext'
import { useReferenceTargetPicker } from '@/shared/ui/selection/useReferenceTargetPicker'
import { showSelectionReferenceResult, workbenchSelectionReferencesKey } from '@/shared/ui/selection/workbenchSelectionReferences'
import { useDesktopReadingWidth } from '@/theme/desktopReadingWidth'
import { useDesktopTypography } from '@/theme/desktopTypography'
import { ThemeMaterialController } from '@/theme/ThemeMaterialController'
import { useDesktopTheme } from '@/theme/useDesktopTheme'
import { SemanticAnchorRegistry } from '@/workbench/browser/surfaces/SemanticAnchorRegistry'
import { WorkbenchPaneRegistry } from '@/workbench/browser/surfaces/WorkbenchPaneRegistry'
import WorkbenchSurfaceHost from '@/workbench/browser/surfaces/WorkbenchSurfaceHost.vue'
import { commandLabel } from '@/workbench/common/workbench'
import { useDesktopPages } from '../router/useDesktopPages'
import { useDesktopShellState } from '../shell/useDesktopShellState'
import { closeConfirmations, confirmViewClose } from '../workbench/closeConfirmation'
import { createBrowserDraftAttachmentHost } from '../workbench/createBrowserDraftAttachmentHost'
import { createWorkbenchDataPort } from '../workbench/createWorkbenchDataPort'
import { desktopWorkbenchKey } from '../workbench/desktopWorkbenchContext'
import { createContextMovePreparation } from '../workbench/prepareContextMove'
import { registerResourceContributions } from '../workbench/registerResourceContributions'
import { useDesktopKeybindings } from '../workbench/useDesktopKeybindings'
import { useDesktopWorkbench } from '../workbench/useDesktopWorkbench'
import { useExtensionContributions } from '../workbench/useExtensionContributions'
import { useExtensionDocumentReveal } from '../workbench/useExtensionDocumentReveal'
import { useExtensionReferences } from '../workbench/useExtensionReferences'
import { useTaskResourceSpaces } from '../workbench/useTaskResourceSpaces'
import WorkbenchCloseConfirmation from '../workbench/WorkbenchCloseConfirmation.vue'
import { createDesktopCapabilities } from './desktopCapabilities'
import { useDesktopAppState } from './useDesktopAppState'
import { useDesktopLifecycle } from './useDesktopLifecycle'
import { useDesktopNavigation } from './useDesktopNavigation'

const emit = defineEmits<{
  languageChange: [language: 'zh-CN' | 'en-US']
}>()
defineSlots<{ default: (props: { shell: DesktopShellBindings }) => unknown }>()
const desktopTheme = useDesktopTheme()
const api = requireDesktopApi()
const guestCatalog = new BrowserGuestCatalog(api.browser)
onScopeDispose(() => guestCatalog.dispose())
const router = useRouter()
const message = useMessage()
const appState = useDesktopAppState({ api })
const { stores } = appState
onScopeDispose(api.browser.onDownloadsChanged((filename) => {
  if (filename)
    message.success(translateBuddy(stores.applicationSettings.language.value, 'desktop.context.browserDownloadFinished', { filename }))
}))
const cloudBackup = useCloudBackupFeedback({ api: api.sync, language: stores.applicationSettings.language, notify: (type, content) => message[type](content) })

useDesktopTypography(() => stores.applicationSettings.config.value?.desktop.typography)
useDesktopReadingWidth(() => stores.applicationSettings.config.value?.desktop.chat.readingWidth)
useProvideDesktopUpdates(stores.updates)
const buddyDirectory = useProvideBuddiesContext({
  api: api.localChat.buddies,
  ready: computed(() => stores.runtimeSupervisor.runtimeState.value.status === 'ready'),
  modelCatalog: { models: stores.modelProviders.models, providers: stores.modelProviders.providers },
})
const taskIndex = useTaskIndex({
  api: api.localChat,
  applicationSettings: stores.applicationSettings,
  ready: computed(() => stores.runtimeSupervisor.runtimeState.value.status === 'ready'),
  onTaskRemoved,
  beforeTaskDelete,
  beforeTaskMove,
  onSpaceCreated,
  onSpaceArchived,
})
const diagnostics = createRendererDiagnostics(api.app.logs)
provide(rendererDiagnosticKey, diagnostics.events.publish)
const fileOpening = useProvideFileOpening(api.extensions)
const workbench = useDesktopWorkbench({ beforeExtensionClose: prepareExtensionClose, fileOpening, buddyCatalog: buddyDirectory.catalog, api, events: diagnostics.events, stores, taskIndex, router, resources: getResources, onError: () => message.error(translateBuddy(stores.applicationSettings.language.value, 'desktop.command.failed')) })

onScopeDispose(() => {
  void workbench.dispose().finally(() => diagnostics.dispose()).catch(() => {})
})
fileOpening.bindRegistry(workbench.controller.registry)
provide(desktopWorkbenchKey, workbench)
provide(workbenchSelectionReferencesKey, workbench.selectionReferences)
provide(fileOperationsKey, workbench.fileOperations)
provide(sessionReferenceNavigationKey, id => workbench.openTask(id, { direction: 'right' }))
const extensions = useExtensionState(api.extensions)
const settingsRegistry = useSettingsRegistry(extensions.installed)
const pages = useDesktopPages(router, extensions.installed, stores.applicationSettings.language)
const paneRegistry = new WorkbenchPaneRegistry(() => workbench.controller.layout.activePane)
onMounted(() => paneRegistry.start())
onScopeDispose(() => paneRegistry.dispose())
onScopeDispose(workbench.controller.onDidChangeLayout(paneRegistry.invalidate).dispose)
onScopeDispose(paneRegistry.onDidChange((change) => {
  void api.extensions.updatePanes([...change.snapshot]).catch(() => {})
}).dispose)
const commandRevision = ref(0)
onScopeDispose(workbench.controller.registry.subscribe(() => commandRevision.value++))
onScopeDispose(workbench.controller.subscribe(() => commandRevision.value++))
useProvideWorkbenchCommands({
  reportFailure: () => message.error(translateBuddy(stores.applicationSettings.language.value, 'desktop.command.inputFailed')),
  entries: computed(() => {
    void commandRevision.value
    return [...workbench.controller.registry.commands.values()].flatMap(command => command.slash && (!command.enabled || command.enabled(workbench.controller.context)) ? [{ id: command.id, name: command.slash.name, title: commandLabel(command), description: command.slash.description, origin: command.slash.origin }] : [])
  }),
  execute: async (id, argumentsText, instanceId) => {
    const execution = await workbench.controller.commands.execute(id, { source: 'slash', arguments: argumentsText, paneId: instanceId })
    if (execution.status === 'unavailable')
      throw new Error('EXTENSION_COMMAND_UNAVAILABLE')
    return (execution.result ?? null) as import('@buddy-shared/workbench/workbenchState').JsonValue
  },
})
const extensionViews = useExtensionViews(api.extensions, extensions.installed, computed(() => pages.context.value.values))
function prepareExtensionClose(id: string, signal?: AbortSignal) {
  return extensionViews.prepareClosePlan(id, signal)
}
const pageContext = workbench.controller.contextKeys.bind()
onScopeDispose(pageContext.dispose)
watch(() => pages.context.value.values, values => pageContext.update(values), { immediate: true, flush: 'sync' })
const anchors = new SemanticAnchorRegistry()
const windowStyles = new ExtensionWindowStyleController(extensions.installed)
onScopeDispose(() => windowStyles.dispose())
const materials = new ThemeMaterialController(anchors)
onScopeDispose(() => {
  materials.dispose()
  anchors.dispose()
})
useProvideWorkbenchUi({ anchors, panes: paneRegistry, controlRenderer: DesktopExtensionControl, slotRenderer: DesktopExtensionSlot, menuRenderer: DesktopExtensionMenu })
const ui = useExtensionUiContributions(extensions.installed, workbench.controller.configuration)
useExtensionDocumentReveal({ references: workbench.selectionReferences, controller: workbench.controller, views: extensionViews })
const chooseTarget = useReferenceTargetPicker(() => stores.applicationSettings.language.value)
const extensionReferences = useExtensionReferences({
  references: workbench.selectionReferences,
  controller: workbench.controller,
  persistence: workbench.persistence,
  pool: workbench.pool,
  api: api.extensions,
  views: extensionViews,
  installed: extensions.installed,
  writeClipboard: api.clipboard.writeText,
  chooseTarget,
  prepareNewTaskInput: workbench.prepareNewTaskInput,
  showTarget: workbench.showTaskInput,
  showPage: workbench.showReferencePage,
  notifySuccess: (result) => {
    if (result.kind === 'view')
      showSelectionReferenceResult(message, (key, params) => translateBuddy(stores.applicationSettings.language.value, key, params), 'added', { target: result.target, isSplit: result.isSplit })
    else
      message.success(translateBuddy(stores.applicationSettings.language.value, result.kind === 'clipboard' ? 'desktop.chat.quoteCopied' : 'desktop.chat.quoteAddedToNewTask'))
  },
})
useExtensionContributions({ controller: workbench.controller, renderers: workbench.renderers, persistence: workbench.persistence, installed: extensions.installed, api: api.extensions, views: extensionViews, ui, ready: () => workbench.initialized, selectionReferences: workbench.selectionReferences, onQuoteResult: (result, context) => showSelectionReferenceResult(message, (key, params) => translateBuddy(stores.applicationSettings.language.value, key, params), result, context), receiveReference: extensionReferences.receive })
onScopeDispose(workbench.controller.subscribe(() => void nextTick(extensionViews.layout)))
const selectedTask = workbench.activeTask
const resources = useTaskResourcePanel({
  browserTabTasks: {
    title: id => taskIndex.index.tasks.value.find(task => task.id === id)?.title,
    loadTitles: async ids => new Map((await api.localChat.conversations.getHistoryEntries(ids)).map(({ conversation }) => [conversation.id, conversation.title])),
    revealTask: workbench.revealTask,
    revealDraft: workbench.openRecoveredDraft,
  },
  scopeSpaceIds: useTaskResourceSpaces({ controller: workbench.controller, pool: workbench.pool, tasks: taskIndex.index.tasks }),
  activeConversationId: workbench.activeTaskId,
  activeDraftId: computed(() => selectedTask.value?.workspace.composer.draftId.value ?? null),
  activeBranchId: computed(() => selectedTask.value?.workspace.session.activeBranchId.value ?? null),
  activeRunId: computed(() => selectedTask.value?.workspace.execution.activeRun.value?.id
    ?? selectedTask.value?.workspace.transcript.runs.value.findLast(run => run.branchId === selectedTask.value?.workspace.session.activeBranchId.value
      && run.purpose !== 'conversation.compaction')?.id ?? null),
  activeSpace: computed(() => selectedTask.value?.session.activeSpace.value ?? null),
  spaces: taskIndex.index.spaces,
  mode: computed(() => stores.applicationSettings.config.value?.desktop.contextPanelMode ?? 'task'),
  linkOpening: computed(() => stores.applicationSettings.config.value?.browser.linkOpening ?? 'in-app'),
  autoCollapse: computed(() => stores.applicationSettings.config.value?.desktop.contextPanelAutoCollapse ?? false),
  artifactFileRoot: artifactId => api.localChat.artifacts.resolveFileRoot({ artifactId }),
  taskVisible: computed(() => pages.current.value === 'lexora.tasks' || !!stores.applicationSettings.config.value?.desktop.contextPanelGlobal),
  control: api.contextPanel,
  browser: api.browser,
  guestCatalog,
  terminal: {
    api: {
      ...api.terminal,
      async create(target) {
        if (target.kind === 'draft') {
          const task = selectedTask.value
          await nextTick()
          if (task?.workspace.composer.draftId.value !== target.id || !await task.flushDrafts())
            throw new Error(translateBuddy(stores.applicationSettings.language.value, 'desktop.recovery.unsavedInput'))
        }
        return api.terminal.create(target)
      },
    },
    onError: error => message.error(translateBuddy(stores.applicationSettings.language.value, 'desktop.terminal.error', { reason: error instanceof Error ? error.message : String(error) })),
    confirmClose: (count, windowId) => {
      const language = stores.applicationSettings.language.value
      return confirmViewClose({
        title: translateBuddy(language, 'desktop.terminal.closeTitle'),
        content: translateBuddy(language, 'desktop.terminal.closeDetail', { count }),
        cancel: translateBuddy(language, 'common.cancel'),
        choices: [{ label: translateBuddy(language, 'desktop.terminal.endSession'), type: 'error' }],
      }, windowId)
    },
  },
  files: api.localChat.taskFiles,
  fileOpening: {
    ensureReady: fileOpening.ensureReady,
    resolve: fileOpening.resolve,
    open: async (resource, provider, current, signal) => {
      const prepared = await api.extensions.prepareFileOpening({ providerId: provider.id, location: 'standalone', source: resource.source })
      if (!current())
        return
      const id = await workbench.controller.open({ scheme: 'extension', id: JSON.stringify([resource.source, provider.id]), data: { extensionId: prepared.extensionId, viewType: prepared.viewType, resource: prepared.resource, ...(resource.source.kind === 'space' ? { fileTarget: { ...resource.source.target } } : {}) } }, resource.name, { viewType: prepared.viewType, location: 'context', signal, state: { version: 0, value: {}, ...(resource.context ? { contextSource: { ...resource.context } } : {}) } })
      if (!id)
        throw new Error('FILE_OPENER_UNAVAILABLE')
    },
  },
  revealOpenOfficeDocument: workbench.revealOpenOfficeDocument,
  closeContextViews: workbench.closeContextViews,
  prepareContextMove: createContextMovePreparation(
    () => Object.values(workbench.controller.layout.views),
    extensionViews,
    reason => message.warning(translateBuddy(stores.applicationSettings.language.value, reason === 'busy' ? 'desktop.context.busyBeforeMove' : 'desktop.context.saveBeforeMove')),
    (tabId, signal): Promise<boolean> => {
      const language = stores.applicationSettings.language.value
      return confirmViewClose({
        title: translateBuddy(language, 'desktop.context.reloadTitle'),
        content: translateBuddy(language, 'desktop.context.reloadDetail'),
        cancel: translateBuddy(language, 'common.cancel'),
        choices: [{ label: translateBuddy(language, 'desktop.context.reloadMove'), type: 'primary' }],
      }, getResources().groupOf(tabId), signal)
    },
  ),
  changeSets: computed(() => selectedTask.value?.workspace.transcript.changeSets.value ?? []),
  runOutputs: computed(() => selectedTask.value?.workspace.transcript.runOutputs.value ?? []),
  onError: error => message.error(error ? resolveLocalChatErrorMessage(error, stores.applicationSettings.language.value) : translateBuddy(stores.applicationSettings.language.value, 'desktop.context.controlFailed')),
  onInvalidFileLink: () => message.error(translateBuddy(stores.applicationSettings.language.value, 'desktop.fileLink.unavailable')),
})
onScopeDispose(registerResourceContributions(workbench.controller.registry, () => resources, () => stores.applicationSettings.language.value))
provideExecutionEnvironment({
  api: api.localChat.executions,
  ready: computed(() => stores.runtimeSupervisor.runtimeState.value.status === 'ready'),
  selectedTarget: computed(() => {
    if (!resources.isOpen.value)
      return null
    const tab = resources.activeTab.value
    const view = tab?.kind === 'view' ? workbench.controller.layout.views[tab.viewId] : null
    if (view?.resource.scheme !== 'execution')
      return null
    const target = executionTargetSchema.safeParse(view.resource.data)
    return target.success ? target.data : null
  }),
  open: async (target, label) => {
    const view = await workbench.controller.open({ scheme: 'execution', id: `${target.branchId}:${target.runId}`, data: { ...target } }, label)
    if (!view)
      throw new Error('Execution detail is unavailable')
    resources.openView(view, label, { conversationId: target.conversationId, runId: target.runId })
  },
  onError: () => message.error(translateBuddy(stores.applicationSettings.language.value, 'desktop.command.failed')),
})
watch(() => resources.activeTab.value?.id, () => {
  if (workbench.controller.context.values['focus.area'] !== 'context')
    return
  const tab = resources.activeTab.value
  if (tab?.kind === 'view')
    workbench.controller.focus(tab.viewId)
  else
    workbench.controller.focusContext()
}, { flush: 'sync' })
watch(() => workbench.initialized ? JSON.stringify(resources.snapshot()) : undefined, (snapshot) => {
  if (snapshot !== undefined)
    workbench.controller.setAuxiliary('context', JSON.parse(snapshot))
})
function getResources() {
  return resources
}
const capabilities = createDesktopCapabilities({ api, stores, selectedModel: computed(() => selectedTask.value?.workspace.composer.selectedModel.value ?? null), onAutomationRunFailure: error => message.error(error) })
useProvideExtensionContext({ data: createWorkbenchDataPort({ api: api.localChat, controller: workbench.controller, pool: workbench.pool }), capabilityStatus: { connectors: computed(() => capabilities.mcpSettings.connectors.value), buddies: buddyDirectory.buddies, defaultBuddyId: computed(() => buddyDirectory.catalog.value?.defaultBuddyId ?? null), loadConnectors: () => capabilities.mcpSettings.load() }, settingsLocation: settingsRegistry.extensionLocation, authoring: { author: computed(() => stores.applicationSettings.config.value?.desktop.pluginAuthor ?? ''), save: author => stores.applicationSettings.updateSettings({ desktop: { pluginAuthor: author } }) }, state: extensions, views: extensionViews, themeColors: desktopTheme.extensionColors, themeRevision: desktopTheme.revision, anchors, ui, workbench: pages.context, language: stores.applicationSettings.language, isDark: desktopTheme.isDark, startCreation: prompt => workbench.startTaskWithSkill('plugin-creator', prompt), startSkillCreation: prompt => workbench.startTaskWithSkill('skill-creator', prompt), endInteraction: id => workbench.controller.interactions.end(id), focusView: (id) => {
  workbench.controller.focus(id)
} })
function onSpaceCreated(id: string) {
  return workbench.newTask({ spaceId: id })
}
async function onSpaceArchived(id: string) {
  if (router.currentRoute.value.path === '/tasks' && selectedTask.value?.session.spaceId.value === id)
    await workbench.newTask({ spaceId: null })
}
async function beforeTaskMove(id: string) {
  return await workbench.pool.peek({ scheme: 'task', id, data: {} })?.flushDrafts() ?? true
}
function beforeTaskDelete(id: string) {
  return workbench.prepareTaskDeletion(id)
}
function onTaskRemoved(id: string, source?: 'history' | 'archive') {
  return workbench.discardTask(id, { openDraftIfEmpty: source === 'history' })
}
watch(taskIndex.errorMessage, (error) => {
  if (error) {
    message.error(error)
    taskIndex.dismissError()
  }
})
watch(stores.modelProviders.modelProviderError, (error) => {
  if (!error)
    return
  message.error(error)
  stores.modelProviders.clearModelProviderError()
})
const shell = useDesktopShellState(api)
const lifecycle = useDesktopLifecycle({
  api,
  appState,
  automations: capabilities.automations,
  shell,
  taskIndex,
  prepareSurface: async () => {
    await router.isReady()
    void extensions.refresh()
    await workbench.initialize()
  },
  flushSurface: async () => {
    resources.flushTreeViews()
    await nextTick()
    return workbench.flush()
  },
  prepareQuit: extensionViews.prepareAllClose,
  refreshSurface: workbench.pool.refresh.bind(workbench.pool),
})
const shortcuts = useDesktopKeybindings(workbench.controller.registry, stores.applicationSettings, () => shell.appInfo.value?.platform ?? 'linux')
const { ready } = lifecycle
provide(runtimeAvailabilityKey, { loading: lifecycle.loading, maintenance: lifecycle.maintenance, failed: lifecycle.failed, language: stores.applicationSettings.language, retry: lifecycle.retry })
const navigation = useDesktopNavigation({
  router,
  ready,
  isReady: () => lifecycle.dataReady.value,
  activeViewId: workbench.activeViewId,
  activeBranchId: computed(() => workbench.readableTask.value?.workspace.session.activeBranchId.value ?? null),
  session: {
    activeTaskId: workbench.activeTaskId,
    spaceId: computed(() => selectedTask.value?.session.spaceId.value ?? (workbench.activeResource.value?.data.spaceId as string | null | undefined) ?? null),
    navigationVersion: () => workbench.navigationVersion,
    openTask: workbench.revealTask,
    startTask: spaceId => workbench.newTask({ spaceId }),
  },
  notifications: stores.notifications,
  openUpdate: stores.updates.openDetails,
  showSiteNotice: stores.siteFeed.show,
  getRun: api.localChat.runs.get,
  activateRunBranch: async (run) => {
    const task = workbench.readableTask.value
    if (task?.session.activeTaskId.value !== run.conversationId)
      return false
    return task.workspace.session.activeBranchId.value === run.branchId
      || await task.workspace.transcript.activateBranch(run.branchId)
  },
  onError: (error) => {
    const key = error instanceof Error && error.message === 'DESKTOP_NOTIFICATION_BRANCH_UNAVAILABLE'
      ? 'desktop.notification.branchUnavailable'
      : error instanceof Error && error.message === 'DESKTOP_NOTIFICATION_NOT_READY'
        ? 'desktop.notification.notReady'
        : 'desktop.command.failed'
    message.error(translateBuddy(stores.applicationSettings.language.value, key))
  },
})
useProvideBrowserDraftAttachmentHost(createBrowserDraftAttachmentHost({
  references: workbench.selectionReferences,
  controller: workbench.controller,
  pool: workbench.pool,
  taskIndex,
  router,
  chooseTarget,
  prepareNewTaskInput: workbench.prepareNewTaskInput,
  showTaskInput: workbench.showTaskInput,
  openTask: conversationId => navigation.openTask(conversationId),
}))
const { notificationTarget } = navigation
let stopOpenTarget: (() => void) | undefined
watch(lifecycle.dataReady, (ready) => {
  stopOpenTarget?.()
  stopOpenTarget = ready ? api.app.onOpenTarget(navigation.openTarget) : undefined
}, { immediate: true })
onScopeDispose(() => stopOpenTarget?.())
const browserGuestHost = useTemplateRef<DesktopBrowserGuestSurfaceHost>('browserGuestHost')
const browserGuests = useBrowserGuestHost(browserGuestHost)
onScopeDispose(workbench.controller.subscribe(() => void nextTick(() => browserGuests.layout?.())))
const toggleSidebar = () => void taskIndex.index.sidebar.setCollapsed(!taskIndex.index.sidebar.collapsed.value)
const profileConfig = computed(() => stores.applicationSettings.config.value?.desktop.profile ?? { avatar: '', deviceName: '', userName: '' })
async function updateProfile(patch: Partial<DesktopUserProfileConfig>) {
  const saved = await stores.applicationSettings.updateSettings({ desktop: { profile: patch } })
  if (saved)
    message.success(translateBuddy(stores.applicationSettings.language.value, 'desktop.account.saveSuccess'))
  return saved
}

const onboarding = useDesktopOnboarding({
  settings: stores.applicationSettings,
  providers: stores.modelProviders,
  buddies: buddyDirectory,
  onComplete: async () => {
    try {
      await workbench.ensureInitialDraft()
    }
    catch {
      // Keep the deferral marker. Routing stays available and the next startup retries the empty draft.
    }
    await navigation.navigate(desktopRouteLocations.tasks())
  },
})
const featureDiscovery = useFeatureDiscovery({
  settings: stores.applicationSettings,
  appInfo: shell.appInfo,
  visit: async (id) => {
    const location = {
      'npc-team': desktopRouteLocations.buddies(buddyDirectory.catalog.value?.defaultBuddyId),
      'additional-directories': desktopRouteLocations.tasks(),
      'network-permissions': desktopRouteLocations.settings('browser'),
      'follow-up-behavior': desktopRouteLocations.settings('runtime'),
      'codemode-concurrency': desktopRouteLocations.settings('runtime'),
      'speech-settings': desktopRouteLocations.settings('speech'),
      'image-settings': desktopRouteLocations.settings('models'),
    }[id]
    await navigation.navigate(location)
    if (router.currentRoute.value.path !== router.resolve(location).path)
      return false
    return id === 'additional-directories' ? taskIndex.index.sidebar.setCollapsed(false) : true
  },
  onError: () => message.error(translateBuddy(stores.applicationSettings.language.value, 'desktop.command.failed')),
})
watch(() => router.currentRoute.value.fullPath, () => featureDiscovery.routeChanged())
const shellBindings: DesktopShellBindings = {
  onboarding,
  featureDiscovery,
  pages,
  shortcuts,
  contextPanelGlobal: computed(() => stores.applicationSettings.config.value?.desktop.contextPanelGlobal ?? false),
  contextPanelMode: computed(() => stores.applicationSettings.config.value?.desktop.contextPanelMode ?? 'task'),
  workbench,
  resources,
  resourceContext: {
    getChangeOverview: api.localChat.changes.overview,
    files: api.localChat.spaces,
    getNodeDetail: api.localChat.conversations.getNodeDetail,
    getChangeSet: api.localChat.changes.get,
    readArtifactText: api.localChat.artifacts.readText,
    openArtifact: api.localChat.artifacts.openExternal,
  },
  lifecycle,
  appInfo: shell.appInfo,
  navigation,
  notifications: stores.notifications,
  taskIndex: taskIndex.index,
  toggleSidebar,
}
const userProfile = computed(() => resolveUserProfile(
  stores.applicationSettings.config.value?.desktop.profile,
  shell.appInfo.value,
))

const desktopUi = useProvideDesktopUi({
  developerToolsEnabled: computed(() => stores.applicationSettings.config.value?.desktop.developerToolsEnabled ?? false),
  isDark: desktopTheme.isDark,
  chat: computed(() => stores.applicationSettings.config.value?.desktop.chat ?? DEFAULT_DESKTOP_CHAT_PREFERENCES),
  platform: shortcuts.platform,
  mentionShortcuts: computed(() => composerMentionShortcuts(shortcuts.bindings.value, shortcuts.platform.value)),
  language: stores.applicationSettings.language,
  sidebarCollapsed: taskIndex.index.sidebar.collapsed,
  userName: computed(() => userProfile.value.userName),
})
onScopeDispose(registerTaskProjectionRenderer(desktopUi, buddyDirectory.profiles, desktopTheme.overrides))
useProvideTaskEnvironment({
  chatFind: workbench.chatFind,
  searchHistory: input => api.localChat.conversations.searchHistory(input),
  openSearchHit: navigation.openSearchHit,
  completeNotificationReveal: navigation.completeNotificationReveal,
  resources,
  browser: api.browser,
  preferredBrowserSource: computed(() => stores.applicationSettings.config.value?.browser.preferredSource ?? 'builtin'),
  browserGuests,
  clipboard: api.clipboard,
  conversationExport: createConversationExport({ api: api.localChat.conversations, clipboard: api.clipboard }),
  notificationTarget,
})
useProvideSettingsContext({
  openOnboarding: onboarding.open,
  featureDiscovery: { open: featureDiscovery.open, unreadCount: computed(() => featureDiscovery.unread.value.length) },
  registry: settingsRegistry,
  pluginSettings: usePluginSettings(extensions.installed, extensions.api),
  shortcuts,
  browser: api.browser,
  applicationSettings: stores.applicationSettings,
  appInfo: shell.appInfo,
  dataSettings: capabilities.dataSettings,
  storageUsage: stores.storageUsage,
  storage: stores.storage,
  cloudBackup,
  platformCapabilities: shell.platformCapabilities,
  profile: { config: profileConfig, update: updateProfile },
  providerSettings: stores.modelProviders,
  ready,
  webSettings: capabilities.webSettings,
  mcpSettings: capabilities.mcpSettings,
  prompts: api.localChat.prompts,
  writeClipboardText: text => api.clipboard.writeText(text),
  taskArchive: taskIndex.index.archive,
  taskArchiveSpaces: taskIndex.index.spaces,
  restoreSpace: taskIndex.index.restoreSpace,
  openTask: navigation.openTask,
})
useProvideSkillsContext({
  startCreation: (spaceId, prompt) => workbench.startTaskWithSkill('skill-creator', prompt, spaceId),
  writeClipboardText: text => api.clipboard.writeText(text),
  api: api.localChat.skills,
  spaces: taskIndex.index.spaces,
  ready,
})
useProvideAutomationContext({
  onTaskDeleted: onTaskRemoved,
  beforeTaskDelete,
  automations: capabilities.automations,
  openTask: navigation.openTask,
  providerSettings: stores.modelProviders,
  ready,
  refreshTasks: async () => {
    await taskIndex.index.refresh()
  },
  spaces: taskIndex.index.spaces,
})

watch(() => stores.applicationSettings.config.value?.desktop.language, (language) => {
  if (language)
    emit('languageChange', resolveBuddyLocale(language))
}, { immediate: true })
</script>

<template>
  <WorkbenchCloseConfirmation v-for="[key, prompt] in closeConfirmations" :key="key" :prompt="prompt" />
  <WorkbenchSurfaceHost v-slot="{ layout }">
    <DesktopBrowserGuestHost ref="browserGuestHost" :api="api.browser" :catalog="guestCatalog" :layout="layout" />
    <DesktopExtensionFrameHost :layout="layout" />
  </WorkbenchSurfaceHost>
  <DesktopExtensionOverlays />
  <DesktopExtensionReviewHost />
  <DesktopSkillReviewHost />
  <DesktopUpdateHost v-if="!onboarding.pending.value" :language="stores.applicationSettings.language.value" />
  <DesktopSiteNoticeHost :language="stores.applicationSettings.language.value" :site-feed="stores.siteFeed" />
  <slot :shell="shellBindings" />
</template>
