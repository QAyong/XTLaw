import type { LocalChatApi } from '@buddy-electron/shared/localChatApi'
import type { BuddyComposerSourceList, BuddyComposerSourceListResponse } from '@buddy-shared/conversation/composerResource'
import type { MentionTab } from '../../../model/composer/mentionTypeFilter'
import type { ChatComposerContextOptions, ChatComposerSessionScope, ChatPromptContextOption } from '@/modules/prompt-input'
import { deferred } from '@buddy-tests/deferred'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { useComposerContextOptions } from '../useComposerContextOptions'

type BuddyList = Awaited<ReturnType<LocalChatApi['buddies']['list']>>
type SkillCatalog = Awaited<ReturnType<LocalChatApi['skills']['list']>>

function source(name: string, category: 'space' | 'history'): BuddyComposerSourceListResponse {
  return { files: [{ name, label: name, category, description: null, kind: 'file', mimeType: 'text/plain', path: null, sizeBytes: 1, source: { localPath: `/files/${name}` } }] }
}

function fixture(listSources: (input: BuddyComposerSourceList) => Promise<BuddyComposerSourceListResponse>) {
  const scope = effectScope()
  const activeBranchId = shallowRef('branch')
  const updates: string[][] = []
  const controller = new AbortController()
  const { listContextOptions } = scope.run(() => useComposerContextOptions({
    activeBranchId,
    activeConversationId: shallowRef('conversation'),
    draftId: shallowRef('draft'),
    spaceId: shallowRef('space'),
    memberIds: shallowRef([]),
    listSources,
    listBuddies: async () => { throw new Error('Unexpected actor lookup') },
    listSkills: async () => { throw new Error('Unexpected skill lookup') },
    sessionOptions: async () => [{ category: 'sessions', kind: 'sessionGroup', description: null, path: null, label: 'Other', value: 'other' }],
  }))!
  const search = {
    id: crypto.randomUUID(),
    signal: controller.signal,
    tab: 'files' as const,
    onProgress: (value: ChatComposerContextOptions) => updates.push(value.files.map(item => item.label)),
  }
  return { activeBranchId, updates, controller, search, listContextOptions, scope }
}

function filterHarness(overrides: {
  listSources?: (input: BuddyComposerSourceList) => Promise<BuddyComposerSourceListResponse>
  listBuddies?: () => Promise<BuddyList>
  listSkills?: LocalChatApi['skills']['list']
  sessionOptions?: (query: string, scope?: ChatComposerSessionScope) => Promise<readonly ChatPromptContextOption[]>
  memberIds?: readonly string[]
} = {}) {
  const scope = effectScope()
  const activeBranchId = shallowRef<string | null>('branch')
  const activeConversationId = shallowRef<string | null>('conversation')
  const draftId = shallowRef('draft')
  const spaceId = shallowRef<string | null>('space')
  const memberIds = shallowRef<readonly string[]>(overrides.memberIds ?? ['buddy-1'])
  const listSources = vi.fn(overrides.listSources ?? (async ({ section }: BuddyComposerSourceList) => section === 'directory' ? source('current.txt', 'space') : { files: [] }))
  const listBuddies = vi.fn(overrides.listBuddies ?? (async () => ({
    buddies: [
      { id: 'buddy-1', name: 'Alpha', kind: 'actor', enabled: true, deletedAt: null, avatar: null },
      { id: 'buddy-2', name: 'Beta', kind: 'actor', enabled: true, deletedAt: null, avatar: null },
      { id: 'buddy-3', name: 'Disabled Alpha', kind: 'actor', enabled: false, deletedAt: null, avatar: null },
    ] as unknown as BuddyList['buddies'],
    defaultBuddyId: 'buddy-1',
    revision: 1,
  })))
  const listSkills = vi.fn(overrides.listSkills ?? (async () => ({
    skills: [{ id: 'skill-1', name: 'review', description: 'Review code', revision: 3, referenceRevision: 4, source: 'space', status: 'available' }],
  } as unknown as SkillCatalog)))
  const sessionOptions = vi.fn(overrides.sessionOptions ?? (async () => []))
  const { listContextOptions } = scope.run(() => useComposerContextOptions({
    activeBranchId,
    activeConversationId,
    draftId,
    spaceId,
    memberIds,
    listSources,
    listBuddies,
    listSkills,
    sessionOptions,
  }))!
  return { activeBranchId, activeConversationId, draftId, spaceId, listSources, listBuddies, listSkills, sessionOptions, listContextOptions, scope }
}

function searchSession(tab: MentionTab, onProgress: (value: ChatComposerContextOptions) => void = () => {}) {
  const controller = new AbortController()
  return {
    controller,
    search: { id: crypto.randomUUID(), signal: controller.signal, tab, onProgress },
  }
}

describe('composer source delivery', () => {
  it('shows available files before slow history, keeps group order and preserves other groups across directory continuations', async () => {
    const history = deferred<BuddyComposerSourceListResponse>()
    const f = fixture(async ({ section, continuation }) => {
      if (section === 'history')
        return history.promise
      if (section === 'artifacts')
        throw new Error('Unavailable catalogue')
      if (continuation)
        return source('nested.txt', 'space')
      return { ...source('current.txt', 'space'), directory: { path: '/files', status: 'ready', hasMore: false, scan: 'scanning' } }
    })
    try {
      const pending = f.listContextOptions('', true, undefined, undefined, f.search)
      await expect.poll(() => f.updates).toContainEqual(['current.txt'])
      history.resolve(source('old.txt', 'history'))
      const result = await pending
      expect(result.files.map(file => file.label)).toEqual(['current.txt', 'old.txt'])
      const next = await result.refreshDirectory!()
      expect(next.files.map(file => file.label)).toEqual(['nested.txt', 'old.txt'])
      expect(next.sessions).toBeUndefined()
    }
    finally { f.scope.stop() }
  })

  it('does not show history above a still pending working directory', async () => {
    const directory = deferred<BuddyComposerSourceListResponse>()
    const history = deferred<void>()
    const f = fixture(async ({ section }) => {
      if (section === 'directory')
        return directory.promise
      history.resolve()
      return section === 'history' ? source('previous.txt', 'history') : { files: [] }
    })
    try {
      const pending = f.listContextOptions('', false, undefined, undefined, f.search)
      await history.promise
      directory.resolve(source('first.txt', 'space'))
      const result = await pending
      expect(f.updates[0]).toEqual(['first.txt'])
      expect(result.files.map(file => file.label)).toEqual(['first.txt', 'previous.txt'])
    }
    finally { f.scope.stop() }
  })

  it.each(['branch', 'cancel'] as const)('drops pending results on %s and keeps session browsing independent of files', async (reason) => {
    const files = deferred<BuddyComposerSourceListResponse>()
    const f = fixture(() => files.promise)
    try {
      const sessions = await f.listContextOptions('', false, undefined, undefined, { ...f.search, tab: 'sessions' })
      expect(sessions.sessions?.map(item => item.label)).toEqual(['Other'])
      const pending = f.listContextOptions('note', false, undefined, undefined, f.search)
      if (reason === 'branch')
        f.activeBranchId.value = 'other'
      else
        f.controller.abort()
      files.resolve(source('stale.txt', 'space'))
      expect((await pending).files).toEqual([])
      expect(f.updates.flat()).toEqual([])
    }
    finally { f.scope.stop() }
  })
})

describe('composer type filtering and pagination', () => {
  it('applies entryKind filtering without fetching actors or sessions even without a search session', async () => {
    const h = filterHarness()
    try {
      const result = await h.listContextOptions('current', true, undefined, 'file')
      expect(h.listSources).toHaveBeenCalledTimes(3)
      for (const [input] of h.listSources.mock.calls)
        expect(input).toMatchObject({ query: 'current', deepSearch: true, entryKind: 'file', searchSession: undefined })
      expect(h.listSources.mock.calls.map(([input]) => input.section)).toEqual(['directory', 'history', 'artifacts'])
      expect(h.listBuddies).not.toHaveBeenCalled()
      expect(h.sessionOptions).not.toHaveBeenCalled()
      expect(h.listSkills).not.toHaveBeenCalled()
      expect(result.files.map(file => file.label)).toEqual(['current.txt'])
      expect(result.files[0]).toMatchObject({ kind: 'file', entryKind: 'file', category: 'space', value: JSON.stringify({ localPath: '/files/current.txt' }) })
    }
    finally { h.scope.stop() }
  })

  it('lets entryKind override a non-file search tab and skips skills for non-null file queries', async () => {
    const h = filterHarness()
    const { search } = searchSession('actors')
    try {
      await h.listContextOptions('fo:docs', false, undefined, 'directory', search)
      expect(h.listSources).toHaveBeenCalledTimes(3)
      expect(h.listBuddies).not.toHaveBeenCalled()
      expect(h.sessionOptions).not.toHaveBeenCalled()
      expect(h.listSkills).not.toHaveBeenCalled()
    }
    finally { h.scope.stop() }
  })

  it('loads only actor candidates for the actors tab and filters by membership, availability and query', async () => {
    const h = filterHarness({ memberIds: ['buddy-1', 'buddy-3'] })
    const { search } = searchSession('actors')
    try {
      const result = await h.listContextOptions('alpha', false, undefined, undefined, search)
      expect(result.actors?.map(item => item.label)).toEqual(['Alpha'])
      expect(result.actors?.map(item => item.actorReference?.actorId)).toEqual(['buddy-1'])
      expect(result.actors?.[0]?.kind).toBe('actorReference')
      expect(h.listSources).not.toHaveBeenCalled()
      expect(h.sessionOptions).not.toHaveBeenCalled()
      expect(h.listSkills).not.toHaveBeenCalled()
    }
    finally { h.scope.stop() }
  })

  it.each(['quotes', 'pages'] as const)('skips unrelated candidate requests on the %s tab', async (tab) => {
    const onProgress = vi.fn()
    const h = filterHarness()
    const { search } = searchSession(tab, onProgress)
    try {
      const result = await h.listContextOptions('', false, undefined, undefined, search)
      expect(result).toEqual({ files: [], skills: [] })
      expect(h.listSources).not.toHaveBeenCalled()
      expect(h.listBuddies).not.toHaveBeenCalled()
      expect(h.sessionOptions).not.toHaveBeenCalled()
      expect(h.listSkills).not.toHaveBeenCalled()
      expect(onProgress).not.toHaveBeenCalled()
    }
    finally { h.scope.stop() }
  })

  it('paginates session results at 100 with a lookahead flag and prioritizes sessionScope over other tabs', async () => {
    const sessions = (count: number) => Array.from({ length: count }, (_, index) => ({ category: 'sessions' as const, kind: 'sessionReference' as const, description: null, path: null, label: `Session ${index}`, value: `s-${index}` }))
    const h = filterHarness({ sessionOptions: async (_query, scope) => sessions(scope ? 100 : 101) })
    const { search } = searchSession('all')
    try {
      const allTab = await h.listContextOptions('plan', false, undefined, undefined, search)
      expect(allTab.sessions).toHaveLength(100)
      expect(allTab.hasMoreSessions).toBe(true)
      expect(h.listSources).toHaveBeenCalledTimes(3)

      h.listSources.mockClear()
      h.listBuddies.mockClear()
      const scope: ChatComposerSessionScope = { spaceId: 'space-2', title: 'Space 2' }
      const scoped = await h.listContextOptions('plan', false, scope, undefined, search)
      expect(scoped.sessions).toHaveLength(100)
      expect(scoped.hasMoreSessions).toBe(false)
      expect(h.sessionOptions).toHaveBeenLastCalledWith('plan', scope)
      expect(h.listSources).not.toHaveBeenCalled()
      expect(h.listBuddies).not.toHaveBeenCalled()
    }
    finally { h.scope.stop() }
  })

  it('returns skills on a null query and drops stale skill catalogs after a draft switch or abort', async () => {
    const first = deferred<SkillCatalog>()
    let calls = 0
    const h = filterHarness({
      listSkills: () => ++calls === 1
        ? first.promise
        : Promise.resolve({ skills: [{ id: 'skill-1', name: 'review', description: 'Review code', revision: 3, source: 'space', status: 'available' }] } as unknown as SkillCatalog),
    })
    const { search } = searchSession('files')
    try {
      const stale = h.listContextOptions(null, false, undefined, undefined, search)
      h.draftId.value = 'draft-2'
      first.resolve({ skills: [{ id: 'skill-1', name: 'review', description: 'Review code', revision: 3, source: 'space', status: 'available' }] } as unknown as SkillCatalog)
      expect((await stale).skills).toEqual([])

      const current = await h.listContextOptions(null, false, undefined, undefined, search)
      expect(current.skills.map(skill => skill.label)).toEqual(['review'])
      expect(current.skills[0]?.skill).toEqual({ id: 'skill-1', name: 'review', revision: 3 })
    }
    finally { h.scope.stop() }
  })

  it('keeps a superseded directory continuation from overwriting newer continuation results', async () => {
    const slow = deferred<BuddyComposerSourceListResponse>()
    const fast = deferred<BuddyComposerSourceListResponse>()
    let continuations = 0
    const h = filterHarness({
      listSources: async ({ section, continuation }) => {
        if (section !== 'directory')
          return { files: [] }
        if (!continuation)
          return { ...source('first.txt', 'space'), directory: { path: '/files', status: 'ready', hasMore: false, scan: 'scanning' } }
        continuations += 1
        return continuations === 1 ? slow.promise : fast.promise
      },
    })
    const { search } = searchSession('files')
    try {
      const initial = await h.listContextOptions('', false, undefined, undefined, search)
      const older = initial.refreshDirectory!()
      const newer = initial.refreshDirectory!()
      fast.resolve({ ...source('fresh.txt', 'space'), directory: { path: '/files', status: 'ready', hasMore: false } })
      expect((await newer).files.map(file => file.label)).toEqual(['fresh.txt'])
      slow.resolve({ ...source('stale.txt', 'space'), directory: { path: '/files', status: 'ready', hasMore: false, scan: 'scanning' } })
      expect((await older).files.map(file => file.label)).toEqual(['fresh.txt'])
    }
    finally { h.scope.stop() }
  })

  it('rejects when every requested group fails, but keeps partial results when another group succeeds', async () => {
    const failure = new Error('catalogues down')
    const brokenFiles = async () => {
      throw failure
    }
    const brokenSessions = async () => {
      throw failure
    }
    const failing = filterHarness({ listSources: brokenFiles, sessionOptions: brokenSessions, listBuddies: brokenSessions })
    const { search } = searchSession('all')
    try {
      await expect(failing.listContextOptions('x', false, undefined, undefined, search)).rejects.toBe(failure)
    }
    finally { failing.scope.stop() }

    const partial = filterHarness({
      listSources: brokenFiles,
      sessionOptions: brokenSessions,
    })
    try {
      const result = await partial.listContextOptions('alpha', false, undefined, undefined, search)
      expect(result.actors?.map(item => item.label)).toEqual(['Alpha'])
      expect(result.files).toEqual([])
    }
    finally { partial.scope.stop() }
  })
})
