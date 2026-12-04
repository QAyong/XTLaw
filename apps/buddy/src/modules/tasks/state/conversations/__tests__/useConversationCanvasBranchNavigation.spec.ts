import type { LocalConversationBranch } from '@buddy-shared/conversation/conversationApi'
import type { LocalConversationTree, LocalConversationTreeNode } from '@buddy-shared/conversation/conversationTree'
import type { CanvasBranchActivation } from '../../../contracts'
import { deferred } from '@buddy-tests/deferred'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { isConversationNodeOnBranch, useConversationCanvasBranchNavigation } from '../useConversationCanvasBranchNavigation'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

function branch(id: string, parentBranchId: string | null, forkedFromMessageId: string | null): LocalConversationBranch {
  return { conversationId: 'conversation', createdAt: '2026-09-08T00:00:00.000Z', forkedFromMessageId, id, parentBranchId }
}

function node(input: Pick<LocalConversationTreeNode, 'id' | 'branchId' | 'parentId' | 'kind' | 'messageId' | 'active'>): LocalConversationTreeNode {
  return {
    ...input,
    runId: input.kind === 'answer' ? `run-${input.id}` : null,
    text: input.id,
    quotes: [],
    quoteCount: 0,
    attachments: [],
    attachmentCount: 0,
    artifacts: [],
    artifactCount: 0,
    metadata: null,
    status: null,
    toolCount: 0,
    attempts: [],
  }
}

function staleTree(): LocalConversationTree {
  const question = node({ id: 'question:first', branchId: 'branch-root', parentId: null, kind: 'question', messageId: 'message:first', active: true })
  const shared = node({ id: 'answer:shared', branchId: 'branch-root', parentId: question.id, kind: 'answer', messageId: 'message:shared', active: true })
  const laterQuestion = node({ id: 'question:later', branchId: 'branch-root', parentId: shared.id, kind: 'question', messageId: 'message:later', active: true })
  const laterAnswer = node({ id: 'answer:later', branchId: 'branch-root', parentId: laterQuestion.id, kind: 'answer', messageId: 'message:later-answer', active: true })
  const forkQuestion = node({ id: 'question:fork', branchId: 'branch-fork', parentId: shared.id, kind: 'question', messageId: 'message:fork', active: false })
  const siblingQuestion = node({ id: 'question:sibling', branchId: 'branch-sibling', parentId: question.id, kind: 'question', messageId: 'message:sibling', active: false })
  return {
    conversationId: 'conversation',
    activeBranchId: 'branch-root',
    headId: laterAnswer.id,
    nodes: [question, shared, laterQuestion, laterAnswer, forkQuestion, siblingQuestion],
  }
}

function fixture(activateBranch: (branchId: string) => Promise<CanvasBranchActivation>) {
  const scope = effectScope()
  scopes.push(scope)
  const activeConversationId = shallowRef<string | null>('conversation')
  const activeBranchId = shallowRef<string | null>('branch-fork')
  const branches = shallowRef<ReadonlyArray<LocalConversationBranch>>([
    branch('branch-root', null, null),
    branch('branch-fork', 'branch-root', 'message:shared'),
    branch('branch-sibling', 'branch-root', 'message:first'),
  ])
  const tree = shallowRef<LocalConversationTree | null>(staleTree())
  const navigation = scope.run(() => useConversationCanvasBranchNavigation({
    activeBranchId,
    activeConversationId,
    branches,
    tree,
    activateBranch,
  }))!
  return { activeBranchId, activeConversationId, branches, navigation, tree }
}

describe('conversation canvas branch navigation', () => {
  it('previews a shared ancestor without switching when the tree payload reflects the previous branch', () => {
    const activateBranch = vi.fn(async () => false)
    const f = fixture(activateBranch)
    f.navigation.select(f.tree.value!.nodes.find(item => item.id === 'answer:shared')!)

    expect(activateBranch).not.toHaveBeenCalled()
    expect(f.navigation.blocksSend.value).toBe(false)
    expect(f.navigation.status.value).toBeNull()
  })

  it('blocks sending after a failed branch activation and retries the selected answer branch', async () => {
    let f: ReturnType<typeof fixture>
    const activateBranch = vi.fn(async (branchId: string) => {
      if (activateBranch.mock.calls.length === 1)
        return false
      f.activeBranchId.value = branchId
      return true
    })
    f = fixture(activateBranch)
    const selected = f.tree.value!.nodes.find(item => item.id === 'answer:later')!
    f.navigation.select(selected)

    await vi.waitFor(() => expect(f.navigation.status.value?.state).toBe('failed'))
    expect(f.navigation.blocksSend.value).toBe(true)
    expect(activateBranch).toHaveBeenCalledExactlyOnceWith('branch-root')

    f.navigation.retry()
    await vi.waitFor(() => expect(f.activeBranchId.value).toBe('branch-root'))
    await vi.waitFor(() => expect(f.navigation.status.value).toBeNull())
    expect(f.navigation.blocksSend.value).toBe(false)

    const freshTree = {
      ...f.tree.value!,
      activeBranchId: 'branch-fork',
      nodes: f.tree.value!.nodes.map(item => ({ ...item, active: item.id === 'answer:shared' || item.id === 'question:first' })),
    }
    const staleSharedNode = f.tree.value!.nodes.find(item => item.id === 'answer:shared')!
    expect(isConversationNodeOnBranch(staleSharedNode, 'branch-fork', f.branches.value, freshTree)).toBe(true)
  })

  it('serializes rapid taps and activates the most recently selected branch', async () => {
    const firstActivation = deferred<void>()
    const calls: string[] = []
    let f: ReturnType<typeof fixture>
    const activateBranch = vi.fn(async (branchId: string) => {
      calls.push(branchId)
      if (branchId === 'branch-root')
        await firstActivation.promise
      f.activeBranchId.value = branchId
      return true
    })
    f = fixture(activateBranch)
    const nodes = f.tree.value!.nodes
    f.navigation.select(nodes.find(item => item.id === 'question:later')!)
    await vi.waitFor(() => expect(calls).toEqual(['branch-root']))
    f.navigation.select(nodes.find(item => item.id === 'question:sibling')!)
    expect(f.navigation.blocksSend.value).toBe(true)

    firstActivation.resolve()
    await vi.waitFor(() => expect(f.activeBranchId.value).toBe('branch-sibling'))
    await vi.waitFor(() => expect(f.navigation.status.value).toBeNull())
    expect(calls).toEqual(['branch-root', 'branch-sibling'])
    expect(f.navigation.blocksSend.value).toBe(false)
  })

  it('clears the selected canvas branch context on conversation navigation', () => {
    const activateBranch = vi.fn(async () => false)
    const f = fixture(activateBranch)
    f.navigation.select(f.tree.value!.nodes.find(item => item.id === 'question:later')!)
    f.activeConversationId.value = 'another-conversation'

    expect(f.navigation.status.value).toBeNull()
    expect(f.navigation.blocksSend.value).toBe(false)
  })

  it('accepts a routed activation without changing the source branch and releases send protection', async () => {
    const activation = deferred<void>()
    const activateBranch = vi.fn(async () => {
      await activation.promise
      return 'routed' as const
    })
    const f = fixture(activateBranch)
    f.navigation.select(f.tree.value!.nodes.find(item => item.id === 'answer:later')!)

    expect(f.navigation.blocksSend.value).toBe(true)
    expect(f.navigation.status.value).toEqual({ branchId: 'branch-root', nodeId: 'answer:later', state: 'pending' })
    activation.resolve()
    await vi.waitFor(() => expect(f.navigation.status.value).toBeNull())
    expect(f.activeBranchId.value).toBe('branch-fork')
    expect(f.navigation.blocksSend.value).toBe(false)
    expect(activateBranch).toHaveBeenCalledExactlyOnceWith('branch-root')
  })

  it('keeps send protection when a local activation reports success without adopting the branch', async () => {
    const activateBranch = vi.fn(async () => true)
    const f = fixture(activateBranch)
    f.navigation.select(f.tree.value!.nodes.find(item => item.id === 'answer:later')!)

    await vi.waitFor(() => expect(f.navigation.status.value?.state).toBe('failed'))
    expect(f.activeBranchId.value).toBe('branch-fork')
    expect(f.navigation.blocksSend.value).toBe(true)
  })

  it('does not let a concurrent branch change satisfy a local activation', async () => {
    const activation = deferred<void>()
    const activateBranch = vi.fn(async () => {
      await activation.promise
      return true
    })
    const f = fixture(activateBranch)
    f.navigation.select(f.tree.value!.nodes.find(item => item.id === 'answer:later')!)
    await vi.waitFor(() => expect(activateBranch).toHaveBeenCalledTimes(1))
    f.activeBranchId.value = 'branch-sibling'
    activation.resolve()

    await vi.waitFor(() => expect(f.navigation.status.value?.state).toBe('failed'))
    expect(f.navigation.blocksSend.value).toBe(true)
  })

  it('ignores a routed result once a newer branch or another conversation is selected', async () => {
    const firstActivation = deferred<void>()
    const calls: string[] = []
    let f: ReturnType<typeof fixture>
    const activateBranch = vi.fn(async (branchId: string) => {
      calls.push(branchId)
      if (branchId === 'branch-root') {
        await firstActivation.promise
        return 'routed' as const
      }
      f.activeBranchId.value = branchId
      return true
    })
    f = fixture(activateBranch)
    const nodes = f.tree.value!.nodes
    f.navigation.select(nodes.find(item => item.id === 'answer:later')!)
    await vi.waitFor(() => expect(calls).toEqual(['branch-root']))
    f.navigation.select(nodes.find(item => item.id === 'question:sibling')!)
    expect(f.navigation.status.value).toEqual({ branchId: 'branch-sibling', nodeId: 'question:sibling', state: 'pending' })
    expect(f.navigation.blocksSend.value).toBe(true)

    firstActivation.resolve()
    await vi.waitFor(() => expect(f.activeBranchId.value).toBe('branch-sibling'))
    await vi.waitFor(() => expect(f.navigation.status.value).toBeNull())
    expect(calls).toEqual(['branch-root', 'branch-sibling'])
    expect(f.navigation.blocksSend.value).toBe(false)

    const routedDuringConversationChange = deferred<void>()
    activateBranch.mockImplementation(async () => {
      await routedDuringConversationChange.promise
      return 'routed'
    })
    f.navigation.select(nodes.find(item => item.id === 'answer:later')!)
    await vi.waitFor(() => expect(activateBranch).toHaveBeenCalledTimes(3))
    f.activeConversationId.value = 'another-conversation'
    routedDuringConversationChange.resolve()
    await vi.waitFor(() => expect(f.navigation.isSwitching.value).toBe(false))
    expect(f.navigation.status.value).toBeNull()
    expect(f.navigation.blocksSend.value).toBe(false)
  })
})
