import type { LexoraDesktopApi } from '@buddy-electron/shared/desktopApi'
import type { BuddyCatalog } from '@buddy-shared/buddies/buddyApi'
import type { LocalConversation } from '@buddy-shared/conversation/conversationApi'
import type { BuddyPermissionMode } from '@buddy-shared/permissions/permissionMode'
import type { LocalRun } from '@buddy-shared/runs/runApi'
import type { JSONContent } from '@tiptap/core'
import type { Ref } from 'vue'
import type { OpenTaskBranch, TaskCapability } from '../contracts'
import type { TaskIndexController } from './task-index/useTaskIndex'
import type { ModelProvidersStore } from '@/modules/models'
import type { ApplicationSettings } from '@/modules/settings'
import type { ChatBlockerKind } from '@/modules/tasks/model/status/typing'
import type { createUserQuestionInteractionState } from '@/modules/tasks/state/runs/useUserQuestions'
import type { RuntimeSupervisorStore } from '@/platform/runtime/useRuntimeSupervisorStore'
import { DEFAULT_DESKTOP_CHAT_WELCOME_ITEMS } from '@buddy-electron/shared/desktopApi'
import { actorThreadId } from '@buddy-shared/conversation/actorThread'
import { getBuddyUserContentActorReferences } from '@buddy-shared/conversation/buddyUserContent'
import { BUDDY_DEFAULT_PERMISSION_MODE } from '@buddy-shared/permissions/permissionMode'
import { until } from '@vueuse/core'
import { computed, readonly, shallowRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { getChatComposerResourceIds } from '@/modules/prompt-input'
import { resolveChatComposerModelInputIssue } from '@/modules/tasks/model/composer/chatComposerModelCapability'
import {
  reconcileDismissedChatBlocker,
  resolveChatBlocker,
} from '@/modules/tasks/model/status/chatBlocker'
import { useActorInputTarget } from '@/modules/tasks/state/composer/useActorInputTarget'
import { useChatComposerInteractions } from '@/modules/tasks/state/composer/useChatComposerInteractions'
import { useComposerContextOptions } from '@/modules/tasks/state/composer/useComposerContextOptions'
import { useComposerResources } from '@/modules/tasks/state/composer/useComposerResources'
import { useChatApprovals } from '@/modules/tasks/state/runs/useChatApprovals'
import { useChatContextUsage } from '@/modules/tasks/state/runs/useChatContextUsage'
import { useChatExecution } from '@/modules/tasks/state/runs/useChatExecution'
import { useChatExecutionTree } from '@/modules/tasks/state/runs/useChatExecutionTree'
import { useChatRunSync } from '@/modules/tasks/state/runs/useChatRunSync'
import { useUserQuestions } from '@/modules/tasks/state/runs/useUserQuestions'
import { useTaskSpaces } from '@/modules/tasks/state/task-index/useTaskSpaces'
import { resolveLocalChatErrorMessage } from '@/shared/lib/localChatError'
import { createSessionContextOptions } from '../model/composer/sessionContextOptions'
import { createDraftScopeKey } from '../model/drafts/draftScope'
import { createHistoryInputRestorer } from './composer/restoreHistoryInput'
import { useChatConversations } from './conversations/useChatConversations'
import { useChatSession } from './conversations/useChatSession'
import { useConversationTree } from './conversations/useConversationTree'
import { useTaskMembers } from './conversations/useTaskMembers'
import { useChatDrafts } from './drafts/useChatDrafts'
import { useChatPermissionSettings } from './drafts/useChatPermissionSettings'
import { useTaskActorModel } from './drafts/useTaskActorModel'
import { useTaskDraftModelBinding } from './drafts/useTaskDraftModelBinding'
import { useTaskModelPersistence } from './drafts/useTaskModelPersistence'

import { useTaskModelSelection } from './drafts/useTaskModelSelection'
import { useTaskWorkspacePersistence } from './drafts/useTaskWorkspacePersistence'
import { useTaskLifecycle } from './useTaskLifecycle'

export interface UseTaskCapabilityOptions {
  questionInteraction?: ReturnType<typeof createUserQuestionInteractionState>
  buddyCatalog?: Readonly<Ref<BuddyCatalog | null>>
  index: TaskIndexController
  initialConversation?: LocalConversation | null
  prepareNewDraft?: () => Promise<void>
  initialTarget: { draftKey?: string, conversationId: string | null, branchId: string | null, pinnedBranchId?: string | null, spaceId: string | null }
  api: LexoraDesktopApi
  applicationSettings: ApplicationSettings
  modelProviders: ModelProvidersStore
  runtimeSupervisor: RuntimeSupervisorStore
  onDraftCommitted?: (draftId: string, conversationId: string) => void
  openBranch?: OpenTaskBranch
}

export function useTaskCapability(options: UseTaskCapabilityOptions): TaskCapability {
  const {
    api,
    applicationSettings,
    modelProviders,
    runtimeSupervisor,
  } = options
  const taskModels = useTaskModelSelection(modelProviders)
  const taskIndexData = options.index.data
  const { conversations } = taskIndexData
  const chatSession = useChatSession()
  chatSession.hydrate({ activeConversationId: options.initialTarget.conversationId, activeBranchId: options.initialTarget.branchId, spaceId: options.initialTarget.spaceId })
  const {
    activeBranchId,
    activeConversationId,
    branches,
    spaceId,
  } = chatSession
  const isSelectingFiles = shallowRef(false)
  const isClosing = shallowRef(false)
  const cancellingInput = shallowRef<{ runId: string, scopeKey: string } | null>(null)
  const errorMessage = shallowRef<string | null>(null)
  const dismissedChatBlockerKind = shallowRef<ChatBlockerKind | null>(null)
  const { language } = applicationSettings
  const welcomePreference = computed(() => (
    applicationSettings.config.value?.desktop.chat.welcome ?? 'random'
  ))
  const welcomeItems = computed(() => (
    applicationSettings.config.value?.desktop.chat.welcomeItems ?? [...DEFAULT_DESKTOP_CHAT_WELCOME_ITEMS]
  ))
  const welcomeEnabled = computed(() => applicationSettings.config.value?.desktop.chat.welcomeEnabled ?? true)
  const welcomeGreetingEnabled = computed(() => (
    applicationSettings.config.value?.desktop.chat.welcomeGreetingEnabled ?? true
  ))
  const welcomeCompanionEnabled = computed(() => (
    applicationSettings.config.value?.desktop.chat.welcomeCompanionEnabled ?? true
  ))
  const { t } = useBuddyI18n(language)
  const taskMarks = options.index.index.marks
  const getRunTerminationMessage = (errorCode: string | null) =>
    errorCode === 'SESSION_STORAGE_UNAVAILABLE'
      ? t('desktop.chat.sessionStorageUnavailable')
      : t('desktop.chat.runTerminated')
  const runSync = useChatRunSync({
    activeBranchId,
    activeConversationId,
    api: api.localChat,
    onError: setError,
    onEventLoadError: () => { errorMessage.value = t('desktop.chat.eventLoadFailed') },
  })
  const conversationReady = computed(() => !runSync.isLoadingConversation.value && !runSync.conversationLoadFailed.value)
  const {
    approvals,
    changeSets,
    hasOlderMessages,
    isLoadingOlderMessages,
    messages,
    runEventBuckets,
    runSignalEvents,
    runOutputs,
    runs,
    timelineItems,
  } = runSync

  const executionTree = useChatExecutionTree({
    conversationId: activeConversationId,
    branchId: activeBranchId,
    ready: computed(() => runtimeSupervisor.runtimeState.value.status === 'ready' && conversationReady.value),
    rootRunIds: computed(() => runs.value.map(run => run.id)),
    api: api.localChat.executions,
    onError: setError,
  })
  const questions = useUserQuestions({
    interaction: options.questionInteraction,
    api: api.localChat.questions,
    conversationId: activeConversationId,
    branchId: activeBranchId,
    ready: computed(() => runtimeSupervisor.runtimeState.value.status === 'ready'),
  })
  const hasAvailableProvider = computed(() => modelProviders.providers.value.some(
    provider => provider.enabled && provider.status === 'available',
  ))
  const hasAvailableModels = computed(() => modelProviders.models.value.length > 0)
  const isModelUnavailable = computed(() =>
    taskModels.selectedModelId.value !== null && taskModels.selectedModel.value === null,
  )
  const chatBlocker = computed(() => resolveChatBlocker({
    hasAvailableProvider: hasAvailableProvider.value,
    hasAvailableModels: hasAvailableModels.value,
    hasSelectedModel: taskModels.selectedModel.value !== null,
    isModelUnavailable: isModelUnavailable.value,
    runtimeError: runtimeSupervisor.runtimeError.value,
    runtimeStatus: runtimeSupervisor.runtimeState.value.status,
  }))
  const visibleChatBlocker = computed(() => (
    chatBlocker.value?.kind === dismissedChatBlockerKind.value ? null : chatBlocker.value
  ))
  const draftScopeKey = computed(() => createDraftScopeKey({
    draftKey: options.initialTarget.draftKey,
    conversationId: activeConversationId.value,
    branchId: activeBranchId.value,
    spaceId: spaceId.value,
  }))
  let persistDraftChanges = () => {}
  const defaultPermissionMode = computed(() => (
    applicationSettings.config.value?.desktop.chat.permissionMode ?? BUDDY_DEFAULT_PERMISSION_MODE
  ))
  const drafts = useChatDrafts({
    defaultPermissionMode,
    onChange: () => persistDraftChanges(),
    targetKey: draftScopeKey,
    defaultActorId: getDefaultActorId,
  })
  const { composerContent, draft, draftId } = drafts
  const draftBuddyId = computed(() => drafts.participants.value?.leaderId ?? null)
  const addressedActorId = computed(() => {
    const actors = getBuddyUserContentActorReferences(drafts.load(drafts.targetKey.value).content)
    return actors.length === 1 ? actors[0]!.actorId : null
  })
  const resolvedActorModel = shallowRef<{ conversationId: string | null, actorId: string | null, model: LocalConversation['modelSelection'] } | null>(null)
  const draftModelBinding = useTaskDraftModelBinding({
    drafts,
    isModelCatalogReady: computed(() => !modelProviders.isLoadingModelCatalog.value && modelProviders.models.value.length > 0),
    selection: taskModels,
    conversationModel: getActiveConversationModel,
  })
  const composerResources = useComposerResources({
    api: api.localChat.composerResources,
    draftId,
    getReferencedIds: drafts.resourceIdsForDraft,
    onError: setError,
    onLimitExceeded: () => errorMessage.value = t('desktop.chat.attachmentLimit'),
    onRejected: drafts.rejectResources,
  })
  watch([draftId, () => getChatComposerResourceIds(composerContent.value as JSONContent | null).join('\0')], ([id, references]) => {
    if (references)
      void composerResources.restore(id).catch(setError)
  }, { immediate: true })
  const {
    activateDraftScope,
    activateGlobalDraft,
    activeConversation,
    applyConversation,
    listActiveOutline,
    openConversation,
    refreshBranches,
  } = useChatConversations({
    initialConversation: options.initialConversation,
    api: api.localChat,
    taskIndexData,
    clearError: () => errorMessage.value = null,
    onError: setError,
    persistWorkspaceState,
    restoreConversationModelSelection: draftModelBinding.restoreScope,
    runSync,
    selectDefaultModel: () => draftModelBinding.restoreScope(),
    session: chatSession,
  })
  const actorInput = useActorInputTarget({
    content: computed(() => drafts.load(drafts.targetKey.value).content),
    scopeKey: drafts.targetKey,
    defaultActorId: computed(getDefaultActorId),
    followUpBehavior: computed(() => applicationSettings.config.value?.desktop.chat.followUpBehavior ?? 'steer'),
    tree: executionTree,
  })
  // 任务被移入空间后，当前会话的空间随之更新。
  // The addressed actor's run on the active branch. Timeline rows from an ancestor or another branch stay visible, but Stop and queue must not target them.
  function addressedActiveRun(source: readonly LocalRun[]) {
    const branchId = activeBranchId.value
    if (!branchId)
      return null
    const actorId = addressedActorId.value ?? activeConversation.value?.buddyId ?? draftBuddyId.value
    const active = source.filter(run => (run.status === 'queued' || run.status === 'running') && run.branchId === branchId)
    return actorId ? active.find(run => run.buddyId === actorId) ?? null : active.length === 1 ? active[0]! : null
  }
  const activeRun = computed(() => addressedActiveRun(runSync.executionRuns.value))
  const presentedActiveRun = computed(() => addressedActiveRun(runs.value))
  const stopSpaceFollow = api.localChat.conversations.onChanged((conversation) => {
    if (conversation.id !== activeConversationId.value)
      return
    applyConversation(conversation)
    chatSession.setSpaceId(conversation.spaceId)
    void refreshBranches().catch(setError)
  })
  const workspacePersistence = useTaskWorkspacePersistence({
    prepareNewDraft: options.prepareNewDraft,
    beforePersist: composerResources.whenAccepted,
    onDraftRestored: draftModelBinding.restoreOpenedDraft,
    initialModelSelection: draftModelBinding.initialModelSelection,
    api: api.localChat,
    drafts,
    getConversation: id => activeConversation.value?.id === id
      ? activeConversation.value
      : conversations.value.find(conversation => conversation.id === id) ?? null,
    onError: setError,
    session: chatSession,
  })
  persistDraftChanges = workspacePersistence.persistIfHydrated
  watch(spaceId, () => persistDraftChanges())
  function persistWorkspaceState() {
    return workspacePersistence.persist()
  }
  function getDefaultActorId() {
    return activeConversation.value?.buddyId ?? draftBuddyId.value ?? options.buddyCatalog?.value?.defaultBuddyId ?? null
  }
  function getActiveConversationModel() {
    const catalog = options.buddyCatalog?.value
    const id = addressedActorId.value ?? activeConversation.value?.buddyId ?? draftBuddyId.value ?? catalog?.defaultBuddyId
    const resolved = resolvedActorModel.value
    const memberModel = id === activeConversation.value?.buddyId ? activeConversation.value?.modelSelection : resolved?.conversationId === activeConversationId.value && resolved?.actorId === id ? resolved?.model : null
    return memberModel ?? catalog?.buddies.find(buddy => buddy.id === id)?.settings.model ?? null
  }
  watch(addressedActorId, () => draftModelBinding.restoreScope(getActiveConversationModel()), { flush: 'sync' })
  watch(() => [activeConversation.value?.buddyId ?? draftBuddyId.value, draftId.value] as const, ([actorId, id], [previousActorId, previousId]) => {
    if (id === previousId && actorId !== previousActorId && !addressedActorId.value)
      drafts.setModelSelection(null)
  }, { flush: 'sync' })
  const taskSpaces = useTaskSpaces({
    activateDraftScope,
    index: options.index,
    draftId,
    onError: setError,
    persistWorkspaceState,
    spaceId,
    selectDefaultModel: () => draftModelBinding.restoreScope(),
  })
  const {
    activeSpace,
    createSpace,
    activateSpaceDraft,
  } = taskSpaces
  const archived = computed(() => !!activeConversation.value?.archivedAt || !!activeSpace.value?.archivedAt)
  watch(activeSpace, (space, previous) => {
    if (!activeConversationId.value && previous && !previous.revokedAt && (!space || space.revokedAt))
      void activateGlobalDraft().catch(setError)
  })
  const taskMembers = useTaskMembers({
    api: api.localChat.conversations,
    conversationId: activeConversationId,
    leaderId: computed(() => getDefaultActorId()),
    ready: computed(() => runtimeSupervisor.runtimeState.value.status === 'ready' && workspacePersistence.restorationState.value === 'ready'),
    drafts,
    persist: persistWorkspaceState,
    language,
  })
  const { listContextOptions } = useComposerContextOptions({
    activeBranchId,
    activeConversationId,
    draftId,
    spaceId,
    sessionOptions: async (query, scope) => createSessionContextOptions({
      conversations: scope
        ? await api.localChat.conversations.list(101, { spaceId: scope.spaceId, query, excludeConversationId: activeConversationId.value ?? undefined })
        : query.trim() ? conversations.value : [],
      spaces: taskIndexData.spaces.value,
      activeConversationId: activeConversationId.value,
      query,
      scope,
      noSpaceTitle: t('desktop.chat.sessionReferencesNoSpace'),
      untitled: t('desktop.tasks.newTask'),
    }),
    listSources: api.localChat.composerResources.listSources,
    listSkills: api.localChat.skills.list,
    listBuddies: api.localChat.buddies.list,
    memberIds: taskMembers.memberIds,
  })
  const isSelectingBuddy = shallowRef(false)
  async function selectBuddy(buddyId: string) {
    if (isSelectingBuddy.value || !taskMembers.memberIds.value.includes(buddyId))
      return false
    const conversationId = activeConversationId.value
    const sourceDraftId = drafts.draftId.value
    if (!conversationId) {
      drafts.setParticipants({ leaderId: buddyId, actorIds: [...taskMembers.memberIds.value] })
      if (!addressedActorId.value)
        drafts.setModelSelection(null)
      draftModelBinding.restoreScope(getActiveConversationModel())
      return persistWorkspaceState()
    }
    isSelectingBuddy.value = true
    try {
      const conversation = await api.localChat.conversations.setBuddy(conversationId, buddyId)
      applyConversation(conversation)
      if (activeConversationId.value !== conversationId || drafts.draftId.value !== sourceDraftId)
        return true
      if (!addressedActorId.value)
        drafts.setModelSelection(null)
      draftModelBinding.restoreScope(getActiveConversationModel())
      return true
    }
    catch (error) {
      setError(error)
      return false
    }
    finally { isSelectingBuddy.value = false }
  }
  watch(() => options.buddyCatalog?.value?.revision, () => draftModelBinding.restoreScope(getActiveConversationModel()))
  const currentTitle = computed(() => activeConversation.value?.title?.trim()
    || t('desktop.tasks.newTask'))
  const permissionSettingsState = useChatPermissionSettings({
    activeConversation,
    activeConversationId,
    activeRun,
    applyConversation,
    api: api.localChat.conversations,
    drafts,
    onError: setError,
    persistWorkspaceState,
  })
  const {
    approvalViews,
    resolveApproval,
    resolvingApprovalActions,
    resolvingApprovalIds,
  } = useChatApprovals({
    api: api.localChat,
    approvals: computed(() => archived.value ? [] : approvals.value),
    onError: setError,
    refresh: runSync.refreshActiveConversation,
  })
  const inputActorId = computed(() => addressedActorId.value ?? activeConversation.value?.buddyId ?? draftBuddyId.value)
  const inputContextRunId = computed(() => actorInput.delivery.value?.mode === 'current'
    && actorInput.execution.value?.buddyId === inputActorId.value
    ? actorInput.target.value?.runId ?? null
    : null)
  const inputContextThreadId = computed(() => inputContextRunId.value
    ? actorInput.execution.value?.threadId ?? null
    : activeConversationId.value && inputActorId.value
      ? actorThreadId(activeConversationId.value, inputActorId.value)
      : null)
  const inputActorRunIds = computed(() => {
    if (inputContextRunId.value)
      return new Set([inputContextRunId.value])
    const branchRootIds = new Set(runs.value.filter(run => run.conversationId === activeConversationId.value
      && run.branchId === activeBranchId.value).map(run => run.id))
    return new Set(executionTree.records.value.filter(run => run.buddyId === inputActorId.value
      && run.threadId === inputContextThreadId.value && branchRootIds.has(run.rootRunId)).map(run => run.runId))
  })
  const inputMaintenanceRunIds = computed(() => new Set(runs.value
    .filter(run => run.buddyId === inputActorId.value && run.purpose === 'conversation.compaction')
    .map(run => run.id)))
  const contextUsageTracker = useChatContextUsage({
    ready: computed(() => conversationReady.value && workspacePersistence.restorationState.value === 'ready'),
    actorId: inputActorId,
    runId: inputContextRunId,
    threadId: inputContextThreadId,
    runRevision: computed(() => JSON.stringify([
      inputContextRunId.value
        ? executionTree.records.value.find(run => run.runId === inputContextRunId.value)?.updatedAt ?? null
        : null,
      runs.value.filter(run => inputMaintenanceRunIds.value.has(run.id)).map(run => [run.id, run.status, run.completedAt]),
      runSignalEvents.value.filter(event => event.type === 'context.compaction.completed'
        && inputMaintenanceRunIds.value.has(event.runId)).map(event => [event.runId, event.sequence]),
    ])),
    activeBranchId,
    activeConversationId,
    approvalPolicy: permissionSettingsState.approvalPolicy,
    api: api.localChat.context,
    draftId,
    executionProfile: permissionSettingsState.executionProfile,
    models: modelProviders.models,
    spaceId,
    runSignalEvents: computed(() => runSignalEvents.value.filter(event => inputActorRunIds.value.has(event.runId))),
    runtimeState: runtimeSupervisor.runtimeState,
    selectedEffort: taskModels.selectedEffort,
    selectedModel: taskModels.selectedModel,
    selectedServiceTier: taskModels.selectedServiceTier,
  })
  const { contextUsage } = contextUsageTracker
  const composerModelInputIssue = computed(() => resolveChatComposerModelInputIssue({
    model: taskModels.selectedModel.value,
    modelSelection: taskModels.currentSelection(),
    resourceIds: getChatComposerResourceIds(composerContent.value as JSONContent),
    resources: composerResources.resources.value,
  }))
  const composerInteractions = useChatComposerInteractions({ runs })
  const actorModel = useTaskActorModel({
    activeConversation,
    api: api.localChat.conversations,
    buddyCatalog: options.buddyCatalog,
    draftBuddyId,
    addressedActorId,
    restoreModel: (selection) => {
      resolvedActorModel.value = { conversationId: activeConversationId.value, actorId: addressedActorId.value ?? activeConversation.value?.buddyId ?? draftBuddyId.value, model: selection }
      if (drafts.modelSelection.value === null)
        taskModels.restoreConversationModelSelection(selection)
    },
    onError: setError,
  })
  const { selectChatModel, setChatEffort, setChatServiceTier, flushModelSelection, isUpdating: isUpdatingModel } = useTaskModelPersistence({
    target: actorModel.target,
    canUpdate: actorModel.canUpdate,
    persistTarget: actorModel.persistTarget,
    onPersisted: actorModel.refresh,
    activeConversationId,
    api: api.localChat.conversations,
    applyConversation,
    drafts,
    onError: setError,
    selection: taskModels,
  })
  const execution = useChatExecution({
    archived,
    branchActiveRun: computed(() => runSync.executionRuns.value.find(run => run.status === 'queued' || run.status === 'running') ?? null),
    actorInput,
    getNewBuddyId: () => activeConversationId.value ? undefined : draftBuddyId.value ?? undefined,
    flushModelSelection,
    activeRun,
    approvalPolicy: permissionSettingsState.approvalPolicy,
    api: api.localChat,
    canSendDraft: computed(() => !archived.value && !isSelectingBuddy.value && !isClosing.value && workspacePersistence.restorationState.value === 'ready' && composerModelInputIssue.value === null),
    taskIndexData,
    session: chatSession,
    drafts,
    draftScopeKey: drafts.targetKey,
    draftChangedMessage: () => t('desktop.chat.draftChanged'),
    executionProfile: permissionSettingsState.executionProfile,
    getRunTerminationMessage,
    isUpdatingPermissionSettings: permissionSettingsState.isUpdating,
    language,
    persistWorkspaceState,
    modelSelection: taskModels,
    onActionCommandRunStarted: composerInteractions.trackActionCommand,
    onDraftCommitted: options.onDraftCommitted,
    openBranch: options.openBranch,
    refreshBranches,
    selectComposerSource: composerResources.selectSource,
    runSync,
    setErrorMessage: message => errorMessage.value = message,
    runtimeSupervisor,
    unavailableCommandMessage: () => t('desktop.chat.commandUnavailable'),
  })
  const {
    activateBranch,
    activateCanvasBranch,
    canActivateBranch,
    canMutateBranch,
    canSend,
    pendingQueueActions,
    cancelQueuedMessage,
    steerQueuedMessage,
    cancelActiveRun,
    cancelEditUserMessage,
    editUserMessage,
    editingMessageId,
    isMutatingBranch,
    isSending,
    regenerateAssistant,
    send,
    submitEditedMessage,
  } = execution
  const queuedMessages = computed<typeof execution.queuedMessages.value>(() => {
    const items = execution.queuedMessages.value
    if (!items.length)
      return items
    const committedIds = new Set(messages.value.filter(message => message.role === 'user').map(message => message.id))
    const pending: (typeof items)[number][] = []
    for (const item of items) {
      if (!committedIds.has(item.id))
        pending.push(item)
    }
    return pending
  })
  const canUpdatePermissionSettings = computed(() => (
    !archived.value
    && permissionSettingsState.canUpdate.value
    && !isSending.value
    && !isMutatingBranch.value
  ))

  async function setPermissionMode(value: BuddyPermissionMode): Promise<boolean> {
    if (!canUpdatePermissionSettings.value)
      return false
    return permissionSettingsState.setPermissionMode(value)
  }

  const pinnedBranchId = computed(() => options.initialTarget.pinnedBranchId ?? null)
  const freshDraftId = options.prepareNewDraft ? options.initialTarget.draftKey : undefined
  const freshDraft = computed(() => !!freshDraftId && !activeConversationId.value && drafts.draftId.value === freshDraftId)
  const lifecycle = useTaskLifecycle({
    api: api.localChat,
    activeConversation,
    pinnedBranchId,
    clearError: () => errorMessage.value = null,
    onError: setError,
    refreshBranches,
    runSync,
    session: chatSession,
    taskIndex: taskIndexData,
    taskModels,
    restoreScopeModel: draftModelBinding.restoreScope,
    workspacePersistence,
  })

  watch(chatBlocker, (value) => {
    dismissedChatBlockerKind.value = reconcileDismissedChatBlocker(
      dismissedChatBlockerKind.value,
      value,
    )
  })

  async function selectAttachments() {
    if (isClosing.value)
      return
    const source = drafts.load(draftScopeKey.value)
    await lifecycle.initialLoad
    if (draftId.value !== source.draftId || !drafts.isEditorSessionCurrent(source))
      return
    isSelectingFiles.value = true
    try {
      const resourceIds = await composerResources.selectFiles(source.draftId)
      if (resourceIds.length)
        drafts.appendResourcePanel(source.draftId, resourceIds, source.editorSessionId)
    }
    catch (error) {
      setError(error)
    }
    finally {
      isSelectingFiles.value = false
    }
  }

  async function cancelInputWork() {
    const record = actorInput.execution.value
    const target = actorInput.target.value
    if (!target || record?.kind !== 'actor_child') {
      await cancelActiveRun()
      return
    }
    if (!record.canCancel || cancellingInput.value)
      return
    const pending = { runId: target.runId, scopeKey: draftScopeKey.value }
    cancellingInput.value = pending
    try {
      await api.localChat.executions.cancel(target)
    }
    catch (error) {
      if (!isClosing.value && draftScopeKey.value === pending.scopeKey)
        setError(error)
    }
    finally {
      cancellingInput.value = null
    }
  }

  function setError(error: unknown) {
    errorMessage.value = resolveLocalChatErrorMessage(error, language.value)
  }

  function dispose() {
    stopSpaceFollow()
    composerResources.dispose()
    lifecycle.dispose()
    workspacePersistence.dispose()
    draftModelBinding.dispose()
    actorModel.dispose()
    taskModels.dispose()
    contextUsageTracker.dispose()
    runSync.dispose()
  }

  function flushDrafts(): Promise<boolean> {
    return workspacePersistence.canLeaveUneditedHistory() ? Promise.resolve(true) : workspacePersistence.flushPending()
  }

  async function prepareClose(): Promise<boolean> {
    isClosing.value = true
    await until(() => isSending.value || isMutatingBranch.value || isSelectingFiles.value).toBe(false)
    if (!await flushDrafts()) {
      isClosing.value = false
      return false
    }
    await until(() => composerResources.resources.value.some(entry => entry.resource.state === 'importing')).toBe(false)
    const saved = await flushDrafts()
    if (!saved)
      isClosing.value = false
    return saved
  }

  function dismissChatBlocker() {
    if (visibleChatBlocker.value?.dismissible)
      dismissedChatBlockerKind.value = visibleChatBlocker.value.kind
  }

  async function startTask(spaceId: string | null): Promise<void> {
    if (spaceId === null) {
      await activateGlobalDraft()
      return
    }
    await activateSpaceDraft(spaceId)
  }

  const index = { ...options.index.index, createSpace }

  const session = {
    navigationVersion: chatSession.generation,
    activeSpace: readonly(activeSpace),
    activeTask: readonly(activeConversation),
    activeTaskId: readonly(activeConversationId),
    currentTitle: readonly(currentTitle),
    openTask: openConversation,
    spaceId: readonly(spaceId),
    startTask,
  } as const

  const chatWorkspaceSession = {
    selectedBuddyId: computed(() => getDefaultActorId()),
    members: taskMembers,
    isSelectingBuddy: readonly(isSelectingBuddy),
    selectBuddy,
    activeBranchId: readonly(activeBranchId),
    activeConversation: readonly(activeConversation),
    activeConversationId: readonly(activeConversationId),
    activeSpace: readonly(activeSpace),
    currentTitle: readonly(currentTitle),
    listActiveOutline,
    openConversation,
    spaceId: readonly(spaceId),
  } as const

  const tree = useConversationTree({
    api: api.localChat.conversations,
    onRunEvent: api.localChat.chat.onRunEvent,
    getRun: api.localChat.runs.get,
    conversationId: activeConversationId,
    branchId: activeBranchId,
    ready: computed(() => runtimeSupervisor.runtimeState.value.status === 'ready'),
    language,
  })
  const workspace = {
    executionTree,
    questions,
    marks: taskMarks,
    tree,
    context: {
      getChangeOverview: api.localChat.changes.overview,
      files: api.localChat.spaces,
      getNodeDetail: api.localChat.conversations.getNodeDetail,
      getChangeSet: api.localChat.changes.get,
      readArtifactText: api.localChat.artifacts.readText,
      openArtifact: api.localChat.artifacts.openExternal,
    },
    composer: {
      restoreHistoryInput: createHistoryInputRestorer({
        scope: () => execution.composerTarget.current.value,
        draftId: () => draftId.value,
        memberIds: () => taskMembers.memberIds.value,
        conversations: api.localChat.conversations,
        selectSource: composerResources.selectSource,
      }),
      target: execution.composerTarget.current,
      composerContent,
      contextUsage: readonly(contextUsage),
      dismissInteraction: composerInteractions.dismissInteraction,
      draft: readonly(draft),
      draftId: readonly(draftId),
      editorKey: readonly(drafts.editorKey),
      resources: composerResources.resources,
      rejectedResourceIds: composerResources.rejectedIds,
      beginImport: (files: readonly File[], origin?: 'file' | 'clipboard') => !isClosing.value && lifecycle.hasCompletedInitialLoad.value ? composerResources.begin(files, origin) : [],
      importPastedText: (text: string) => !isClosing.value && lifecycle.hasCompletedInitialLoad.value ? composerResources.importText(text) : Promise.resolve(null),
      readResourceText: composerResources.readText,
      selectSource: composerResources.selectSource,
      selectSources: composerResources.selectSources,
      importFileSnapshot: (file: File) => !isClosing.value && lifecycle.hasCompletedInitialLoad.value ? composerResources.importFileSnapshot(file) : Promise.resolve(null),
      retryResource: composerResources.retry,
      canUpdatePermissionSettings: readonly(canUpdatePermissionSettings),
      isUpdatingPermissionSettings: permissionSettingsState.isUpdating,
      isSelectingFiles: readonly(isSelectingFiles),
      interaction: composerInteractions.interaction,
      listContextOptions,
      async setDeepSearch(deepSearch: boolean) {
        if (!await applicationSettings.updateSettings({ desktop: { chat: { deepSearch } } }))
          errorMessage.value = t('desktop.settings.saveFailed')
      },
      models: modelProviders.models,
      isLoadingModel: actorModel.isLoading,
      isUpdatingModel,
      providers: modelProviders.providers,
      selectedEffort: taskModels.selectedEffort,
      selectedModel: taskModels.selectedModel,
      selectedModelId: taskModels.selectedModelId,
      selectedServiceTier: taskModels.selectedServiceTier,
      selectAttachments,
      selectModel: selectChatModel,
      setSelectedEffort: setChatEffort,
      setSelectedServiceTier: setChatServiceTier,
      permissionMode: permissionSettingsState.permissionMode,
      setPermissionMode,
      updateComposerContent: (text: string, content: JSONContent | null) => {
        const restoration = workspacePersistence.restorationState.value
        if (!isClosing.value && restoration !== 'conflict' && restoration !== 'pending') {
          drafts.updateComposerContent(text, content)
        }
      },
    },
    execution: {
      isActorInput: computed(() => actorInput.mailboxTarget.value !== null),
      inputExecution: actorInput.execution,
      inputDelivery: actorInput.delivery,
      activeRun: readonly(presentedActiveRun),
      approvalViews: readonly(approvalViews),
      canActivateBranch: readonly(canActivateBranch),
      canMutateBranch: readonly(canMutateBranch),
      canSend: readonly(canSend),
      queuedMessages,
      queueRecipientNames: computed(() => new Map([
        ...executionTree.records.value.map(record => [record.buddyId, record.buddyName] as const),
        ...(options.buddyCatalog?.value?.buddies ?? []).map(buddy => [buddy.id, buddy.name] as const),
      ])),
      pendingQueueActions,
      cancelQueuedMessage,
      steerQueuedMessage,
      cancelActiveRun: cancelInputWork,
      cancelEditUserMessage,
      editUserMessage,
      beginFollowup: execution.beginFollowup,
      cancelFollowup: execution.cancelFollowup,
      editingMessageId,
      isMutatingBranch: readonly(isMutatingBranch),
      isSending: readonly(isSending),
      submissionRevision: execution.submissionRevision,
      stoppingRunId: computed(() => cancellingInput.value?.scopeKey === draftScopeKey.value
        && cancellingInput.value.runId === actorInput.target.value?.runId
        ? cancellingInput.value.runId
        : execution.stoppingRunId.value),
      regenerateAssistant,
      resolveApproval,
      resolvingApprovalActions: readonly(resolvingApprovalActions),
      resolvingApprovalIds: readonly(resolvingApprovalIds),
      send,
      submitEditedMessage,
    },
    language,
    session: chatWorkspaceSession,
    welcomePreference: readonly(welcomePreference),
    welcomeItems: readonly(welcomeItems),
    welcomeEnabled: readonly(welcomeEnabled),
    welcomeGreetingEnabled: readonly(welcomeGreetingEnabled),
    welcomeCompanionEnabled: readonly(welcomeCompanionEnabled),
    restoration: {
      freshDraft,
      state: workspacePersistence.restorationState,
      conflict: workspacePersistence.restorationConflict,
      restore: async () => {
        await workspacePersistence.restore()
      },
      resolveConflict: workspacePersistence.resolveConflict,
    },
    status: {
      isClosing: readonly(isClosing),
      canRestartRuntime: runtimeSupervisor.canRestartRuntime,
      dismissChatBlocker,
      dismissError: () => { errorMessage.value = null },
      errorMessage: readonly(errorMessage),
      isLoading: computed(() => lifecycle.isLoading.value || runSync.isLoadingConversation.value),
      conversationLoadFailed: runSync.conversationLoadFailed,
      retryConversation: () => runSync.refreshActiveConversation(),
      restartRuntime: runtimeSupervisor.restartRuntime,
      runtimeError: runtimeSupervisor.runtimeError,
      runtimeState: runtimeSupervisor.runtimeState,
      visibleChatBlocker: readonly(visibleChatBlocker),
    },
    transcript: {
      activateBranch,
      activateCanvasBranch,
      branches: readonly(branches),
      changeSets: readonly(changeSets),
      hasNewerMessages: runSync.hasNewerMessages,
      hasOlderMessages: readonly(hasOlderMessages),
      isLoadingOlderMessages: readonly(isLoadingOlderMessages),
      loadActivityDetail: runSync.loadActivityDetail,
      seekMessage: runSync.seekMessage,
      showLatest: runSync.showLatest,
      loadNewerMessages: runSync.loadNewerMessages,
      loadOlderMessages: runSync.loadOlderMessages,
      messages: readonly(messages),
      runEventBuckets: readonly(runEventBuckets),
      runSignalEvents: readonly(runSignalEvents),
      runOutputs: readonly(runOutputs),
      runs: readonly(runs),
      latestItemId: runSync.latestItemId,
      timelineItems: readonly(timelineItems),
    },
  } as const

  return {
    contextTarget: contextUsageTracker.target,
    prepareClose,
    cancelClose: () => isClosing.value = false,
    dispose,
    flushDrafts,
    index,
    initialize: lifecycle.initialize,
    language,
    refreshRuntimeDependentState: lifecycle.refreshRuntimeDependentState,
    session,
    workspace,
  }
}

export type { TaskCapability, TaskChatWorkspace } from '../contracts'
