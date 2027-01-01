import type { LocalChatApi } from '@buddy-electron/shared/localChatApi'
import type { ComposerResourcesChanged } from '@buddy-shared/conversation/composerApi'
import type { BuddyComposerResource, BuddyComposerSource } from '@buddy-shared/conversation/composerResource'
import { formatLocalChatPublicError } from '@buddy-shared/runtime/localChatError'
import { deferred } from '@buddy-tests/deferred'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { useComposerResources } from '../useComposerResources'

function spaceSource(path: string): BuddyComposerSource {
  return { bindingId: 'binding-1', relativePath: path, spaceId: 'space-1' }
}

function readyResource(draftId: string, resourceId: string): BuddyComposerResource {
  return {
    draftId,
    resourceId,
    name: `${resourceId}.txt`,
    mimeType: 'text/plain',
    kind: 'text',
    sizeBytes: 1,
    state: 'ready',
    attachmentId: `attachment-${resourceId}`,
    previewUrl: null,
  }
}

const cleanups: (() => void)[] = []

function createHarness(getReferencedIds: (draftId: string) => readonly string[] = () => []) {
  const persisted = new Map<string, BuddyComposerResource>()
  const listeners = new Set<(change: ComposerResourcesChanged) => void>()
  const errors: unknown[] = []
  const limitExceeded = vi.fn()
  const api: LocalChatApi['composerResources'] = {
    readText: vi.fn(async () => ''),
    onChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    accept: vi.fn(async () => []),
    complete: vi.fn(),
    fail: vi.fn(),
    list: vi.fn(async draftId => [...persisted.values()].filter(resource => resource.draftId === draftId)),
    listSources: vi.fn(async () => ({ files: [] })),
    retry: vi.fn(),
    selectFiles: vi.fn(async () => []),
    selectSource: vi.fn(async ({ draftId, resourceId }: { draftId: string, resourceId: string }) => {
      const resource = readyResource(draftId, resourceId)
      persisted.set(resourceId, resource)
      return resource
    }),
    selectSources: vi.fn(async ({ draftId, sources }: { draftId: string, sources: readonly { resourceId: string }[] }) => sources.map(item => readyResource(draftId, item.resourceId))),
    selectSpaceFile: vi.fn(),
  }
  const draftId = shallowRef('draft-1')
  const state = useComposerResources({
    api,
    draftId,
    getReferencedIds,
    onError: error => errors.push(error),
    onLimitExceeded: limitExceeded,
    onRejected: vi.fn(),
  })
  const emit = (change: ComposerResourcesChanged) => {
    for (const listener of listeners)
      listener(change)
  }
  const scopeCleanup = () => state.dispose()
  cleanups.push(scopeCleanup)
  return { api, draftId, state, persisted, emit, errors, limitExceeded }
}
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
})

describe('useComposerResources source selection', () => {
  it('selects a batch atomically with deduplicated referenced ids and delegates single selection', async () => {
    const h = createHarness(draft => draft === 'draft-1' ? ['existing', 'shared'] : [])
    const sources = [spaceSource('a.txt'), spaceSource('b.txt')]

    const ids = await h.state.selectSources(sources, 'draft-1', ['pending-1', 'shared'])

    expect(h.api.selectSources).toHaveBeenCalledTimes(1)
    expect(h.api.selectSource).not.toHaveBeenCalled()
    const [input, referenced] = vi.mocked(h.api.selectSources).mock.calls[0]!
    expect(input.draftId).toBe('draft-1')
    expect(input.sources.map(item => item.source)).toEqual(sources)
    expect(input.sources.map(item => item.resourceId)).toEqual(ids)
    expect(referenced).toEqual(['existing', 'shared', 'pending-1'])
    expect(ids).toHaveLength(2)
    expect(h.state.resources.value.map(entry => entry.resource.resourceId)).toEqual(ids)
    expect(h.state.resources.value.every(entry => entry.accepted)).toBe(true)

    const single = await h.state.selectSources([spaceSource('c.txt')], 'draft-1', [])
    expect(single).toHaveLength(1)
    expect(h.api.selectSource).toHaveBeenCalledTimes(1)

    expect(await h.state.selectSources([], 'draft-1', [])).toEqual([])
    expect(h.api.selectSources).toHaveBeenCalledTimes(1)
  })

  it('merges own batch results without losing concurrent external additions or eventual removals', async () => {
    const h = createHarness()
    const baseSelect = vi.mocked(h.api.selectSources).getMockImplementation()!
    const reply = deferred<readonly BuddyComposerResource[]>()
    vi.mocked(h.api.selectSources).mockImplementation(async (input, referenced) => {
      const selected = await baseSelect(input, referenced)
      for (const resource of selected)
        h.persisted.set(resource.resourceId, resource)
      h.emit({ revision: 1, draftIds: [input.draftId], createdResourceIds: selected.map(item => item.resourceId) })
      return reply.promise
    })

    const sources = [spaceSource('a.txt'), spaceSource('b.txt')]
    const pending = h.state.selectSources(sources, 'draft-1', [])
    await vi.waitFor(() => expect(h.api.selectSources).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    // Own createdResourceIds are already tracked by the pending selection, so no redundant list() races the reply.
    expect(h.api.list).not.toHaveBeenCalled()

    const own = [...h.persisted.values()]
    const other = { ...own[0]!, resourceId: 'external-1', name: 'external.txt' }
    h.persisted.set(other.resourceId, other)
    h.emit({ revision: 2, draftIds: ['draft-1'], createdResourceIds: [other.resourceId] })

    reply.resolve(own)
    const ids = await pending
    expect(ids).toHaveLength(2)
    await vi.waitFor(() => expect(h.state.resources.value.map(entry => entry.resource.resourceId)).toEqual([...ids, other.resourceId]))

    h.persisted.delete(ids[0]!)
    h.emit({ revision: 3, draftIds: ['draft-1'] })
    await vi.waitFor(() => expect(h.state.resources.value.map(entry => entry.resource.resourceId)).toEqual([ids[1], other.resourceId]))
  })

  it('keeps an in-flight selection in its owning draft when the active draft switches', async () => {
    const h = createHarness()
    const reply = deferred<readonly BuddyComposerResource[]>()
    vi.mocked(h.api.selectSources).mockReturnValue(reply.promise)
    const pending = h.state.selectSources([spaceSource('a.txt'), spaceSource('b.txt')], 'draft-1', [])
    await vi.waitFor(() => expect(h.api.selectSources).toHaveBeenCalledTimes(1))

    h.draftId.value = 'draft-2'
    const items = vi.mocked(h.api.selectSources).mock.calls[0]![0].sources
    reply.resolve(items.map(item => readyResource('draft-1', item.resourceId)))
    const ids = await pending

    expect(ids).toHaveLength(2)
    expect(h.state.resources.value).toEqual([])
    h.draftId.value = 'draft-1'
    expect(h.state.resources.value.map(entry => entry.resource.resourceId)).toEqual(ids)
  })

  it('returns an empty batch on failure, reports the error and resumes normal change reconciliation', async () => {
    const h = createHarness()
    const failure = new Error('selection failed')
    vi.mocked(h.api.selectSources).mockRejectedValueOnce(failure)
    const ids = await h.state.selectSources([spaceSource('a.txt'), spaceSource('b.txt')], 'draft-1', [])
    expect(ids).toEqual([])
    expect(h.errors).toEqual([failure])
    expect(h.limitExceeded).not.toHaveBeenCalled()

    const external = readyResource('draft-1', 'external-after-failure')
    h.persisted.set(external.resourceId, external)
    h.emit({ revision: 4, draftIds: ['draft-1'], createdResourceIds: [external.resourceId] })
    await vi.waitFor(() => expect(h.state.resources.value.map(entry => entry.resource.resourceId)).toContain(external.resourceId))
  })

  it('routes attachment limit failures to the limit handler and returns no partial ids', async () => {
    const h = createHarness()
    vi.mocked(h.api.selectSources).mockRejectedValueOnce(new Error(formatLocalChatPublicError({ code: 'ATTACHMENT_LIMIT_EXCEEDED', retryable: false })))
    const ids = await h.state.selectSources([spaceSource('a.txt'), spaceSource('b.txt')], 'draft-1', [])
    expect(ids).toEqual([])
    expect(h.limitExceeded).toHaveBeenCalledTimes(1)
    expect(h.errors).toEqual([])
  })
})
