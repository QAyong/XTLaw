import type { ContextUsageSnapshotServiceOptions } from '../ContextUsageSnapshotService'
import { describe, expect, it, vi } from 'vitest'
import { BuddyAgentRunError } from '../../runs/runError'
import { ContextUsageSnapshotService } from '../ContextUsageSnapshotService'

function fixture(conversationId: string | null) {
  const input = {
    conversationId,
    branchId: 'branch',
    spaceId: 'space',
    draftId: 'draft',
    approvalPolicy: 'policy',
    executionProfile: 'workspace_write',
    modelSelection: { modelId: 'model', providerId: 'provider', reasoning: null, serviceTier: null },
  } as const
  const create = vi.fn().mockRejectedValue(new BuddyAgentRunError('WSL_UNAVAILABLE'))
  const service = new ContextUsageSnapshotService({
    drafts: { findById: () => null },
    conversations: {
      findById: () => ({ ...input, id: conversationId, deletedAt: null, buddyId: 'actor' }),
      listBranches: () => [{ id: input.branchId }],
    },
    models: { resolveSession: async () => ({ model: { id: 'model', provider: 'provider', contextWindow: 8192 } }) },
    definitions: { capture: async () => ({ definition: {} }) },
    getDefaultActorId: () => 'actor',
    blueprints: { createForConversation: create, createForDraft: create },
  } as unknown as ContextUsageSnapshotServiceOptions)
  return { create, snapshot: () => service.getSnapshot(input) }
}

describe('context previews for WSL directories', () => {
  it.each(['conversation', null])('reports pending without waking the distribution for %s', async (conversationId) => {
    const { create, snapshot } = fixture(conversationId)
    await expect(snapshot()).resolves.toMatchObject({ status: 'pending', reason: 'unavailable' })
    if (conversationId)
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ preview: true }))
  })

  it('does not hide revoked directory access', async () => {
    const { create, snapshot } = fixture('conversation')
    create.mockRejectedValueOnce(new BuddyAgentRunError('DIRECTORY_NOT_AUTHORIZED'))
    await expect(snapshot()).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
  })
})
