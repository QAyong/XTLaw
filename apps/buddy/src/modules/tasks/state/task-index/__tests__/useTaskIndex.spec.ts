import type { LexoraDesktopApi } from '@buddy-electron/shared/desktopApi'
import type { LocalConversation, LocalConversationSummary } from '@buddy-shared/conversation/conversationApi'
import type { LocalSpace, SpaceChangeNotice } from '@buddy-shared/spaces/spaceApi'
import type { ApplicationSettings } from '@/modules/settings'
import { deferred } from '@buddy-tests/deferred'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { useTaskIndex } from '../useTaskIndex'
import { useTaskSpaces } from '../useTaskSpaces'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.useRealTimers()
})
function space(): LocalSpace {
  return { id: 'created', name: 'Created', icon: 'folder', iconColor: 'default', activeRunCount: 0, additionalDirectories: [], createdAt: '2026-09-08T00:00:00.000Z', memoryScope: 'space_only', primaryDirectory: null, revokedAt: null, updatedAt: '2026-09-08T00:00:00.000Z' }
}
function fixture(initialSpace?: LocalSpace) {
  const scope = effectScope()
  const paneScope = effectScope()
  scopes.push(scope, paneScope)
  const draftId = shallowRef('global-draft')
  const spaceId = shallowRef<string | null>(null)
  const creation = deferred<LocalSpace>()
  let savedSpaces: LocalSpace[] = initialSpace ? [initialSpace] : []
  let savedTasks: LocalConversationSummary[] = [{
    buddyId: 'default',
    id: 'task',
    title: 'Task',
    activity: 'idle',
    activeBranchId: 'branch',
    spaceId: initialSpace?.id ?? null,
    archivedAt: null,
    deletedAt: null,
    metadataRevision: 4,
    createdAt: '2026-09-18T00:00:00Z',
    updatedAt: '2026-09-18T00:00:00Z',
    lastActivityAt: '2026-09-18T00:00:00Z',
    approvalPolicy: 'policy',
    executionProfile: 'workspace_write',
    modelSelection: null,
    automationOccurrence: null,
  }]
  const spaceListeners = new Set<(event: SpaceChangeNotice) => void>()
  const conversationListeners = new Set<(conversation: LocalConversation) => void>()
  const listeners = new Set<(event: { conversationId: string }) => void>()
  const listCalls: number[] = []
  const historyCalls: string[][] = []
  const beforeDelete = vi.fn(async () => true)
  const deleted: string[] = []
  const archive = vi.fn(async (id: string) => {
    savedTasks = savedTasks.filter(task => task.id !== id)
    return true
  })
  const listSpaces = vi.fn(async () => savedSpaces)
  const archiveSpaceApi = vi.fn(async (id: string) => {
    const value: LocalSpace = { ...(savedSpaces.find(item => item.id === id) ?? space()), id, archivedAt: '2026-11-01T00:00:00.000Z' }
    savedSpaces = savedSpaces.map(item => item.id === id ? value : item)
    return value
  })
  const restoreSpaceApi = vi.fn(async (id: string) => {
    const value: LocalSpace = { ...(savedSpaces.find(item => item.id === id) ?? space()), id, archivedAt: null }
    savedSpaces = savedSpaces.map(item => item.id === id ? value : item)
    return value
  })
  const persistWorkspaceState = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
  const errors: unknown[] = []
  const api = {
    spaces: { onChanged: (listener: (event: SpaceChangeNotice) => void) => {
      spaceListeners.add(listener)
      return () => spaceListeners.delete(listener)
    }, list: listSpaces, archive: archiveSpaceApi, restore: restoreSpaceApi, create: async () => {
      const value = await creation.promise
      savedSpaces = [value]
      return value
    }, update: async () => {
      savedSpaces = [space()]
      return savedSpaces[0]
    }, delete: async () => ({ ok: true }), selectDirectory: async () => null, revealFile: async () => {} },
    conversations: {
      onChanged: (listener: (conversation: LocalConversation) => void) => {
        conversationListeners.add(listener)
        return () => conversationListeners.delete(listener)
      },
      onHistoryChanged: (listener: (event: { conversationId: string }) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      getHistoryEntries: async (ids: readonly string[]) => {
        historyCalls.push([...ids])
        return savedTasks.filter(task => ids.includes(task.id)).map(conversation => ({
          conversation,
          markState: { conversationId: conversation.id, markId: null, unread: false, resultRunId: null, readRevision: 0 },
        }))
      },
      list: async () => {
        listCalls.push(savedTasks.length)
        return savedTasks
      },
      listHistory: async () => ({ items: [], nextCursor: null }),
      listArchived: async () => ({ items: [], nextCursor: null }),
      get: async (id: string) => ({ ...savedTasks.find(task => task.id === id)!, archivedAt: null } as unknown as LocalConversation),
      archive,
      restoreArchive: async () => true,
      deleteArchived: async () => true,
      getArchivePolicy: async () => ({ days: 0 }),
      setArchivePolicy: async (days: 0 | 3 | 7 | 30) => ({ days }),
      deletePermanently: async (id: string, expectedRevision: number) => {
        if (savedTasks.find(task => task.id === id)?.metadataRevision !== expectedRevision)
          throw new Error('CONVERSATION_REVISION_CONFLICT')
        savedTasks = savedTasks.filter(task => task.id !== id)
        return true
      },
      rename: async () => savedTasks[0],
      moveToSpace: async () => savedTasks[0],
    },
    executions: { list: async () => [], onChanged: () => () => {} },
    taskMarks: { list: async () => [], states: async () => [] },
    workspaceState: { read: async () => null },
  } as unknown as LexoraDesktopApi['localChat']
  const onTaskRemoved = vi.fn((id: string, _source: 'history' | 'archive') => {
    deleted.push(id)
  })
  const onSpaceArchived = vi.fn(async (_id: string) => {})
  const index = scope.run(() => useTaskIndex({
    onSpaceArchived,
    api,
    applicationSettings: { config: shallowRef(null), language: shallowRef('zh-CN') } as unknown as ApplicationSettings,
    ready: shallowRef(true),
    beforeTaskDelete: beforeDelete,
    onTaskRemoved,
  }))!
  const owner = paneScope.run(() => useTaskSpaces({
    index,
    activateDraftScope: (id) => {
      spaceId.value = id
      draftId.value = `${id}-draft`
    },
    draftId,
    onError: error => errors.push(error),
    persistWorkspaceState,
    selectDefaultModel() {},
    spaceId,
  }))!
  return { index, archive, onSpaceArchived, archiveSpaceApi, restoreSpaceApi, listCalls, historyCalls, notifyConversation(conversation: LocalConversation) {
    conversationListeners.forEach(listener => listener(conversation))
  }, reviseTask() {
    savedTasks = savedTasks.map(task => ({ ...task, metadataRevision: 5 }))
  }, changeSpace(value: LocalSpace, revision: number) {
    savedSpaces = [value]
    for (const listener of spaceListeners) listener({ sourceId: 'source', spaceId: value.id, kind: 'updated', revision })
  }, creation, draftId, errors, owner, persistWorkspaceState, listSpaces, scope, paneScope, spaceId, beforeDelete, deleted, onTaskRemoved, activity(value: LocalConversationSummary['activity'], conversationId = 'task') {
    savedTasks = savedTasks.map(task => task.id === conversationId ? { ...task, activity: value } : task)
    for (const listener of listeners) listener({ conversationId })
  } }
}
const input = { icon: 'folder' as const, iconColor: 'default' as const, name: 'Created', memoryScope: 'space_only' as const, primaryDirectory: null }

describe('shared task index ownership', () => {
  it('archives directly without the permanent-delete close flow and removes the task from normal history', async () => {
    const f = fixture()
    await f.index.initialize()
    expect(await f.index.index.archive.archive('task', 4)).toBe(true)
    expect(f.archive).toHaveBeenCalledWith('task', 4)
    expect(f.beforeDelete).not.toHaveBeenCalled()
    expect(f.deleted).toEqual([])
    expect(f.index.index.tasks.value).toEqual([])
  })

  it('archives and restores a space while refreshing the conversation history list', async () => {
    const f = fixture(space())
    await f.index.initialize()
    const historyReadsBefore = f.listCalls.length
    expect(await f.index.index.archiveSpace('created')).toBe(true)
    expect(f.archiveSpaceApi).toHaveBeenCalledWith('created')
    expect(f.onSpaceArchived).toHaveBeenCalledExactlyOnceWith('created')
    expect(f.index.index.spaces.value[0]?.archivedAt).toBe('2026-11-01T00:00:00.000Z')
    expect(f.listCalls.length).toBeGreaterThan(historyReadsBefore)

    expect(f.index.index.tasks.value).toEqual([])
    const readsAfterArchive = f.listCalls.length
    expect(await f.index.index.restoreSpace('created')).toBe(true)
    expect(f.restoreSpaceApi).toHaveBeenCalledWith('created')
    expect(f.index.index.spaces.value[0]?.archivedAt).toBeNull()
    expect(f.listCalls.length).toBeGreaterThan(readsAfterArchive)
    expect(f.index.index.tasks.value.map(task => task.id)).toEqual(['task'])
  })

  it('surfaces space archive and restore rejections through errorMessage', async () => {
    const f = fixture(space())
    f.archiveSpaceApi.mockRejectedValueOnce(new Error('space has active runs'))
    expect(await f.index.index.archiveSpace('created')).toBe(false)
    expect(f.onSpaceArchived).not.toHaveBeenCalled()
    expect(f.index.errorMessage.value).not.toBeNull()
    f.index.dismissError()
    expect(f.index.errorMessage.value).toBeNull()

    f.restoreSpaceApi.mockRejectedValueOnce(new Error('space restore failed'))
    expect(await f.index.index.restoreSpace('created')).toBe(false)
    expect(f.index.errorMessage.value).not.toBeNull()
    expect(f.index.index.spaces.value[0]?.archivedAt).toBeUndefined()
  })

  it('refreshes spaces and conversation history together on space updated notices', async () => {
    vi.useFakeTimers()
    const f = fixture(space())
    await f.index.initialize()
    const historyReadsBefore = f.listCalls.length
    f.changeSpace({ ...space(), archivedAt: '2026-11-01T00:00:00.000Z' }, 2)
    await vi.advanceTimersByTimeAsync(100)
    expect(f.index.index.spaces.value[0]?.archivedAt).toBe('2026-11-01T00:00:00.000Z')
    expect(f.listCalls.length).toBeGreaterThan(historyReadsBefore)
  })

  it('hides an indexed task immediately when a change marks it archived', async () => {
    const f = fixture()
    await f.index.initialize()
    f.notifyConversation({ ...f.index.index.tasks.value[0]!, archivedAt: '2026-11-01T00:00:00.000Z' } as LocalConversation)
    expect(f.index.index.tasks.value).toEqual([])
  })

  it('refreshes internal Space commits, drops replayed notices and detaches at scope disposal', async () => {
    vi.useFakeTimers()
    const f = fixture()
    await f.index.initialize()
    f.changeSpace({ ...space(), name: 'Updated by a tool' }, 2)
    await vi.advanceTimersByTimeAsync(60)
    expect(f.index.index.spaces.value[0]?.name).toBe('Updated by a tool')
    f.changeSpace({ ...space(), name: 'Stale replay' }, 1)
    await vi.advanceTimersByTimeAsync(60)
    expect(f.index.index.spaces.value[0]?.name).toBe('Updated by a tool')
    f.scope.stop()
    f.changeSpace({ ...space(), name: 'After disposal' }, 3)
    await vi.advanceTimersByTimeAsync(60)
    expect(f.index.index.spaces.value[0]?.name).toBe('Updated by a tool')
  })

  it('coalesces history notices into one entry lookup and one space refresh without reloading the task list', async () => {
    vi.useFakeTimers()
    const f = fixture()
    await f.index.initialize()
    const listBefore = f.listCalls.length
    const spacesBefore = f.listSpaces.mock.calls.length
    f.activity('idle')
    f.activity('awaiting_approval')
    await vi.advanceTimersByTimeAsync(100)
    expect(f.historyCalls).toEqual([['task']])
    expect(f.listCalls).toHaveLength(listBefore)
    expect(f.listSpaces).toHaveBeenCalledTimes(spacesBefore + 1)
    expect(f.index.index.tasks.value[0]?.activity).toBe('awaiting_approval')
  })

  it('keeps activity time when a conversation notice only updates metadata', async () => {
    const f = fixture()
    await f.index.initialize()
    const task = f.index.index.tasks.value[0]!
    const metadata = { ...task, title: 'Renamed', updatedAt: '2026-09-19T00:00:00.000Z' }
    delete metadata.lastActivityAt
    f.notifyConversation(metadata)
    expect(f.index.index.tasks.value[0]).toMatchObject({
      title: 'Renamed',
      updatedAt: '2026-09-19T00:00:00.000Z',
      lastActivityAt: '2026-09-18T00:00:00Z',
    })
    f.notifyConversation({ ...task, title: 'Renamed again', lastActivityAt: undefined } as LocalConversation)
    expect(f.index.index.tasks.value[0]).toMatchObject({
      title: 'Renamed again',
      lastActivityAt: '2026-09-18T00:00:00Z',
    })
  })

  it('updates background task activity without an open task view', async () => {
    vi.useFakeTimers()
    const f = fixture()
    f.paneScope.stop()
    await f.index.initialize()
    expect(f.index.index.tasks.value[0]?.activity).toBe('idle')
    f.activity('awaiting_approval')
    await vi.advanceTimersByTimeAsync(100)
    expect(f.index.index.tasks.value[0]?.activity).toBe('awaiting_approval')
  })

  it('keeps the space locked until the last task stops, including tasks outside the loaded history', async () => {
    vi.useFakeTimers()
    const f = fixture(space())
    f.paneScope.stop()
    await f.index.initialize()
    const activeRunCount = () => f.index.index.spaces.value[0]?.activeRunCount
    expect(activeRunCount()).toBe(0)

    f.listSpaces.mockResolvedValue([{ ...space(), activeRunCount: 2 }])
    f.activity('running')
    f.activity('running', 'background')
    await vi.advanceTimersByTimeAsync(100)
    expect(activeRunCount()).toBe(2)

    f.listSpaces.mockResolvedValue([{ ...space(), activeRunCount: 1 }])
    f.activity('idle')
    await vi.advanceTimersByTimeAsync(100)
    expect(activeRunCount()).toBe(1)

    f.listSpaces.mockResolvedValue([space()])
    f.activity('idle', 'background')
    await vi.advanceTimersByTimeAsync(100)
    expect(activeRunCount()).toBe(0)
  })

  it('preserves the task when closing its working copies is cancelled', async () => {
    const f = fixture()
    await f.index.initialize()
    f.beforeDelete.mockResolvedValueOnce(false)
    await f.index.index.deleteTask('task', 4)
    expect(f.index.index.tasks.value.map(task => task.id)).toEqual(['task'])
    expect(f.deleted).toEqual([])
    await f.index.index.deleteTask('task', 4)
    expect(f.index.index.tasks.value).toEqual([])
    expect(f.deleted).toEqual(['task'])
    expect(f.onTaskRemoved).toHaveBeenCalledExactlyOnceWith('task', 'history')
  })
  it('keeps the confirmed revision when closing working copies changes the task', async () => {
    const f = fixture()
    await f.index.initialize()
    f.beforeDelete.mockImplementationOnce(async () => {
      f.reviseTask()
      return true
    })
    await f.index.index.deleteTask('task', 4)
    expect(f.index.index.tasks.value.map(task => task.id)).toEqual(['task'])
    expect(f.deleted).toEqual([])
    expect(f.index.errorMessage.value).not.toBeNull()
  })
  it('retains a successful update when the subsequent index refresh fails', async () => {
    const f = fixture()
    f.listSpaces.mockRejectedValueOnce(new Error('refresh unavailable'))
    expect(await f.index.index.updateSpace({ ...input, spaceId: 'created' })).toBe(true)
    expect(f.index.index.spaces.value.map(space => space.name)).toEqual(['Created'])
    expect(f.index.errorMessage.value).not.toBeNull()
  })
  it('does not surface an old persistence failure in another draft', async () => {
    const f = fixture()
    const persistence = deferred<boolean>()
    f.index.data.applySpace(space())
    f.persistWorkspaceState.mockReturnValueOnce(persistence.promise)
    const activating = f.owner.activateSpaceDraft('created')
    f.draftId.value = 'other-draft'
    persistence.reject(new Error('old persistence failed'))
    await activating
    expect(f.draftId.value).toBe('other-draft')
    expect(f.errors).toEqual([])
  })
  it('retains a successful creation when refreshing the index fails', async () => {
    const f = fixture()
    f.listSpaces.mockRejectedValueOnce(new Error('refresh unavailable'))
    const creating = f.owner.createSpace(input)
    f.creation.resolve(space())
    expect(await creating).toBe(true)
    expect(f.index.index.spaces.value.map(space => space.id)).toEqual(['created'])
    expect(f.spaceId.value).toBe('created')
    expect(f.index.errorMessage.value).not.toBeNull()
  })
  it('adds a saved Space without taking over another draft', async () => {
    const f = fixture()
    const creating = f.owner.createSpace(input)
    f.draftId.value = 'other-draft'
    f.creation.resolve(space())
    expect(await creating).toBe(true)
    expect(f.index.index.spaces.value.map(space => space.id)).toEqual(['created'])
    expect(f.spaceId.value).toBeNull()
  })
  it('does not replace a newer Space selection in the same stable draft', async () => {
    const f = fixture()
    const creating = f.owner.createSpace(input)
    f.spaceId.value = 'newer-space'
    f.creation.resolve(space())
    expect(await creating).toBe(true)
    expect(f.index.index.spaces.value.map(space => space.id)).toEqual(['created'])
    expect(f.draftId.value).toBe('global-draft')
    expect(f.spaceId.value).toBe('newer-space')
  })
  it('keeps the shared result after closing the originating pane', async () => {
    const f = fixture()
    const creating = f.owner.createSpace(input)
    f.paneScope.stop()
    f.creation.resolve(space())
    expect(await creating).toBe(true)
    expect(f.index.index.spaces.value.map(space => space.id)).toEqual(['created'])
    expect(f.draftId.value).toBe('global-draft')
  })
  it('does not publish late results after the whole workspace is disposed', async () => {
    const f = fixture()
    const creating = f.owner.createSpace(input)
    f.paneScope.stop()
    f.scope.stop()
    f.creation.resolve(space())
    expect(await creating).toBe(true)
    expect(f.index.index.spaces.value).toEqual([])
  })
})
