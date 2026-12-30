import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_CHAT_IPC_CHANNELS } from '../../shared/localChatApi'
import { createLocalChatApi } from '../localChatApi'

const electron = vi.hoisted(() => ({
  listeners: new Map<string, Set<(event: unknown, value: unknown) => void>>(),
  invoke: vi.fn(),
}))
vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: electron.invoke,
    on: (channel: string, listener: (event: unknown, value: unknown) => void) => {
      if (!electron.listeners.has(channel))
        electron.listeners.set(channel, new Set())
      electron.listeners.get(channel)!.add(listener)
    },
    off: (channel: string, listener: (event: unknown, value: unknown) => void) => {
      electron.listeners.get(channel)?.delete(listener)
    },
  },
}))
beforeEach(() => {
  electron.listeners.clear()
  electron.invoke.mockReset()
})

describe('local chat preload boundary', () => {
  it('forwards directory search separately from composer file suggestions', async () => {
    const { spaces } = createLocalChatApi()
    const query = { root: '/docs', conversationId: 'task', path: '' as const, session: crypto.randomUUID(), names: false, caseSensitive: false, regexp: false, query: '合同' }
    await spaces.searchDirectory(query)
    expect(electron.invoke).toHaveBeenCalledWith(LOCAL_CHAT_IPC_CHANNELS.spaceFilesSearch, query)
  })

  it('forwards space archive and restore by id and subscribes to updated space notices', async () => {
    const api = createLocalChatApi()
    const space = { id: 'space-1', archivedAt: '2026-09-21T00:00:00.000Z' }
    electron.invoke.mockResolvedValueOnce(space).mockResolvedValueOnce({ ...space, archivedAt: null })
    await expect(api.spaces.archive('space-1')).resolves.toEqual(space)
    await expect(api.spaces.restore('space-1')).resolves.toEqual({ ...space, archivedAt: null })
    expect(electron.invoke.mock.calls).toEqual([
      [LOCAL_CHAT_IPC_CHANNELS.spacesArchive, { spaceId: 'space-1' }],
      [LOCAL_CHAT_IPC_CHANNELS.spacesRestore, { spaceId: 'space-1' }],
    ])

    const received: unknown[] = []
    const stop = api.spaces.onChanged(event => received.push(event))
    const notice = { kind: 'updated', revision: 5, sourceId: crypto.randomUUID(), spaceId: 'space-1' }
    for (const listener of electron.listeners.get(LOCAL_CHAT_IPC_CHANNELS.spacesChanged) ?? [])
      listener({ privileged: true }, notice)
    stop()
    expect(received).toEqual([notice])
  })

  it('sends an optional local branch scope without changing the legacy tree request', async () => {
    const { conversations } = createLocalChatApi()
    await conversations.getTree('task')
    await conversations.getTree('task', 'side')
    expect(electron.invoke.mock.calls).toEqual([
      [LOCAL_CHAT_IPC_CHANNELS.conversationsGetTree, { conversationId: 'task' }],
      [LOCAL_CHAT_IPC_CHANNELS.conversationsGetTree, { conversationId: 'task', branchId: 'side' }],
    ])
  })

  it('delivers metrics change payloads without Electron event access and unsubscribes', () => {
    const api = createLocalChatApi()
    const received: unknown[] = []
    const stop = api.runs.onMetricsChanged((...args) => received.push(args))
    const notice = { conversationId: 'conversation-1', revision: 3 }
    for (const listener of electron.listeners.get(LOCAL_CHAT_IPC_CHANNELS.runsMetricsChanged) ?? [])
      listener({ privileged: true }, notice)
    stop()
    for (const listener of electron.listeners.get(LOCAL_CHAT_IPC_CHANNELS.runsMetricsChanged) ?? [])
      listener({ privileged: true }, { ...notice, revision: 4 })
    expect(received).toEqual([[notice]])
  })

  it('passes only payloads to subscribers and releases each subscription independently', () => {
    const api = createLocalChatApi()
    const received: unknown[] = []
    const stop = api.automations.onChanged((...args) => received.push(args))
    const retained = api.automations.onChanged(id => received.push(id))
    const publish = () => {
      for (const listener of electron.listeners.get(LOCAL_CHAT_IPC_CHANNELS.automationChanged) ?? [])
        listener({ privileged: true }, 'automation-1')
    }
    publish()
    stop()
    publish()
    retained()
    publish()
    expect(received).toEqual([['automation-1'], 'automation-1', 'automation-1'])
    expect(Object.isFrozen(api)).toBe(true)
    expect(Object.values(api).every(Object.isFrozen)).toBe(true)
  })

  it('snapshots referenced resource IDs before invoking file selection', async () => {
    const api = createLocalChatApi()
    electron.invoke.mockResolvedValue([])
    const resourceIds = ['resource-1']
    const result = api.composerResources.selectFiles('draft-1', resourceIds)
    resourceIds.push('resource-2')
    await expect(result).resolves.toEqual([])
    expect(electron.invoke).toHaveBeenCalledWith(LOCAL_CHAT_IPC_CHANNELS.composerResourcesSelectFiles, {
      draftId: 'draft-1',
      referencedResourceIds: ['resource-1'],
    })
  })

  it('forwards a paged run event read on the local chat channel', async () => {
    const api = createLocalChatApi()
    const input = { conversationId: 'conversation-1', runId: 'run-1', afterSequence: 0, throughSequence: 4 }
    electron.invoke.mockResolvedValue({ events: [], nextSequence: null })
    await expect(api.conversations.readEventPage(input)).resolves.toEqual({ events: [], nextSequence: null })
    expect(electron.invoke).toHaveBeenCalledWith(LOCAL_CHAT_IPC_CHANNELS.conversationsReadEventPage, input)
  })
})
