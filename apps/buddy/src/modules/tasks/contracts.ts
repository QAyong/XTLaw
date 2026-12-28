import type { DesktopChatWelcomeItem, DesktopChatWelcomePreference, DesktopTaskPinnedItem, DesktopTaskSidebarSection } from '@buddy-electron/shared/desktopApi'
import type { LocalChatApi } from '@buddy-electron/shared/localChatApi'
import type { LocalChangeSetSummary } from '@buddy-shared/changes/changeApi'
import type { BuddyInputDelivery, LocalTurnStart } from '@buddy-shared/conversation/chatApi'
import type { LocalChatQueueItem } from '@buddy-shared/conversation/chatQueueApi'
import type { BuddyComposerDraftScope } from '@buddy-shared/conversation/composerDraft'
import type { BuddyComposerSource } from '@buddy-shared/conversation/composerResource'
import type { LocalContextUsageSnapshotRequest } from '@buddy-shared/conversation/contextApi'
import type { LocalConversation, LocalConversationBranch, LocalConversationSummary, LocalConversationTimelineItem, LocalMessage, LocalOutlineMessage } from '@buddy-shared/conversation/conversationApi'
import type { LocalConversationTree } from '@buddy-shared/conversation/conversationTree'
import type { HistorySearchInput, HistorySearchPage } from '@buddy-shared/conversation/historySearchApi'
import type { BuddyServiceTier, BuddyThinkingLevel } from '@buddy-shared/conversation/modelSelection'
import type { LocalTaskMark, LocalTaskMarkState, TaskMarkInput } from '@buddy-shared/conversation/taskMarkApi'
import type { LocalExecutionInputReceipt } from '@buddy-shared/executions/executionInputReceipt'
import type { ExecutionTarget, LocalExecution } from '@buddy-shared/executions/executionPresentationApi'
import type { LocalApproval } from '@buddy-shared/permissions/approvalApi'
import type { BuddyPermissionMode } from '@buddy-shared/permissions/permissionMode'
import type { LocalProvider, LocalRuntimeModelOption } from '@buddy-shared/providers/providerApi'
import type { LocalRun, LocalRunEvent, LocalRunOutput } from '@buddy-shared/runs/runApi'
import type { LocalBuddyServiceSupervisorState } from '@buddy-shared/runtime/serviceState'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { JSONContent } from '@tiptap/core'
import type { DeepReadonly, Ref } from 'vue'
import type { ExecutionGroups } from './model/executions/executionGroups'
import type { ChatApprovalDecision, ChatContextUsage, ChatRunEventBuckets } from './model/runs/typing'
import type { ChatBlocker } from './model/status/typing'
import type { RestoreHistoryInput } from './state/composer/restoreHistoryInput'
import type { ChatComposerInteraction, ComposerResourceView } from './state/composer/typing'
import type { DraftRestorationChoice, DraftRestorationConflict, DraftRestorationState } from './state/drafts/typing'
import type { UserQuestionsController } from './state/runs/useUserQuestions'
import type { SpaceDirectorySource, TaskSpaceInput } from './state/task-index/typing'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import type { ChatComposerContextOptions, ChatComposerSessionScope, ChatComposerSubmitPayload } from '@/modules/prompt-input'

type State<T> = Readonly<Ref<DeepReadonly<T>>>

export interface TaskMarks {
  items: State<readonly LocalTaskMark[]>
  states: State<ReadonlyMap<string, LocalTaskMarkState>>
  busy: State<boolean>
  loading: State<boolean>
  error: State<string | null>
  refresh: () => Promise<void>
  save: (input: TaskMarkInput, id?: string) => Promise<boolean>
  remove: (id: string) => Promise<boolean>
  assign: (conversationId: string, markId: string | null) => Promise<boolean>
  clear: (conversationId: string) => Promise<boolean>
  setRead: (conversationId: string, read: boolean) => Promise<boolean>
  readResult: (conversationId: string, resultRunId: string, readRevision: number) => Promise<void>
  beginVisit: (conversationId: string) => void
}

export type TaskSidebarActivity = LocalConversationSummary['activity'] | 'awaiting_answer'

export interface TaskHistory {
  search: (input: HistorySearchInput) => Promise<HistorySearchPage>
}

export interface TaskArchiveActions {
  ready: State<boolean>
  onChanged: (listener: () => void) => () => void
  archive: (id: string, expectedRevision?: number) => Promise<boolean>
  restore: (id: string, expectedRevision?: number) => Promise<boolean>
  delete: (id: string, expectedRevision?: number) => Promise<boolean>
  list: LocalChatApi['conversations']['listArchived']
  get: LocalChatApi['conversations']['get']
  getPolicy: LocalChatApi['conversations']['getArchivePolicy']
  setPolicy: LocalChatApi['conversations']['setArchivePolicy']
}

export interface TaskIndex {
  archive: TaskArchiveActions
  history: TaskHistory
  marks: TaskMarks
  pinnedItems: State<readonly DesktopTaskPinnedItem[]>
  setPinnedItems: (items: DesktopTaskPinnedItem[]) => Promise<boolean>
  sidebar: {
    collapsed: State<boolean>
    collapsedSections: State<ReadonlySet<DesktopTaskSidebarSection>>
    collapsedSpaceIds: State<ReadonlySet<string>>
    scrollAnchors: State<Readonly<Record<DesktopTaskSidebarSection, number>>>
    width: State<number | null>
    pruneSpaces: (validSpaceIds: ReadonlySet<string>) => void
    recordScrollAnchor: (section: DesktopTaskSidebarSection, index: number) => void
    setCollapsed: (collapsed: boolean) => Promise<boolean>
    setSectionExpanded: (section: DesktopTaskSidebarSection, expanded: boolean) => Promise<boolean>
    setSpaceExpanded: (spaceId: string, expanded: boolean) => Promise<boolean>
    setWidth: (width: number | null) => Promise<boolean>
  }
  activities: State<ReadonlyMap<string, TaskSidebarActivity>>
  spaces: State<readonly LocalSpace[]>
  tasks: State<readonly LocalConversationSummary[]>
  createSpace: (input: TaskSpaceInput) => Promise<boolean>
  updateSpace: (input: TaskSpaceInput & { spaceId: string }) => Promise<boolean>
  archiveSpace: (spaceId: string) => Promise<boolean>
  restoreSpace: (spaceId: string) => Promise<boolean>
  deleteSpace: (spaceId: string) => Promise<boolean>
  deleteTask: (taskId: string, expectedRevision: number) => Promise<void>
  renameTask: (taskId: string, title: string) => Promise<boolean>
  moveTaskToSpace: (taskId: string, spaceId: string) => Promise<boolean>
  selectSpaceDirectory: (source?: SpaceDirectorySource) => Promise<string | null>
  openSpaceDirectory: (spaceId: string) => Promise<boolean>
  refresh: () => Promise<void>
}

export interface TaskSession {
  navigationVersion: () => number
  activeSpace: State<LocalSpace | null>
  activeTask: State<LocalConversation | null>
  activeTaskId: State<string | null>
  currentTitle: State<string>
  spaceId: State<string | null>
  openTask: (taskId: string, signal?: AbortSignal) => Promise<void>
  startTask: (spaceId: string | null) => Promise<void>
}

export interface TaskWorkspaceSession {
  members: {
    memberIds: State<readonly string[]>
    busy: State<boolean>
    error: State<string>
    refresh: () => Promise<void>
    add: (id: string) => Promise<boolean>
    remove: (id: string) => Promise<boolean>
  }
  selectedBuddyId: State<string | null>
  isSelectingBuddy: State<boolean>
  selectBuddy: (buddyId: string) => Promise<boolean>
  activeBranchId: State<string | null>
  activeConversation: State<LocalConversation | null>
  activeConversationId: State<string | null>
  activeSpace: State<LocalSpace | null>
  currentTitle: State<string>
  spaceId: State<string | null>
  listActiveOutline: () => Promise<readonly LocalOutlineMessage[]>
  openConversation: (conversationId: string) => Promise<void>
}

export type OpenTaskBranch = (conversationId: string, branchId: string, options: { sourceBranchId: string, editMessageId?: string, beside?: boolean }) => Promise<boolean>

export type CanvasBranchActivation = boolean | 'routed'

export interface TaskComposer {
  restoreHistoryInput: RestoreHistoryInput
  target: State<BuddyComposerDraftScope>
  composerContent: Readonly<Ref<JSONContent>>
  contextUsage: State<ChatContextUsage | null>
  draft: State<string>
  draftId: State<string>
  editorKey: State<string>
  resources: Readonly<Ref<readonly ComposerResourceView[]>>
  rejectedResourceIds: ReadonlySet<string>
  canUpdatePermissionSettings: State<boolean>
  isUpdatingPermissionSettings: State<boolean>
  isSelectingFiles: State<boolean>
  interaction: State<ChatComposerInteraction | null>
  models: State<readonly LocalRuntimeModelOption[]>
  isLoadingModel: State<boolean>
  isUpdatingModel: State<boolean>
  providers: State<readonly LocalProvider[]>
  selectedEffort: State<BuddyThinkingLevel | null>
  selectedModel: State<LocalRuntimeModelOption | null>
  selectedModelId: State<string | null>
  selectedServiceTier: State<BuddyServiceTier | null>
  permissionMode: State<BuddyPermissionMode>
  beginImport: (files: readonly File[], origin?: 'file' | 'clipboard') => readonly string[]
  importPastedText: (text: string) => Promise<string | null>
  importFileSnapshot: (file: File) => Promise<string | null>
  readResourceText: (resourceId: string) => Promise<string>
  dismissInteraction: (id: string) => void
  setDeepSearch: (value: boolean) => Promise<void>
  listContextOptions: (fileQuery: string | null, deepSearch?: boolean, sessionScope?: ChatComposerSessionScope, entryKind?: 'file' | 'directory') => Promise<ChatComposerContextOptions>
  retryResource: (resourceId: string) => Promise<void>
  selectAttachments: () => Promise<void>
  selectModel: (modelId: string) => Promise<void>
  selectSource: (source: BuddyComposerSource, draftId?: string, pending?: readonly string[]) => Promise<string | null>
  setSelectedEffort: (effort: BuddyThinkingLevel | null) => Promise<void>
  setSelectedServiceTier: (tier: BuddyServiceTier | null) => Promise<void>
  setPermissionMode: (mode: BuddyPermissionMode) => Promise<boolean>
  updateComposerContent: (text: string, content: JSONContent | null) => void
}

export interface TaskExecution {
  inputDelivery: State<BuddyInputDelivery | undefined>
  isActorInput: State<boolean>
  inputExecution: State<LocalExecution | null>
  stoppingRunId: State<string | null>
  queuedMessages: State<readonly LocalChatQueueItem[]>
  queueRecipientNames: State<ReadonlyMap<string, string>>
  pendingQueueActions: State<ReadonlySet<string>>
  cancelQueuedMessage: (id: string) => Promise<void>
  steerQueuedMessage: (id: string) => Promise<void>
  beginFollowup: (target: Extract<BuddyComposerDraftScope, { kind: 'message_followup' }>) => Promise<boolean>
  cancelFollowup: () => void
  activeRun: State<LocalRun | null>
  approvalViews: State<readonly LocalApproval[]>
  canActivateBranch: State<boolean>
  canMutateBranch: State<boolean>
  canSend: State<boolean>
  editingMessageId: State<string | null>
  isMutatingBranch: State<boolean>
  isSending: State<boolean>
  submissionRevision: State<number>
  resolvingApprovalActions: State<ReadonlyMap<string, ChatApprovalDecision>>
  resolvingApprovalIds: State<ReadonlySet<string>>
  cancelActiveRun: () => Promise<void>
  cancelEditUserMessage: () => void
  editUserMessage: (messageId: string, sourceBranchId?: string) => Promise<boolean>
  regenerateAssistant: (runId: string, beforeApply?: (turn: LocalTurnStart) => void) => Promise<boolean>
  resolveApproval: (approvalId: string, decision: ChatApprovalDecision) => Promise<void>
  send: (payload: ChatComposerSubmitPayload | string) => Promise<boolean>
  submitEditedMessage: (payload: ChatComposerSubmitPayload) => Promise<boolean>
}

export interface TaskTranscript {
  branches: State<readonly LocalConversationBranch[]>
  changeSets: State<readonly LocalChangeSetSummary[]>
  hasNewerMessages: State<boolean>
  hasOlderMessages: State<boolean>
  isLoadingOlderMessages: State<boolean>
  messages: State<readonly LocalMessage[]>
  runEventBuckets: State<ChatRunEventBuckets>
  runSignalEvents: State<readonly LocalRunEvent[]>
  runOutputs: State<readonly LocalRunOutput[]>
  runs: State<readonly LocalRun[]>
  latestItemId: State<string | null>
  timelineItems: State<readonly LocalConversationTimelineItem[]>
  activateBranch: (branchId: string, beside?: boolean) => Promise<boolean>
  activateCanvasBranch: (branchId: string) => Promise<CanvasBranchActivation>
  loadActivityDetail: (details: readonly { runId: string, sequence: number }[]) => Promise<void>
  seekMessage: (id: string, current: () => boolean) => Promise<boolean>
  loadNewerMessages: () => Promise<boolean>
  showLatest: () => void
  loadOlderMessages: () => Promise<boolean>
}

export interface TaskStatus {
  isClosing: State<boolean>
  canRestartRuntime: State<boolean>
  conversationLoadFailed: State<boolean>
  retryConversation: () => Promise<void>
  errorMessage: State<string | null>
  isLoading: State<boolean>
  runtimeError: State<string | null>
  runtimeState: State<LocalBuddyServiceSupervisorState>
  visibleChatBlocker: State<ChatBlocker | null>
  dismissChatBlocker: () => void
  dismissError: () => void
  restartRuntime: () => Promise<boolean>
}

export interface TaskDraftRestoration {
  freshDraft?: State<boolean>
  state: State<DraftRestorationState>
  conflict: State<DraftRestorationConflict | null>
  restore: () => Promise<void>
  resolveConflict: (targetKey: string, choice: DraftRestorationChoice) => Promise<boolean>
}

export interface TaskConversationTree {
  data: State<LocalConversationTree | null>
  loading: State<boolean>
  error: State<string | null>
  refresh: () => Promise<void>
  setVisible: (value: boolean) => void
}

export interface TaskExecutionTree {
  groups: State<ExecutionGroups>
  records: State<readonly LocalExecution[]>
  inputs: State<readonly LocalExecutionInputReceipt[]>
  revision: State<number>
  ready: State<boolean>
  conversationId: State<string | null>
  branchId: State<string | null>
  byParent: State<ReadonlyMap<string, readonly LocalExecution[]>>
  target: (record: LocalExecution) => ExecutionTarget
  onError: (error: unknown) => void
  refresh: () => Promise<void>
  api: LocalChatApi['executions']
}

export interface TaskChatWorkspace {
  questions: UserQuestionsController
  executionTree: TaskExecutionTree
  marks: TaskMarks
  tree: TaskConversationTree
  restoration: TaskDraftRestoration
  context: {
    getChangeOverview: LocalChatApi['changes']['overview']
    files: Pick<LocalChatApi['spaces'], 'listDirectory' | 'searchDirectory' | 'readFile' | 'revealFile' | 'openFileExternal' | 'fileHistory' | 'acknowledgeFileOperation' | 'cancelFileOperation' | 'onFilesChanged'>
    getNodeDetail: LocalChatApi['conversations']['getNodeDetail']
    getChangeSet: LocalChatApi['changes']['get']
    readArtifactText: LocalChatApi['artifacts']['readText']
    openArtifact: LocalChatApi['artifacts']['openExternal']
  }
  composer: TaskComposer
  execution: TaskExecution
  language: State<BuddyLocale>
  session: TaskWorkspaceSession
  welcomePreference: State<DesktopChatWelcomePreference>
  welcomeItems: State<DesktopChatWelcomeItem[]>
  welcomeEnabled: State<boolean>
  welcomeGreetingEnabled: State<boolean>
  welcomeCompanionEnabled: State<boolean>
  status: TaskStatus
  transcript: TaskTranscript
}

export interface TaskCapability {
  contextTarget: Readonly<Ref<LocalContextUsageSnapshotRequest | null>>
  prepareClose: () => Promise<boolean>
  cancelClose: () => void
  index: TaskIndex
  language: State<BuddyLocale>
  session: TaskSession
  workspace: TaskChatWorkspace
  initialize: (mode?: 'reading' | 'interactive') => Promise<void>
  refreshRuntimeDependentState: (generationChanged?: boolean) => Promise<void>
  flushDrafts: () => Promise<boolean>
  dispose: () => void
}
export type { TaskResourcePanel } from './state/context-panel/useTaskResourcePanel'
