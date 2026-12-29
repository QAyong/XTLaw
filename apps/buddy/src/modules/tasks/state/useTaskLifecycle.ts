import type { LocalChatApi } from '@buddy-electron/shared/localChatApi'
import type { LocalConversation } from '@buddy-shared/conversation/conversationApi'
import type { Ref } from 'vue'
import type { ChatSession } from './conversations/useChatSession'
import type { TaskModelSelection } from './drafts/typing'
import type { useTaskWorkspacePersistence } from './drafts/useTaskWorkspacePersistence'
import type { ChatRunSync } from './runs/typing'
import type { TaskIndexData } from './task-index/useTaskIndexData'
import { readonly, shallowRef } from 'vue'

interface TaskLifecycleOptions {
  api: LocalChatApi
  activeConversation: Readonly<Ref<LocalConversation | null>>
  pinnedBranchId?: Readonly<Ref<string | null>>
  clearError: () => void
  onError: (error: unknown) => void
  refreshBranches: () => Promise<void>
  runSync: Pick<ChatRunSync, 'clearConversationState' | 'conversationLoadFailed' | 'handleRunEvent' | 'refreshActiveConversation'>
  session: ChatSession
  taskIndex: TaskIndexData
  taskModels: TaskModelSelection
  restoreScopeModel: (fallback: LocalConversation['modelSelection']) => void
  workspacePersistence: ReturnType<typeof useTaskWorkspacePersistence>
}

export function useTaskLifecycle(options: TaskLifecycleOptions) {
  const isLoading = shallowRef(true)
  let resolveInitialLoad: () => void
  const initialLoad = new Promise<void>((resolve) => {
    resolveInitialLoad = resolve
  })
  const hasCompletedInitialLoad = shallowRef(false)
  let isDisposed = false
  let initialization: Promise<void> | null = null
  let runtimeRefresh: Promise<void> | null = null

  function initialize(mode: 'reading' | 'interactive' = 'interactive'): Promise<void> {
    initialization ??= loadInitialState()
    return mode === 'reading' ? initialization : initialization.then(() => initialLoad)
  }

  async function loadInitialState() {
    isLoading.value = true
    options.clearError()
    const navigation = options.session.generation()
    const modelSelection = JSON.stringify(options.taskModels.currentSelection())
    const navigationReady = Promise.resolve().then(() => options.taskIndex.initialize())
    const branchReady = options.session.activeConversationId.value && !options.session.activeBranchId.value
      ? navigationReady.then(() => selectBranch(navigation))
      : Promise.resolve()
    const restored = options.workspacePersistence.restore(Promise.all([navigationReady, branchReady])).then((success) => {
      if (success)
        restoreConversationModel(navigation, modelSelection)
    }).catch((error) => {
      if (!isDisposed)
        options.onError(error)
    })
    const hasConversation = !!options.session.activeConversationId.value
    const branches = hasConversation ? branchReady.then(() => refreshBranches(navigation)) : Promise.resolve()
    const content = hasConversation
      ? branchReady.then(() => refreshTimeline(navigation))
      : Promise.resolve()
    void Promise.allSettled([content, restored, branches]).then(() => {
      if (!isDisposed)
        hasCompletedInitialLoad.value = true
      resolveInitialLoad()
    })
    try {
      await content
    }
    finally {
      isLoading.value = false
    }
  }

  function refreshRuntimeDependentState(generationChanged = false): Promise<void> {
    if (generationChanged)
      options.runSync.clearConversationState()
    if (runtimeRefresh)
      return runtimeRefresh
    runtimeRefresh = refreshRuntime().finally(() => runtimeRefresh = null)
    return runtimeRefresh
  }

  async function refreshRuntime() {
    if (options.workspacePersistence.restorationState.value === 'failed')
      options.clearError()
    const navigation = options.session.generation()
    const modelSelection = JSON.stringify(options.taskModels.currentSelection())
    try {
      await Promise.all([
        refreshConversationContent(navigation),
        options.workspacePersistence.restore().then((success) => {
          if (success)
            restoreConversationModel(navigation, modelSelection)
        }),
      ])
    }
    catch (error) {
      if (!isDisposed)
        options.onError(error)
    }
  }

  function restoreConversationModel(navigation: number, modelSelection: string) {
    if (!isDisposed && options.session.isCurrent(navigation) && options.session.activeConversationId.value
      && JSON.stringify(options.taskModels.currentSelection()) === modelSelection) {
      options.restoreScopeModel(options.activeConversation.value?.modelSelection ?? null)
    }
  }

  function selectBranch(navigation: number) {
    if (!isDisposed && options.session.isCurrent(navigation) && options.session.activeConversationId.value) {
      options.session.setActiveBranch(options.pinnedBranchId?.value
        ?? options.activeConversation.value?.activeBranchId ?? options.session.activeBranchId.value)
    }
  }

  async function refreshBranches(navigation: number) {
    if (isDisposed || !options.session.isCurrent(navigation) || !options.session.activeConversationId.value)
      return
    try {
      await options.refreshBranches()
    }
    catch (error) {
      if (!isDisposed && options.session.isCurrent(navigation))
        options.onError(error)
    }
  }

  async function refreshTimeline(navigation: number) {
    if (isDisposed || !options.session.isCurrent(navigation) || !options.session.activeBranchId.value)
      return
    try {
      await options.runSync.refreshActiveConversation({ waitForEvents: false })
    }
    catch (error) {
      // Keep the workspace and its draft mounted for a local retry.
      if (!options.runSync.conversationLoadFailed.value)
        throw error
    }
  }

  async function refreshConversationContent(navigation: number) {
    selectBranch(navigation)
    await Promise.all([refreshBranches(navigation), refreshTimeline(navigation)])
  }

  const sourceRevisions = new Map<string, number>()
  let contentRefresh: ReturnType<typeof setTimeout> | null = null
  function refreshCommittedContent(event: { sourceId: string, revision: number, conversationId: string }) {
    if (isDisposed || (sourceRevisions.get(event.sourceId) ?? 0) >= event.revision)
      return
    sourceRevisions.set(event.sourceId, event.revision)
    if (sourceRevisions.size > 16)
      sourceRevisions.delete(sourceRevisions.keys().next().value!)
    if (event.conversationId !== options.session.activeConversationId.value)
      return
    if (contentRefresh !== null)
      clearTimeout(contentRefresh)
    contentRefresh = setTimeout(() => {
      contentRefresh = null
      if (!isDisposed)
        void options.runSync.refreshActiveConversation().catch(options.onError)
    }, 100)
  }
  const stopTimeline = options.api.conversations.onTimelineChanged(refreshCommittedContent)
  const stopArtifacts = options.api.artifacts.onChanged(refreshCommittedContent)
  const stopChanges = options.api.changes.onChanged(refreshCommittedContent)
  const stopRunEventListener = options.api.chat.onRunEvent(event => options.runSync.handleRunEvent(event))

  return {
    hasCompletedInitialLoad: readonly(hasCompletedInitialLoad),
    initialLoad,
    initialize,
    isLoading: readonly(isLoading),
    refreshRuntimeDependentState,
    dispose() {
      isDisposed = true
      stopRunEventListener()
      stopTimeline()
      stopArtifacts()
      stopChanges()
      if (contentRefresh !== null)
        clearTimeout(contentRefresh)
      sourceRevisions.clear()
    },
  }
}
