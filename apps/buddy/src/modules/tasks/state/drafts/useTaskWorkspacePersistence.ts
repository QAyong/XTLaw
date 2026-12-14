import type { LexoraDesktopApi } from '@buddy-electron/shared/desktopApi'
import type { LocalComposerDraft } from '@buddy-shared/conversation/composerApi'
import type { LocalConversation } from '@buddy-shared/conversation/conversationApi'
import type { ChatDraftSnapshot, DraftRestorationChoice, DraftRestorationConflict, DraftRestorationState } from './typing'

import type { ChatSession } from '@/modules/tasks/state/conversations/useChatSession'
import type { useChatDrafts } from '@/modules/tasks/state/drafts/useChatDrafts'
import { createBuddyUserContent, getBuddyUserContentResourceIds } from '@buddy-shared/conversation/buddyUserContent'
import { buddyComposerDraftScopeKey } from '@buddy-shared/conversation/composerDraft'
import { computed, readonly, shallowRef, watch } from 'vue'
import { parseDraftScopeKey } from '../../model/drafts/draftScope'
import { createDraftValueFingerprint } from '../../model/drafts/draftValueFingerprint'

interface UseTaskWorkspacePersistenceOptions {
  prepareNewDraft?: () => Promise<void>
  beforePersist?: () => Promise<void>
  api: { composerDrafts: Pick<LexoraDesktopApi['localChat']['composerDrafts'], 'lookupBranch' | 'get' | 'open' | 'save'> }
  drafts: ReturnType<typeof useChatDrafts>
  getConversation: (conversationId: string) => LocalConversation | null
  onError: (error: unknown) => void
  onDraftRestored?: (targetKey: string) => void
  initialModelSelection?: (targetKey: string) => LocalComposerDraft['modelSelection']
  session: ChatSession
}

export function useTaskWorkspacePersistence(options: UseTaskWorkspacePersistenceOptions) {
  const restorationState = shallowRef<DraftRestorationState>('pending')
  const conflict = shallowRef<{ targetKey: string, remote: LocalComposerDraft } | null>(null)
  const restorationConflict = computed<DraftRestorationConflict | null>(() => {
    const current = conflict.value
    if (!current)
      return null
    const local = options.drafts.listSnapshots().find(snapshot => snapshot.targetKey === current.targetKey)
    if (!local)
      return null
    return {
      ...current,
      local,
      canUseLocal: local.draftId === current.remote.draftId || !getBuddyUserContentResourceIds(local.content).length,
    }
  })
  let restoration: Promise<boolean> | null = null
  let hasCapturedInitialDrafts = false
  const savedSpaces = new Map<string, string | null>()
  const initialDrafts = new Map<string, ChatDraftSnapshot>()
  let disposed = false
  let requestedVersion = 0
  let confirmedVersion = 0
  let inFlight: Promise<boolean> | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let maxWaitTimer: ReturnType<typeof setTimeout> | undefined

  function restore(navigationReady: Promise<unknown> = Promise.resolve()): Promise<boolean> {
    if (disposed)
      return Promise.resolve(false)
    if (restorationState.value === 'conflict')
      return Promise.resolve(false)
    if (restorationState.value === 'ready')
      return Promise.resolve(true)
    if (restoration)
      return restoration
    if (!hasCapturedInitialDrafts) {
      for (const snapshot of options.drafts.listSnapshots())
        initialDrafts.set(snapshot.targetKey, snapshot)
      hasCapturedInitialDrafts = true
    }
    restorationState.value = 'restoring'
    restoration = restoreWorkspace(navigationReady).finally(() => restoration = null)
    return restoration
  }

  function isReadOnlyTarget(targetKey: string): boolean {
    const scope = parseDraftScopeKey(targetKey)
    return 'conversationId' in scope && !!options.getConversation(scope.conversationId)?.archivedAt
  }

  const stopReadOnly = watch(() => isReadOnlyTarget(options.drafts.targetKey.value), (readOnly, previous) => {
    if (previous && !readOnly && !disposed) {
      restorationState.value = 'pending'
      void restore()
    }
  })

  async function restoreWorkspace(navigationReady: Promise<unknown>): Promise<boolean> {
    try {
      const targetKey = options.drafts.targetKey.value
      const scope = parseDraftScopeKey(targetKey)
      const [saved] = await Promise.all([
        scope.kind === 'conversation_branch' && !isReadOnlyTarget(targetKey)
          ? options.api.composerDrafts.lookupBranch({ conversationId: scope.conversationId, branchId: scope.branchId })
          : undefined,
        navigationReady,
        options.prepareNewDraft?.(),
      ])
      if (saved && buddyComposerDraftScopeKey(saved.scope) !== targetKey)
        throw new Error('DRAFT_SCOPE_MISMATCH')
      if (disposed)
        return false

      let unopened = options.drafts.listSnapshots().find(snapshot => snapshot.revision === null && !isReadOnlyTarget(snapshot.targetKey))
      while (unopened) {
        await ensureDraft(unopened.targetKey, true, unopened.targetKey === targetKey ? saved : null)
        if (disposed)
          return false
        unopened = options.drafts.listSnapshots().find(snapshot => snapshot.revision === null && !isReadOnlyTarget(snapshot.targetKey))
      }
      restorationState.value = 'ready'
      if (requestedVersion > confirmedVersion)
        return persist()
      return true
    }
    catch (error) {
      if (!disposed) {
        restorationState.value = error instanceof DraftRestorationConflictError ? 'conflict' : 'failed'
        // The workspace keeps its transcript and exposes a local retry action.
      }
      return false
    }
  }

  function readRecoveryDraft(snapshot: ChatDraftSnapshot, draftId: string) {
    const scope = parseDraftScopeKey(snapshot.targetKey)
    if (scope.kind === 'conversation_branch')
      return options.api.composerDrafts.lookupBranch({ conversationId: scope.conversationId, branchId: scope.branchId })
    if (scope.kind !== 'message_edit' && scope.kind !== 'message_followup')
      return options.api.composerDrafts.get(draftId)
    return options.api.composerDrafts.open({
      scope,
      draftId: crypto.randomUUID(),
      initialContent: createBuddyUserContent(),
      initialParticipants: snapshot.participants,
      initialExecutionConfig: { approvalPolicy: snapshot.approvalPolicy, executionProfile: snapshot.executionProfile },
      initialModelSelection: snapshot.modelSelection,
    })
  }

  async function resolveConflict(targetKey: string, choice: DraftRestorationChoice): Promise<boolean> {
    const pending = conflict.value
    const current = restorationConflict.value
    const isCurrent = () => !disposed && conflict.value === pending && !isReadOnlyTarget(targetKey)
    if (!current || current.targetKey !== targetKey || !isCurrent() || (choice === 'local' && !current.canUseLocal))
      return false
    const local = current.local
    try {
      let remote = await readRecoveryDraft(local, current.remote.draftId)
      if (!isCurrent() || !options.drafts.isUnchanged(local))
        return false
      if (!remote || buddyComposerDraftScopeKey(remote.scope) !== targetKey)
        return false
      if (remote.draftId !== current.remote.draftId || remote.revision !== current.remote.revision) {
        conflict.value = { targetKey, remote }
        return false
      }
      if (choice !== 'saved') {
        remote = await options.api.composerDrafts.save({
          draftId: remote.draftId,
          expectedRevision: remote.revision,
          content: choice === 'local' ? local.content : createBuddyUserContent(),
          executionConfig: choice === 'local' ? { approvalPolicy: local.approvalPolicy, executionProfile: local.executionProfile } : remote.executionConfig,
          modelSelection: choice === 'local' ? local.modelSelection : remote.modelSelection,
          participants: choice === 'local' ? local.participants : remote.participants,
        })
        if (!isCurrent())
          return false
        if (!options.drafts.isUnchanged(local)) {
          conflict.value = { targetKey, remote }
          return false
        }
      }
      if (!options.drafts.confirmOpen(local, remote))
        return false
      options.onDraftRestored?.(targetKey)
      initialDrafts.set(targetKey, options.drafts.snapshot(targetKey))
      conflict.value = null
      restorationState.value = 'pending'
      return restore()
    }
    catch (error) {
      if (!disposed)
        options.onError(error)
      return false
    }
  }

  function persist(): Promise<boolean> {
    if (restorationState.value !== 'ready' || disposed)
      return Promise.resolve(false)
    requestedVersion += 1
    return flush()
  }

  function flushPending(): Promise<boolean> {
    if (options.prepareNewDraft && restoration)
      return restoration.then(saved => saved && persist())
    if (restorationState.value !== 'ready' || disposed)
      return Promise.resolve(false)
    requestedVersion += 1
    return flush()
  }

  function flush(): Promise<boolean> {
    cancelScheduledSave()
    inFlight ??= drain().then((confirmed) => {
      inFlight = null
      return confirmed && confirmedVersion < requestedVersion ? flush() : confirmed
    })
    return inFlight
  }

  async function drain(): Promise<boolean> {
    try {
      while (confirmedVersion < requestedVersion) {
        await options.beforePersist?.()
        const version = requestedVersion
        for (const snapshot of options.drafts.listSnapshots())
          await persistSnapshot(snapshot)
        confirmedVersion = version
      }
      return true
    }
    catch (error) {
      if (!(error instanceof DraftRestorationConflictError))
        options.onError(error)
      return false
    }
    finally {
      cancelScheduledSave()
    }
  }

  async function ensureDraft(targetKey: string, restoring = false, saved: LocalComposerDraft | null = null): Promise<ChatDraftSnapshot> {
    let snapshot = options.drafts.snapshot(targetKey)
    if (snapshot.revision !== null)
      return snapshot
    const navigation = options.session.generation()
    const parsedScope = parseDraftScopeKey(targetKey)
    const scope = targetKey.startsWith('draft:')
      ? { kind: 'task' as const, draftId: snapshot.draftId, spaceId: options.session.spaceId.value }
      : parsedScope
    const remote = saved ?? await options.api.composerDrafts.open({
      draftId: snapshot.draftId,
      initialContent: snapshot.content,
      initialParticipants: snapshot.participants,
      initialExecutionConfig: {
        approvalPolicy: snapshot.approvalPolicy,
        executionProfile: snapshot.executionProfile,
      },
      initialModelSelection: snapshot.modelSelection ?? options.initialModelSelection?.(targetKey) ?? null,
      scope,
    })
    if (buddyComposerDraftScopeKey(remote.scope) !== targetKey)
      throw new Error('DRAFT_SCOPE_MISMATCH')
    if (remote.scope.kind === 'task') {
      savedSpaces.set(targetKey, remote.scope.spaceId)
      if (restoring && !disposed && options.session.isCurrent(navigation) && options.drafts.targetKey.value === targetKey)
        options.session.hydrate({ activeConversationId: null, activeBranchId: null, spaceId: remote.scope.spaceId })
    }
    if (restoring && disposed)
      return snapshot
    const current = options.drafts.listSnapshots().find(draft => draft.targetKey === targetKey)
    if (!current || current.editorSessionId !== snapshot.editorSessionId)
      return current ?? snapshot
    const initial = initialDrafts.get(targetKey)
    const preserveRecoveryEdits = restoring && (initial
      ? !options.drafts.isUnchanged(initial)
      : current.editVersion > 0)
    // A reopened task can carry an older saved input under the same stable draft ID.
    const competingInput = preserveRecoveryEdits && scope.kind === 'task'
      && JSON.stringify(remote.content) !== JSON.stringify(createBuddyUserContent())
      && JSON.stringify(remote.content) !== JSON.stringify(snapshot.content)
      && JSON.stringify(remote.content) !== JSON.stringify(current.content)
    if (competingInput || ((preserveRecoveryEdits || current.editVersion > 0) && current.draftId !== remote.draftId)) {
      conflict.value = { targetKey, remote }
      restorationState.value = 'conflict'
      throw new DraftRestorationConflictError()
    }
    if (options.drafts.confirmOpen(snapshot, remote, targetKey.startsWith('message-edit:') || preserveRecoveryEdits))
      options.onDraftRestored?.(targetKey)
    snapshot = options.drafts.snapshot(targetKey)
    return snapshot
  }

  async function persistSnapshot(submitted: ChatDraftSnapshot): Promise<void> {
    if (isReadOnlyTarget(submitted.targetKey))
      return
    let snapshot = submitted.revision === null
      ? await ensureDraft(submitted.targetKey)
      : submitted
    const scope = parseDraftScopeKey(snapshot.targetKey)
    if ('conversationId' in scope) {
      const conversation = options.getConversation(scope.conversationId)
      if (conversation) {
        options.drafts.setPermissionSettings({
          approvalPolicy: conversation.approvalPolicy,
          executionProfile: conversation.executionProfile,
        }, snapshot.targetKey)
        snapshot = options.drafts.snapshot(snapshot.targetKey)
      }
    }
    const taskSpace = scope.kind === 'task' ? options.session.spaceId.value : undefined
    if (options.drafts.isPersisted(snapshot) && (taskSpace === undefined || savedSpaces.get(snapshot.targetKey) === taskSpace))
      return
    const expectedRevision = requireRevision(snapshot.revision)
    try {
      const remote = await options.api.composerDrafts.save({
        spaceId: taskSpace,
        content: snapshot.content,
        participants: snapshot.participants,
        draftId: snapshot.draftId,
        executionConfig: {
          approvalPolicy: snapshot.approvalPolicy,
          executionProfile: snapshot.executionProfile,
        },
        expectedRevision,
        modelSelection: snapshot.modelSelection,
      })
      if (remote.scope.kind === 'task')
        savedSpaces.set(snapshot.targetKey, remote.scope.spaceId)
      options.drafts.confirmSave(snapshot, remote)
    }
    catch (error) {
      const remote = await options.api.composerDrafts.get(snapshot.draftId).catch(() => null)
      if (
        !remote
        || remote.draftId !== snapshot.draftId
        || buddyComposerDraftScopeKey(remote.scope) !== snapshot.targetKey
        || remote.revision <= expectedRevision
        || (taskSpace !== undefined && (remote.scope.kind !== 'task' || remote.scope.spaceId !== taskSpace))
      ) {
        throw error
      }
      if (!sameDraftValue(remote, snapshot)) {
        const current = options.drafts.listSnapshots().find(draft => draft.targetKey === snapshot.targetKey)
        if (disposed || current?.editorSessionId !== snapshot.editorSessionId || current.revision !== expectedRevision)
          throw error
        conflict.value = { targetKey: snapshot.targetKey, remote }
        restorationState.value = 'conflict'
        throw new DraftRestorationConflictError()
      }
      if (remote.scope.kind === 'task')
        savedSpaces.set(snapshot.targetKey, remote.scope.spaceId)
      options.drafts.confirmSave(snapshot, remote)
    }
  }

  function cancelScheduledSave() {
    clearTimeout(debounceTimer)
    clearTimeout(maxWaitTimer)
    debounceTimer = undefined
    maxWaitTimer = undefined
  }

  function persistIfHydrated() {
    if (disposed)
      return
    requestedVersion += 1
    if (restorationState.value !== 'ready')
      return
    if (inFlight)
      return
    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => void flush(), 300)
    maxWaitTimer ??= setTimeout(() => void flush(), 1_500)
  }

  return {
    dispose() {
      disposed = true
      stopReadOnly()
      cancelScheduledSave()
      if (restorationState.value === 'ready' && confirmedVersion < requestedVersion)
        void flush()
    },
    restore,
    resolveConflict,
    restorationConflict: readonly(restorationConflict),
    restorationState: readonly(restorationState),
    canLeaveUneditedHistory: () => restorationState.value !== 'ready' && !conflict.value
      && !!options.session.activeConversationId.value && options.drafts.listSnapshots().every(snapshot =>
      snapshot.editVersion === 0 && (snapshot.revision === null || options.drafts.isPersisted(snapshot))),
    flushPending,
    persist,
    persistIfHydrated,
  }
}

function requireRevision(revision: number | null): number {
  if (revision === null)
    throw new Error('Composer draft was not opened')
  return revision
}

function sameDraftValue(remote: LocalComposerDraft, snapshot: ChatDraftSnapshot): boolean {
  return createDraftValueFingerprint(remote) === createDraftValueFingerprint({
    content: snapshot.content,
    executionConfig: {
      approvalPolicy: snapshot.approvalPolicy,
      executionProfile: snapshot.executionProfile,
    },
    modelSelection: snapshot.modelSelection,
    participants: snapshot.participants,
  })
}

class DraftRestorationConflictError extends Error {}
