import type { UseChatBranchMutationsOptions } from '../useChatBranchMutations'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { useChatBranchMutations } from '../useChatBranchMutations'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

function harness(openBranch?: UseChatBranchMutationsOptions['openBranch']) {
  const scope = effectScope()
  scopes.push(scope)
  const activeBranchId = shallowRef<string | null>('source')
  const activeConversationId = shallowRef<string | null>('conversation')
  const options = {
    activeRun: shallowRef(null),
    api: { chat: {}, conversations: { activateBranch: vi.fn() } },
    canSendDraft: shallowRef(true),
    composerTarget: { cancelFollowup: vi.fn(), editing: shallowRef(null) },
    drafts: {},
    isSending: shallowRef(false),
    isUpdatingPermissionSettings: shallowRef(false),
    language: shallowRef('zh-CN'),
    modelSelection: {},
    openBranch,
    persistWorkspaceState: vi.fn(async () => true),
    refreshBranches: vi.fn(async () => {}),
    runSync: {},
    runtimeSupervisor: { runtimeState: shallowRef({ status: 'ready' }) },
    selectComposerSource: vi.fn(),
    session: {
      activeBranchId,
      activeConversationId,
      branches: shallowRef([{ id: 'source' }, { id: 'target' }]),
      generation: () => 1,
      isCurrent: () => true,
      setActiveBranch: (branchId: string | null) => { activeBranchId.value = branchId },
    },
    setErrorMessage: vi.fn(),
    taskIndexData: {},
  } as unknown as UseChatBranchMutationsOptions
  const mutations = scope.run(() => useChatBranchMutations(options))!
  return { activeBranchId, mutations, openBranch }
}

describe('canvas branch activation result', () => {
  it('classifies a successful pane route without changing the source branch', async () => {
    const openBranch = vi.fn(async () => true)
    const { activeBranchId, mutations } = harness(openBranch)

    await expect(mutations.activateCanvasBranch('target')).resolves.toBe('routed')
    await expect(mutations.activateBranch('target')).resolves.toBe(true)

    expect(openBranch).toHaveBeenCalledTimes(2)
    expect(activeBranchId.value).toBe('source')
  })

  it('keeps a failed pane route and an already active branch on the boolean result', async () => {
    const openBranch = vi.fn(async () => false)
    const failed = harness(openBranch)
    await expect(failed.mutations.activateCanvasBranch('target')).resolves.toBe(false)
    await expect(failed.mutations.activateBranch('target')).resolves.toBe(false)

    const current = harness(vi.fn(async () => true))
    await expect(current.mutations.activateCanvasBranch('source')).resolves.toBe(true)
    expect(current.openBranch).not.toHaveBeenCalled()
  })
})
