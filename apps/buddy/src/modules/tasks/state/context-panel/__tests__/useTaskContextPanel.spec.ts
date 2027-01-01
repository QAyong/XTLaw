import type { LocalArtifact } from '@buddy-shared/artifacts/artifactApi'
import type { LocalChangeSetSummary } from '@buddy-shared/changes/changeApi'
import type { ContextPanelCommand } from '@buddy-shared/context-panel/contextPanel'
import type { LocalRunOutput } from '@buddy-shared/runs/runApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { SpaceFileTarget } from '@buddy-shared/spaces/spaceFileApi'

import { describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'
import { mapDocuments, openDocument } from '@/modules/tasks/model/context-panel/fileDocuments'
import { createFileTreeView, mapFileTreePaths } from '@/modules/tasks/model/context-panel/fileTreeView'
import { readContextTab } from '@/modules/tasks/model/context-panel/readContextTab'
import { useTaskContextPanel } from '../useTaskContextPanel'
import { contextPanelFixture, createTaskPanel } from './contextPanelFixture'

describe('useTaskContextPanel', () => {
  it('keeps only the current file across selection, moves, snapshot restore and path mapping', () => {
    const space = fileSpace()
    const options = { spaces: shallowRef([space]), activeSpace: shallowRef(space) }
    const panel = createTaskPanel(options)
    panel.openFiles(space.id)
    const id = panel.activeTab.value!.id
    panel.selectFile(id, 'src/a.md')
    panel.selectFile(id, 'src/b.ts', { lineNumber: 4, column: 3, length: 5 })
    expect(panel.activeTab.value).toMatchObject({ target: { path: 'src/b.ts' }, linkPosition: { lineNumber: 4, column: 3, length: 5 } })
    expect(panel.activeTab.value).not.toHaveProperty('documents')
    panel.mapFileDocuments(id, path => path.replace(/^src\//, 'lib/'))
    expect(panel.activeTab.value).toMatchObject({ target: { path: 'lib/b.ts' }, linkPosition: undefined })
    const restored = createTaskPanel(options)
    restored.restoreSnapshot(JSON.parse(JSON.stringify({
      ...panel.snapshot(),
      tabs: [{ ...panel.activeTab.value, documents: ['lib/a.md', 'lib/b.ts'] }],
    })))
    expect(restored.activeTab.value).toMatchObject({ id, target: { path: 'lib/b.ts' } })
    expect(restored.activeTab.value).not.toHaveProperty('documents')
    restored.mapFileDocuments(id, path => path.startsWith('lib/') ? '' : path)
    expect(restored.allTabs.value.find(tab => tab.id === id)).toMatchObject({ target: { path: '' }, tree: { visible: true } })
  })

  it('maps only the current file, tree target and expanded folder', () => {
    const tab = {
      id: 'files:map',
      kind: 'files' as const,
      scope: 'workspace' as const,
      rootName: 'root',
      target: { spaceId: 'space', directoryId: 'dir', revision: 1, path: 'src/a.md' },
      treeTarget: { path: 'src', kind: 'directory' as const },
      expand: { path: 'src/nested', token: 't' },
      linkPosition: { lineNumber: 2, column: 1 },
    }
    const mapped = mapDocuments(tab, path => path.replace(/^src$/, 'lib').replace(/^src\//, 'lib/'))
    expect(mapped).toMatchObject({
      target: { path: 'lib/a.md' },
      treeTarget: { path: 'lib', kind: 'directory' },
      expand: { path: 'lib/nested', token: 't' },
      linkPosition: undefined,
    })
    expect(mapDocuments(tab, path => path)).toBe(tab)
    expect(openDocument(tab, '../bad')).toBe(tab)
    expect(openDocument(tab, '')).toMatchObject({ target: { path: '' }, treeTarget: undefined })
  })

  it('opens an unselected tree file separately without changing the manager or duplicating standalone tabs', () => {
    const space = fileSpace()
    const panel = createTaskPanel({ spaces: shallowRef([space]), activeSpace: shallowRef(space) })
    panel.openFiles(space.id)
    const id = panel.activeTab.value!.id
    panel.selectFile(id, 'a.md')
    panel.openFileInTab(id, '../outside.md')
    expect(panel.allTabs.value).toHaveLength(1)
    panel.openFileInTab(id, 'folder/b.md')
    const standalone = panel.activeTab.value!
    expect(standalone).toMatchObject({ target: { path: 'folder/b.md' }, standalone: true, tree: { visible: false } })
    expect(standalone.id).not.toBe(id)
    expect(panel.allTabs.value.find(tab => tab.id === id)).toMatchObject({ target: { path: 'a.md' } })
    expect(panel.allTabs.value.find(tab => tab.id === id)).not.toHaveProperty('standalone')
    panel.openFileInTab(id, 'folder/b.md')
    expect(panel.activeTab.value?.id).toBe(standalone.id)
    expect(panel.allTabs.value).toHaveLength(2)
  })

  it('only reuses standalone tabs for openFileInTab and never treats them as managers', () => {
    const space = fileSpace()
    const options = { spaces: shallowRef([space]), activeSpace: shallowRef(space), activeConversationId: shallowRef('a') }
    const panel = createTaskPanel(options)
    const source = { conversationId: 'a', runId: 'run' }
    panel.openFiles(space.id)
    const managerId = panel.activeTab.value!.id
    panel.selectFile(managerId, 'a.md')
    panel.openFileInTab(managerId, 'folder/b.md')
    const standalone = panel.activeTab.value!

    // A normal card preview of the same file opens its own non-standalone tab instead of taking over the standalone tab.
    panel.previewFile('/workspace/folder/b.md', source, true)
    const cardTab = panel.activeTab.value!
    expect(cardTab.id).not.toBe(standalone.id)
    expect(cardTab).toMatchObject({ target: { path: 'folder/b.md' } })
    expect(cardTab).not.toHaveProperty('standalone')

    // openFileInTab only reuses the standalone tab, not the ordinary card tab showing the same path.
    panel.openFileInTab(managerId, 'folder/b.md')
    expect(panel.activeTab.value?.id).toBe(standalone.id)
    expect(panel.allTabs.value).toHaveLength(3)

    // Directory and locate operations leave standalone tabs untouched.
    panel.openDirectory('/workspace/folder', source)
    panel.locateFile({ spaceId: space.id, directoryId: space.primaryDirectory!.id, revision: 1, path: 'folder/b.md' }, 'file', source)
    expect(panel.allTabs.value.find(tab => tab.id === standalone.id)).toMatchObject({
      standalone: true,
      target: { path: 'folder/b.md' },
      tree: { visible: false },
    })

    const restored = createTaskPanel(options)
    restored.restoreSnapshot(JSON.parse(JSON.stringify(panel.snapshot())))
    expect(restored.allTabs.value.find(tab => tab.id === standalone.id)).toMatchObject({ standalone: true, target: { path: 'folder/b.md' } })
    restored.openFileInTab(managerId, 'folder/b.md')
    expect(restored.activeTab.value?.id).toBe(standalone.id)
    expect(restored.allTabs.value).toHaveLength(3)
  })

  it('sends cloneable commands with the manager source when opening and reactivating a standalone file tab', async () => {
    const space = fileSpace()
    const source = { conversationId: 'conversation-1', runId: 'run-1' }
    const onError = vi.fn()
    const f = contextPanelFixture({
      activeConversationId: shallowRef(source.conversationId),
      activeRunId: shallowRef(source.runId),
      activeSpace: shallowRef(space),
      spaces: shallowRef([space]),
      onError,
    })
    const baseExecute = f.options.control.execute
    const commands: ContextPanelCommand[] = []
    const pending: Promise<unknown>[] = []
    f.options.control = {
      ...f.options.control,
      execute: (command) => {
        const cloned = structuredClone(command)
        commands.push(cloned)
        const request = baseExecute(cloned)
        pending.push(request.catch(() => {}))
        return request
      },
    }
    const settle = async () => {
      await Promise.all(pending.splice(0))
      await nextTick()
    }
    const panel = f.scope.run(() => useTaskContextPanel(f.options))!
    await settle()

    panel.openFiles(space.id)
    await settle()
    const manager = panel.activeTab.value!
    expect(manager).toMatchObject({ kind: 'files', source })
    expect(onError).not.toHaveBeenCalled()
    commands.length = 0

    panel.openFileInTab(manager.id, 'folder/b.md')
    await settle()
    const standalone = panel.activeTab.value!
    expect(standalone).toMatchObject({ standalone: true, target: { path: 'folder/b.md' } })
    expect(standalone.id).not.toBe(manager.id)
    expect(onError).not.toHaveBeenCalled()

    panel.selectTab(manager.id)
    panel.openFileInTab(manager.id, 'folder/b.md')
    await settle()
    expect(panel.activeTab.value?.id).toBe(standalone.id)
    expect(panel.allTabs.value).toHaveLength(2)
    expect(panel.isOpen.value).toBe(true)
    expect(commands).toEqual([
      { action: 'open', source },
      { action: 'open', source },
    ])
    expect(onError).not.toHaveBeenCalled()
  })

  it('passes the original control.execute error to onError', async () => {
    const failure = new Error('CONTEXT_PANEL_EXECUTE_FAILED')
    const onError = vi.fn()
    const f = contextPanelFixture({ activeConversationId: shallowRef('conversation-1'), activeRunId: shallowRef('run-1'), onError })
    f.options.control = { ...f.options.control, execute: () => Promise.reject(failure) }
    const panel = f.scope.run(() => useTaskContextPanel(f.options))!

    await panel.openPanel()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(failure)
    expect(onError.mock.calls[0]?.[0]).toBe(failure)
  })

  it('reuses a manager showing the same file without changing its current file for another card file', () => {
    const space = fileSpace()
    const panel = createTaskPanel({ spaces: shallowRef([space]), activeSpace: shallowRef(space), activeConversationId: shallowRef('a') })
    panel.openFiles(space.id)
    const id = panel.activeTab.value!.id
    panel.selectFile(id, 'a.md')
    panel.previewFile('/workspace/a.md', { conversationId: 'a', runId: 'run' }, false)
    expect(panel.allTabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ id, target: { path: 'a.md' } })
    panel.selectFile(id, 'b.md')
    panel.previewFile('/workspace/a.md', { conversationId: 'a', runId: 'run' }, false)
    expect(panel.allTabs.value).toHaveLength(2)
    expect(panel.allTabs.value.find(tab => tab.id === id)).toMatchObject({ target: { path: 'b.md' } })
  })

  it('restores old grant tabs keeping the current path and drops documents while preserving standalone', () => {
    const tab = { id: 'files:g', kind: 'files', scope: 'independent', rootName: 'out', target: { root: '/out', path: 'source.md', conversationId: 'owner' } }
    expect(readContextTab(tab)).toEqual(tab)
    expect(readContextTab({ ...tab, documents: ['a.md', '../x', '/private', 'a.md', 'C:/x', ''] })).toEqual(tab)
    const standalone = { ...tab, standalone: true }
    expect(readContextTab({ ...standalone, documents: ['a.md', 'source.md'] })).toEqual(standalone)
  })

  it('reuses a bound file tab for explicit file and directory locations without opening directories as files', () => {
    const space = fileSpace()
    const panel = createTaskPanel({ spaces: shallowRef([space]), activeSpace: shallowRef(space) })
    panel.openFiles(space.id)
    const tab = panel.activeTab.value!
    if (tab.kind !== 'files')
      throw new Error('Expected files tab')
    panel.locateFile({ ...(tab.target as SpaceFileTarget), path: 'src/report.md' }, 'file')
    expect(panel.allTabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'src/report.md' }, treeTarget: { path: 'src/report.md', kind: 'file' } })
    panel.locateFile({ ...(tab.target as SpaceFileTarget), path: 'src' }, 'directory')
    expect(panel.allTabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: '' }, treeTarget: { path: 'src', kind: 'directory' } })
    expect(readContextTab(panel.activeTab.value)).toEqual(panel.activeTab.value)
    panel.selectFile(tab.id, 'src/manual.md')
    expect(panel.allTabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, target: { path: 'src/manual.md' }, treeTarget: undefined })
    expect(readContextTab(tab)).toEqual(tab)
  })

  it('keeps a saved granted-directory tab when the panel restores, and drops one with a malformed target', () => {
    const space = fileSpace()
    const panel = createTaskPanel({ spaces: shallowRef([space]), activeSpace: shallowRef(space) })
    const saved = { id: 'files:granted', scope: 'independent', kind: 'files', rootName: 'out', target: { conversationId: 'conversation-1', root: '/work/out', path: 'report.docx' } }
    expect(readContextTab(saved)).toEqual(saved)
    expect(readContextTab({ ...saved, target: { conversationId: 'conversation-1', root: 'relative', path: '' } })).toBeNull()
    expect(readContextTab({ ...saved, target: { ...saved.target, spaceId: 'space-1' } })).toBeNull()
    panel.restoreSnapshot({ tabs: [saved, { ...saved, id: 'files:bad', target: { conversationId: 'conversation-1', root: 'relative', path: '' } }] })
    expect(panel.allTabs.value.map(tab => tab.id)).toEqual(['files:granted'])
    expect(panel.allTabs.value[0]).toMatchObject({ kind: 'files', target: saved.target })
  })

  it('restores legacy file tabs and bounds only the recoverable tree intent of invalid snapshots', () => {
    const space = fileSpace()
    const panel = createTaskPanel({ spaces: shallowRef([space]) })
    const target = { spaceId: space.id, directoryId: space.primaryDirectory!.id, revision: 1, path: 'src/file.ts' }
    const legacy = { kind: 'files', id: 'old', scope: 'draft:draft-new', target, rootName: 'workspace' }
    const paths = ['src', 'src', '/absolute', 'D:/data', 'C:relative', '\\\\network\\share', 'one/../two', 'bad//path', '\0', '~/user', './x', 'file:///secret', 'file:secret', 'src/lib', 4]
    panel.restoreSnapshot({ tabs: [
      legacy,
      { ...legacy, id: 'damaged', treeView: 'invalid' },
      { ...legacy, id: 'bad', treeView: { treeWidth: -10, treeVisible: 1, searching: 'yes', sidebar: 'runtime', expandedKeys: paths, anchor: { key: '/outside', offset: 0 }, search: { query: 'private' } } },
      { ...legacy, id: 'over', treeView: { treeWidth: 90000, expandedKeys: Array.from({ length: 500 }, (_, i) => `dir-${i}`), searching: true, anchor: { key: 'src', offset: 24 } } },
      { ...legacy, id: 'huge', treeView: { expandedKeys: ['a'.repeat(4096), 'b'.repeat(4096), 'c'.repeat(4096)] } },
    ] })
    const tabs = panel.allTabs.value.filter(tab => tab.kind === 'files')
    expect(tabs.map(tab => tab.id)).toEqual(['old', 'damaged', 'bad', 'over', 'huge'])
    for (const tab of tabs.slice(0, 2)) {
      expect(tab.target.path).toBe('src/file.ts')
      expect(createFileTreeView(tab)).toEqual({ treeWidth: 220, treeVisible: true, searching: false, expandedKeys: [], anchor: null })
    }
    expect(tabs[2]!.treeView).toEqual({ treeWidth: 120, treeVisible: true, searching: false, expandedKeys: ['src', 'src/lib'], anchor: null })
    expect(tabs[3]!.treeView).toMatchObject({ treeWidth: 1200, treeVisible: true, searching: true, anchor: null })
    expect(tabs[3]!.treeView?.expandedKeys).toHaveLength(32)
    expect(tabs[4]!.treeView?.expandedKeys).toHaveLength(2)
    for (const tab of tabs)
      expect(readContextTab(tab)).toEqual(tab)
    expect(JSON.stringify(panel.snapshot())).not.toMatch(/private|sidebar/)
  })

  it('saves independent tree views per tab, drops consumed reveals on snapshot and ignores stale or closed tab writes', () => {
    const space = fileSpace()
    const spaces = shallowRef([space])
    const panel = createTaskPanel({ spaces })
    panel.openFiles(space.id)
    const first = panel.activeTab.value as Extract<typeof panel.activeTab.value, { kind: 'files' }>
    panel.openFiles(space.id)
    const second = panel.activeTab.value as typeof first
    expect(second.id).not.toBe(first.id)

    const viewA = { treeWidth: 300, treeVisible: false, searching: false, expandedKeys: ['src'], anchor: { key: 'src/a.ts', offset: 4 } }
    const viewB = { treeWidth: 200, treeVisible: true, searching: true, expandedKeys: [], anchor: null }
    const treeViewOf = (target: ReturnType<typeof createTaskPanel>, id: string) => {
      const tab = target.allTabs.value.find(item => item.id === id)
      return tab?.kind === 'files' ? tab.treeView : undefined
    }
    panel.updateTreeView(first, viewA)
    panel.updateTreeView(second, viewB, true)
    // Deferred write is still pending until flushed, while the immediate write is already in the snapshot.
    expect(panel.activeTab.value?.kind === 'files' && panel.activeTab.value.treeView).toBeUndefined()
    expect(treeViewOf(panel, first.id)).toMatchObject(viewA)
    panel.flushTreeViews()
    expect(treeViewOf(panel, second.id)).toMatchObject(viewB)

    // An explicit reveal on a tab that never reported a view survives snapshot; once reported, treeTarget is not replayed.
    panel.locateFile({ spaceId: space.id, directoryId: space.primaryDirectory!.id, revision: 1, path: 'src/a.ts' }, 'file')
    const revealTarget = panel.activeTab.value!.id
    if (!treeViewOf(panel, revealTarget))
      expect(panel.snapshot().tabs.find(tab => tab.id === revealTarget)).toHaveProperty('treeTarget')

    // Wrong directory revision and stale target identity are rejected.
    const spaceTarget = first.target as SpaceFileTarget
    panel.updateTreeView({ ...first, target: { ...spaceTarget, revision: spaceTarget.revision + 10 } }, { ...viewA, treeWidth: 777 }, true)
    panel.flushTreeViews()
    expect(treeViewOf(panel, first.id)).toMatchObject(viewA)

    // Closed tabs are never resurrected or written back by a late view cleanup.
    const savedSnapshot = JSON.parse(JSON.stringify(panel.snapshot()))
    panel.closeTab(first.id)
    panel.updateTreeView(first, { ...viewA, treeWidth: 999 }, true)
    panel.flushTreeViews()
    expect(panel.allTabs.value.some(tab => tab.id === first.id)).toBe(false)
    expect(savedSnapshot.tabs.find((tab: { id: string }) => tab.id === first.id).treeView.treeWidth).toBe(300)

    const restarted = createTaskPanel({ spaces: shallowRef([space]) })
    restarted.restoreSnapshot(savedSnapshot)
    expect(treeViewOf(restarted, first.id)).toMatchObject(viewA)
  })

  it('maps tree expansion and anchor paths with document renames only when mapped paths change', () => {
    const tab = {
      id: 'files:map-tree',
      kind: 'files' as const,
      scope: 'workspace' as const,
      rootName: 'root',
      target: { spaceId: 'space', directoryId: 'dir', revision: 1, path: 'src/a.md' },
      treeView: { treeWidth: 240, treeVisible: true, searching: false, expandedKeys: ['src', 'src/deep'], anchor: { key: 'src/deep/a.md', offset: 6 } },
    }
    expect(mapFileTreePaths(tab, path => path)).toBe(tab)
    const renamed = mapFileTreePaths(tab, path => path.replace(/^src/, 'lib'))
    expect(renamed.treeView).toEqual({ ...tab.treeView, expandedKeys: ['lib', 'lib/deep'], anchor: { key: 'lib/deep/a.md', offset: 6 } })
    const removed = mapFileTreePaths(tab, path => path.startsWith('src/deep') ? '' : path)
    expect(removed.treeView).toMatchObject({ expandedKeys: ['src'], anchor: null })
    // mapFileDocuments also flushes any deferred view writes for that tab first.
    const space = fileSpace()
    const panel = createTaskPanel({ spaces: shallowRef([space]) })
    panel.openFiles(space.id)
    const opened = panel.activeTab.value as Extract<typeof panel.activeTab.value, { kind: 'files' }>
    panel.updateTreeView(opened, tab.treeView, true)
    expect(opened.treeView).toBeUndefined()
    panel.mapFileDocuments(opened.id, path => path.replace(/^src/, 'lib'))
    expect(panel.allTabs.value[0]).toMatchObject({ treeView: { expandedKeys: ['lib', 'lib/deep'], anchor: { key: 'lib/deep/a.md', offset: 6 } } })
  })

  it('refuses stale directory revisions instead of opening another binding', () => {
    const space = fileSpace()
    const panel = createTaskPanel({ spaces: shallowRef([space]), activeSpace: shallowRef(space) })
    expect(() => panel.locateFile({ spaceId: space.id, directoryId: space.primaryDirectory!.id, revision: space.primaryDirectory!.revision + 1, path: 'src' }, 'directory')).toThrow('FILE_DIRECTORY_UNAVAILABLE')
    expect(panel.allTabs.value).toEqual([])
  })

  it('preserves the located file when another file opens and prefers its tab when locating it again', () => {
    const space = fileSpace()
    const panel = createTaskPanel({ spaces: shallowRef([space]), activeSpace: shallowRef(space) })
    panel.openFiles(space.id)
    const tab = panel.activeTab.value!
    if (tab.kind !== 'files')
      throw new Error('Expected files tab')
    panel.locateFile({ ...(tab.target as SpaceFileTarget), path: 'src/a.md' }, 'file')
    panel.previewFile('/workspace/b.md', undefined, false)
    const second = panel.activeTab.value!
    expect(second).toMatchObject({ target: { path: 'b.md' }, tree: { visible: false } })
    expect(second).not.toHaveProperty('treeTarget')
    expect(panel.allTabs.value).toMatchObject([
      { id: tab.id, target: { path: 'src/a.md' }, treeTarget: { path: 'src/a.md', kind: 'file' } },
      { id: second.id, target: { path: 'b.md' } },
    ])

    panel.locateFile({ ...(tab.target as SpaceFileTarget), path: 'src/a.md' }, 'file')
    expect(panel.activeTab.value).toMatchObject({ id: tab.id, tree: { visible: true } })
    expect(panel.allTabs.value).toHaveLength(2)

    panel.locateFile({ ...(tab.target as SpaceFileTarget), path: 'src' }, 'directory')
    expect(panel.activeTab.value).toMatchObject({ treeTarget: { path: 'src', kind: 'directory' } })
    panel.openDirectory('/workspace/docs')
    expect(panel.activeTab.value).toMatchObject({ target: { path: '' }, expand: { path: 'docs' }, tree: { visible: true } })
    expect(panel.activeTab.value).toHaveProperty('treeTarget', undefined)
  })

  it('restores session panel visibility from the workbench snapshot', async () => {
    const activeConversationId = shallowRef<string | null>('conversation-a')
    const panel = createTaskPanel({ activeConversationId })
    panel.toggle()
    await nextTick()
    const snapshot = panel.snapshot()
    expect(snapshot.openStates).toContainEqual(['task:conversation-a', true])

    activeConversationId.value = 'conversation-b'
    await nextTick()
    expect(panel.isOpen.value).toBe(false)
    activeConversationId.value = 'conversation-a'
    await nextTick()
    expect(panel.isOpen.value).toBe(true)

    panel.toggle()
    await nextTick()
    panel.restoreSnapshot(snapshot)
    await nextTick()
    expect(panel.isOpen.value).toBe(true)
  })

  it('keeps independent browsing panel visibility global across task switches and mode changes', async () => {
    const activeConversationId = shallowRef<string | null>('conversation-a')
    const mode = shallowRef<'task' | 'independent'>('independent')
    const panel = createTaskPanel({ activeConversationId, mode })
    panel.toggle()
    await nextTick()
    activeConversationId.value = 'conversation-b'
    await nextTick()
    expect(panel.isOpen.value).toBe(true)

    mode.value = 'task'
    await nextTick()
    expect(panel.isOpen.value).toBe(false)
    mode.value = 'independent'
    await nextTick()
    expect(panel.isOpen.value).toBe(true)
  })

  it('opens and previews additional roots without a primary, and drops only revoked file tabs', async () => {
    const base = fileSpace()
    const additional = { ...base.primaryDirectory!, id: 'extra', root: '/extra', canonicalRoot: '/extra' }
    const space: LocalSpace = { ...base, additionalDirectories: [additional] }
    const spaces = shallowRef<readonly LocalSpace[]>([space])
    const activeSpace = shallowRef<LocalSpace | null>(space)
    const panel = createTaskPanel({ spaces, activeSpace })
    panel.openFiles(space.id)
    const primaryTab = panel.activeTab.value!
    panel.openFiles(space.id, additional.id)
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', rootName: 'extra', target: { directoryId: 'extra', path: '' } })
    panel.previewFile('/extra/note.txt')
    expect(panel.activeTab.value).toMatchObject({ target: { directoryId: 'extra', path: 'note.txt' } })
    expect(panel.canPreviewFile('/extra-escape/note.txt')).toBe(false)
    spaces.value = [base]
    activeSpace.value = base
    await nextTick()
    expect(panel.allTabs.value).toEqual([primaryTab])
    const extraOnly = { ...space, primaryDirectory: null }
    spaces.value = [extraOnly]
    activeSpace.value = extraOnly
    await nextTick()
    expect(panel.fileEntry.value).toEqual({ kind: 'directory', spaceId: space.id })
    expect(panel.canPreviewFile('note.txt')).toBe(false)
    panel.previewFile('/extra/note.txt')
    expect(panel.activeTab.value).toMatchObject({ target: { directoryId: 'extra', path: 'note.txt' } })
  })

  it('discards only context tabs owned by the closed new-task pane', async () => {
    const activeDraftId = shallowRef('first')
    const panel = createTaskPanel({ activeDraftId })
    panel.addBrowser()
    const first = panel.activeTab.value!
    activeDraftId.value = 'second'
    await nextTick()
    panel.addBrowser()
    const second = panel.activeTab.value!
    expect(panel.discardDraft('first')).toEqual([first])
    expect(panel.allTabs.value).toEqual([second])
    expect(panel.activeTab.value?.id).toBe(second.id)
  })

  it('keeps browser identity when a closed new-task pane releases independent context', () => {
    const activeDraftId = shallowRef('first')
    const mode = shallowRef<'task' | 'independent'>('task')
    const panel = createTaskPanel({ activeDraftId, mode })
    panel.addBrowser()
    const first = panel.activeTab.value!
    mode.value = 'independent'
    expect(panel.discardDraft('first')).toEqual([])
    expect(panel.allTabs.value).toEqual([{ ...first, scope: 'independent' }])
    expect(panel.activeTab.value?.id).toBe(first.id)
  })

  it('offers only authorized directories and hides the linked file entry without a current directory', async () => {
    const space = fileSpace()
    const unbound = { ...space, id: 'unbound', primaryDirectory: null }
    const revoked = { ...space, id: 'revoked', revokedAt: '2026-09-17T00:00:00.000Z' }
    const spaces = shallowRef<readonly LocalSpace[]>([space, unbound, revoked])
    const activeSpace = shallowRef<LocalSpace | null>(null)
    const mode = shallowRef<'task' | 'independent'>('task')
    const panel = createTaskPanel({ spaces, activeSpace, mode })
    expect(panel.fileEntry.value).toBeNull()
    activeSpace.value = unbound
    expect(panel.fileEntry.value).toBeNull()
    activeSpace.value = space
    expect(panel.fileEntry.value).toEqual({ kind: 'directory', spaceId: space.id })
    mode.value = 'independent'
    expect(panel.fileEntry.value).toEqual({ kind: 'space-picker' })
    expect(panel.fileSpaces.value.map(space => space.id)).toEqual([space.id])
    panel.openFiles(unbound.id)
    panel.openFiles(revoked.id)
    expect(panel.tabs.value).toEqual([])
    spaces.value = [{ ...space, primaryDirectory: { ...space.primaryDirectory!, revokedAt: '2026-09-17T00:00:00.000Z' } }]
    await nextTick()
    expect(panel.fileSpaces.value).toEqual([])
    mode.value = 'task'
    expect(panel.fileEntry.value).toBeNull()
  })

  it('retains an execution detail and change snapshot in their original task when the active task or branch changes', async () => {
    const conversation = shallowRef<string | null>('other-task')
    const branch = shallowRef<string | null>('other-branch')
    const panel = createTaskPanel({ activeConversationId: conversation, activeBranchId: branch })
    const source = { conversationId: 'execution-task', runId: 'child' }
    panel.openView('child-detail', 'Researcher', source)
    panel.openChanges({ ...changeSet('child-changes', 'execution-task', 1), runId: 'child' }, source, 'execution-branch')
    expect(panel.allTabs.value).toEqual([
      expect.objectContaining({ id: 'child-detail', scope: 'task:execution-task', source }),
      expect.objectContaining({ id: 'change-set:child-changes', scope: 'task:execution-task', source, branchId: 'execution-branch', changeSet: expect.objectContaining({ changeSetId: 'child-changes', runId: 'child' }) }),
    ])
    conversation.value = 'execution-task'
    branch.value = 'new-branch'
    await nextTick()
    expect(panel.allTabs.value[1]).toMatchObject({ source, branchId: 'execution-branch', changeSet: { changeSetId: 'child-changes' } })
  })

  it('isolates manual tabs and restores each task selection and panel visibility', async () => {
    const activeConversationId = shallowRef<string | null>(null)
    const panel = createTaskPanel({
      spaces: shallowRef([]),
      activeConversationId,
      activeRunId: shallowRef(null),
      changeSets: shallowRef([]),
      runOutputs: shallowRef([]),
    })
    panel.toggle()
    expect(panel.isOpen.value).toBe(true)
    expect(panel.canAddChanges.value).toBe(false)
    panel.openChanges()
    expect(panel.tabs.value).toEqual([])
    panel.addBrowser()
    const first = panel.activeTab.value!
    expect(first).toMatchObject({ kind: 'browser', conversationId: null })
    panel.addBrowser()
    const second = panel.activeTab.value!
    expect(second.id).not.toBe(first.id)

    for (const conversationId of ['conversation-1', 'conversation-2']) {
      activeConversationId.value = conversationId
      await nextTick()
      expect(panel.tabs.value).toEqual([])
      expect(panel.activeTab.value).toBeNull()
      expect(panel.isOpen.value).toBe(false)
      expect(panel.canAddChanges.value).toBe(true)
    }
    panel.addBrowser()
    const taskBrowser = panel.activeTab.value!
    activeConversationId.value = null
    expect(panel.tabs.value).toEqual([first, second])
    expect(panel.activeTab.value).toEqual(second)
    panel.selectTab(first.id)
    activeConversationId.value = 'conversation-2'
    expect(panel.tabs.value).toEqual([taskBrowser])
    expect(panel.activeTab.value).toEqual(taskBrowser)
    expect(panel.isOpen.value).toBe(true)
    panel.toggle()
    activeConversationId.value = null
    await nextTick()
    expect(panel.isOpen.value).toBe(true)
    expect(panel.activeTab.value).toEqual(first)
  })

  it('retains a file tab in its source space and removes it when the binding changes', async () => {
    const space = fileSpace()
    const spaces = shallowRef<readonly LocalSpace[]>([space])
    const activeSpace = shallowRef<LocalSpace | null>(space)
    const activeConversationId = shallowRef<string | null>(null)
    const panel = createTaskPanel({
      spaces,
      activeSpace,
      activeConversationId,
      activeRunId: shallowRef(null),
      changeSets: shallowRef([]),
      runOutputs: shallowRef([]),
    })
    panel.openFiles('space')
    const fileTab = panel.activeTab.value!
    panel.selectFile(fileTab.id, 'README.md')
    expect(panel.activeTab.value).toMatchObject({ kind: 'files', target: { spaceId: space.id, revision: 1, path: 'README.md' } })
    activeSpace.value = null
    activeConversationId.value = 'unbound-conversation'
    await nextTick()
    expect(panel.activeTab.value).toBeNull()
    expect(panel.tabs.value).toEqual([])
    panel.addBrowser()
    const browserTab = panel.activeTab.value
    spaces.value = [{ ...space, primaryDirectory: { ...space.primaryDirectory!, revision: 2 } }]
    await nextTick()
    expect(panel.tabs.value).toEqual([browserTab])
    expect(panel.isOpen.value).toBe(true)
    spaces.value = [space]
    await nextTick()
    expect(panel.tabs.value).toEqual([browserTab])
    activeConversationId.value = null
    expect(panel.tabs.value).toEqual([])
  })

  it('keeps file previews from the same directory separate in different tasks', () => {
    const space = fileSpace()
    const activeConversationId = shallowRef<string | null>('first')
    const panel = createTaskPanel({ activeConversationId, activeSpace: shallowRef(space), spaces: shallowRef([space]) })
    panel.previewFile('/workspace/README.md')
    const first = panel.activeTab.value!
    panel.addBrowser()
    panel.selectTab(first.id)
    activeConversationId.value = 'second'
    expect(panel.tabs.value).toEqual([])
    panel.previewFile('/workspace/other.txt')
    const second = panel.activeTab.value!
    expect(second.id).not.toBe(first.id)
    activeConversationId.value = 'first'
    expect(panel.activeTab.value).toEqual(first)
    expect(panel.activeTab.value).toMatchObject({ target: { path: 'README.md' } })
    activeConversationId.value = 'second'
    expect(panel.tabs.value).toEqual([second])
    expect(panel.activeTab.value).toMatchObject({ target: { path: 'other.txt' } })
  })

  it('focuses an existing file tab or opens a new tab for a different file', () => {
    const space = fileSpace()
    const panel = createTaskPanel({ activeSpace: shallowRef(space), spaces: shallowRef([space]) })

    panel.previewFile('/workspace/README.md')
    const firstTab = panel.activeTab.value!
    expect(firstTab).toMatchObject({ target: { path: 'README.md' } })
    expect(panel.tabs.value).toHaveLength(1)

    panel.addBrowser()
    expect(panel.activeTab.value?.kind).toBe('browser')
    expect(panel.tabs.value).toHaveLength(2)

    panel.previewFile('/workspace/README.md')
    expect(panel.activeTab.value?.id).toBe(firstTab.id)
    expect(panel.activeTab.value).toMatchObject({ target: { path: 'README.md' } })
    expect(panel.tabs.value).toHaveLength(2)

    panel.previewFile('/workspace/hello1.md')
    expect(panel.activeTab.value?.id).not.toBe(firstTab.id)
    expect(panel.activeTab.value).toMatchObject({ target: { path: 'hello1.md' } })
    expect(panel.tabs.value).toHaveLength(3)
    expect(panel.tabs.value.find(tab => tab.id === firstTab.id)).toEqual(firstTab)
  })

  it('reuses the open file tab when the same file is opened from another run', () => {
    const space = fileSpace()
    const panel = createTaskPanel({ activeConversationId: shallowRef('conversation'), activeSpace: shallowRef(space), spaces: shallowRef([space]) })
    panel.previewFile('/workspace/README.md', { conversationId: 'conversation', runId: 'run-a' })
    const firstTab = panel.activeTab.value!
    panel.addBrowser()
    panel.previewFile('/workspace/README.md', { conversationId: 'conversation', runId: 'run-b' })
    expect(panel.tabs.value).toHaveLength(2)
    expect(panel.activeTab.value?.id).toBe(firstTab.id)
    expect(panel.activeTab.value).toMatchObject({ target: { path: 'README.md' }, source: { runId: 'run-b' } })
  })

  it('isolates draft resources and carries them into the task created from that draft', () => {
    const activeConversationId = shallowRef<string | null>(null)
    const activeDraftId = shallowRef('first-draft')
    const panel = createTaskPanel({ activeConversationId, activeDraftId })
    panel.addBrowser()
    const firstId = panel.activeTab.value!.id
    panel.addBrowser()
    panel.selectTab(firstId)
    activeDraftId.value = 'second-draft'
    expect(panel.tabs.value).toEqual([])
    panel.addBrowser()
    const secondId = panel.activeTab.value!.id
    activeDraftId.value = 'first-draft'
    expect(panel.activeTab.value?.id).toBe(firstId)
    panel.adoptDraft('first-draft', 'created-task')
    activeConversationId.value = 'created-task'
    expect(panel.tabs.value).toHaveLength(2)
    expect(panel.activeTab.value).toMatchObject({ id: firstId, scope: 'task:created-task', conversationId: null })
    activeDraftId.value = 'second-draft'
    activeConversationId.value = null
    expect(panel.activeTab.value?.id).toBe(secondId)
  })

  it.each([true, false])('preserves the draft panel open=%s and selected browser on first-send adoption', async (open) => {
    const activeConversationId = shallowRef<string | null>(null)
    const activeDraftId = shallowRef('first-send-draft')
    const panel = createTaskPanel({ activeConversationId, activeDraftId })
    await nextTick()
    panel.addBrowser()
    const selected = panel.activeTab.value!
    panel.addBrowser()
    panel.selectTab(selected.id)
    if (!open)
      panel.toggle()
    await nextTick()
    expect(panel.isOpen.value).toBe(open)
    panel.adoptDraft('first-send-draft', 'created-task')
    activeConversationId.value = 'created-task'
    await nextTick()
    expect(panel.isOpen.value).toBe(open)
    expect(panel.activeTab.value).toMatchObject({ id: selected.id, scope: 'task:created-task' })
    expect(panel.tabs.value).toHaveLength(2)
    expect(panel.snapshot().openStates).toContainEqual(['task:created-task', open])
    activeConversationId.value = 'other-task'
    await nextTick()
    expect(panel.isOpen.value).toBe(false)
    activeConversationId.value = 'created-task'
    await nextTick()
    expect(panel.isOpen.value).toBe(open)
  })

  it('carries an open empty panel into the created conversation without forcing any tab open', async () => {
    const activeConversationId = shallowRef<string | null>(null)
    const panel = createTaskPanel({ activeConversationId, activeDraftId: shallowRef('empty-draft') })
    await nextTick()
    panel.toggle()
    await nextTick()
    expect(panel.isOpen.value).toBe(true)
    panel.adoptDraft('empty-draft', 'created-task')
    activeConversationId.value = 'created-task'
    await nextTick()
    expect(panel.isOpen.value).toBe(true)
    expect(panel.tabs.value).toEqual([])
  })

  it('adopts a background draft using its own visibility rather than the currently active draft', async () => {
    const activeConversationId = shallowRef<string | null>(null)
    const activeDraftId = shallowRef('first-draft')
    const panel = createTaskPanel({ activeConversationId, activeDraftId })
    await nextTick()
    panel.addBrowser()
    await nextTick()
    activeDraftId.value = 'second-draft'
    await nextTick()
    expect(panel.isOpen.value).toBe(false)
    panel.adoptDraft('first-draft', 'created-task')
    expect(panel.isOpen.value).toBe(false)
    activeConversationId.value = 'created-task'
    await nextTick()
    expect(panel.isOpen.value).toBe(true)
  })

  it('supersedes an in-flight workspace close when first-send adoption restores the same open panel', async () => {
    const activeConversationId = shallowRef<string | null>(null)
    const activeDraftId = shallowRef<string | null>('first-draft')
    const f = contextPanelFixture({ activeConversationId, activeDraftId })
    const pending: Array<() => Promise<void>> = []
    f.options.control = { ...f.options.control, execute: command => new Promise(resolve => pending.push(async () => {
      resolve(await f.host.execute(command))
    })) }
    const panel = f.scope.run(() => useTaskContextPanel(f.options))!
    await nextTick()
    panel.addBrowser()
    await pending.shift()!()
    await nextTick()
    expect(panel.isOpen.value).toBe(true)
    panel.adoptDraft('first-draft', 'created-task')
    activeDraftId.value = null // Workbench adoption can briefly remove the old active draft projection.
    activeConversationId.value = 'created-task'
    expect(pending).toHaveLength(2)
    await pending.shift()!()
    await nextTick()
    expect(panel.snapshot().openStates).toContainEqual(['task:created-task', true])
    expect(panel.snapshot().openStates).toContainEqual(['workspace', false])
    await pending.shift()!()
    await nextTick()
    expect(panel.isOpen.value).toBe(true)
    expect(panel.snapshot().openStates).toContainEqual(['task:created-task', true])
    // Once restoration settles, a deliberate user collapse must still be persisted.
    panel.toggle()
    await pending.shift()!()
    await nextTick()
    expect(panel.isOpen.value).toBe(false)
    expect(panel.snapshot().openStates).toContainEqual(['task:created-task', false])
  })

  it('opens conversation resources only after an explicit user action', async () => {
    const activeConversationId = shallowRef<string | null>('conversation-1')
    const runOutputs = shallowRef<ReadonlyArray<LocalRunOutput>>([
      output('run-1', [
        artifact('artifact-1', 'conversation-1', 'first.png'),
        artifact('artifact-2', 'conversation-1', 'second.png'),
      ]),
    ])
    const panel = createTaskPanel({
      spaces: shallowRef([]),
      activeConversationId,
      activeRunId: shallowRef(null),
      changeSets: shallowRef([]),
      runOutputs,
    })

    await nextTick()
    expect(panel.tabs.value).toEqual([])
    expect(panel.activeTab.value).toBeNull()

    panel.toggle()
    expect(panel.isOpen.value).toBe(true)
    expect(panel.tabs.value).toEqual([])
    expect(panel.activeTab.value).toBeNull()

    // Outputs never open a tab of their own, now or when more of them arrive: a card opens the file manager instead.
    runOutputs.value = [
      ...runOutputs.value,
      output('run-1-later', [artifact('artifact-later', 'conversation-1', 'later.png')]),
    ]
    await nextTick()
    expect(panel.tabs.value).toEqual([])

    panel.openBrowser({ conversationId: 'conversation-1', runId: 'run-1' })
    expect(panel.tabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ kind: 'browser', conversationId: 'conversation-1' })
    const browserTab = panel.activeTab.value!.id

    panel.closeTab(browserTab)
    expect(panel.tabs.value).toEqual([])

    activeConversationId.value = 'conversation-2'
    runOutputs.value = [output('run-2', [artifact('artifact-3', 'conversation-2', 'third.png')])]
    await nextTick()
    expect(panel.isOpen.value).toBe(false)
    expect(panel.tabs.value).toEqual([])
    expect(panel.activeTab.value).toBeNull()

    panel.openBrowser({ conversationId: 'conversation-2', runId: 'run-2' })
    expect(panel.isOpen.value).toBe(true)
    expect(panel.activeTab.value).toMatchObject({ kind: 'browser', conversationId: 'conversation-2' })

    activeConversationId.value = null
    await nextTick()
    expect(panel.isOpen.value).toBe(false)
    expect(panel.tabs.value).toEqual([])
  })

  it('does not restore a tab saved by the old output preview', () => {
    const panel = createTaskPanel({ spaces: shallowRef([]), activeConversationId: shallowRef<string | null>('conversation-1'), activeRunId: shallowRef(null), changeSets: shallowRef([]), runOutputs: shallowRef([]) })
    const saved = { id: 'artifact:first', scope: 'task:conversation-1', kind: 'artifact', label: 'first.md', viewMode: 'source', artifact: artifact('first', 'conversation-1', 'first.md') }
    expect(readContextTab(saved)).toBeNull()
    panel.restoreSnapshot({ tabs: [saved] })
    expect(panel.allTabs.value).toEqual([])
  })

  it('opens a run change set in the current conversation context', async () => {
    const activeConversationId = shallowRef<string | null>('conversation-1')
    const changeSets = shallowRef<ReadonlyArray<LocalChangeSetSummary>>([
      changeSet('changes-1', 'conversation-1', 2),
      changeSet('changes-2', 'conversation-2', 1),
    ])
    const panel = createTaskPanel({
      spaces: shallowRef([]),
      activeConversationId,
      activeRunId: shallowRef(null),
      changeSets,
      runOutputs: shallowRef([]),
    })

    await nextTick()
    panel.openChanges('changes-2')
    expect(panel.isOpen.value).toBe(false)
    expect(panel.tabs.value).toEqual([])

    panel.openChanges('changes-1')
    expect(panel.isOpen.value).toBe(true)
    expect(panel.activeTab.value).toMatchObject({
      changeSet: { changeSetId: 'changes-1', fileCount: 2 },
      id: 'changes:conversation-1',
      kind: 'changes',
    })

    panel.openChanges()
    expect(panel.tabs.value).toHaveLength(1)
    expect(panel.activeTab.value).toMatchObject({ changeSet: null })
    panel.openChanges('changes-1')
    expect(panel.tabs.value).toHaveLength(1)

    activeConversationId.value = 'conversation-2'
    await nextTick()
    expect(panel.isOpen.value).toBe(false)
    expect(panel.tabs.value).toEqual([])
  })

  it('reuses one independent tab for a file opened from the file manager and from a card, in either order', () => {
    const space = fileSpace()
    const mode = shallowRef<'task' | 'independent'>('independent')
    const activeConversationId = shallowRef<string | null>('conversation')
    const panel = createTaskPanel({
      mode,
      activeConversationId,
      activeSpace: shallowRef(space),
      spaces: shallowRef([space]),
    })
    const source = { conversationId: 'conversation', runId: 'run-a' }
    const file = { spaceId: space.id, directoryId: space.primaryDirectory!.id, revision: 1, path: 'README.md' }

    panel.openFiles(space.id)
    const manager = panel.activeTab.value!
    panel.selectFile(manager.id, 'README.md')
    panel.previewFile('/workspace/README.md', source, false)
    expect(panel.allTabs.value.filter(tab => tab.kind === 'files').map(tab => tab.id)).toEqual([manager.id])
    expect(panel.activeTab.value).toMatchObject({ id: manager.id, scope: 'independent', target: { path: 'README.md' } })

    panel.openFiles(space.id)
    const unrelated = panel.activeTab.value!
    panel.selectFile(unrelated.id, 'notes.md')
    panel.previewFile('/workspace/other.md', source, false)
    expect(panel.activeTab.value).toMatchObject({ scope: 'task:conversation', target: { path: 'other.md' } })
    expect(panel.activeTab.value?.id).not.toBe(unrelated.id)
    expect(panel.allTabs.value.filter(tab => tab.kind === 'files')).toMatchObject([
      { id: manager.id, scope: 'independent', target: { path: 'README.md' } },
      { id: unrelated.id, scope: 'independent', target: { path: 'notes.md' } },
      { scope: 'task:conversation', target: { path: 'other.md' } },
    ])

    const otherSource = { conversationId: 'other', runId: 'run-b' }
    panel.previewFile('/workspace/other.md', otherSource, false)
    const otherTab = panel.activeTab.value!
    expect(otherTab).toMatchObject({ scope: 'task:other', target: { path: 'other.md' } })
    expect(panel.allTabs.value.find(tab => tab.id === unrelated.id)).toMatchObject({ target: { path: 'notes.md' } })
    panel.previewFile('/workspace/README.md', source, false)
    expect(panel.activeTab.value?.id).toBe(manager.id)
    expect(panel.allTabs.value.find(tab => tab.id === otherTab.id)).toMatchObject({ scope: 'task:other', target: { path: 'other.md' } })

    const reverse = createTaskPanel({
      mode,
      activeConversationId,
      activeSpace: shallowRef(space),
      spaces: shallowRef([space]),
    })
    reverse.previewFile('/workspace/README.md', source, false)
    const artifactTab = reverse.activeTab.value!
    expect(artifactTab).toMatchObject({ scope: 'task:conversation', target: { path: 'README.md' } })
    expect(reverse.openSpaceFile(file, false)?.tabId).toBe(artifactTab.id)
    expect(reverse.allTabs.value.filter(tab => tab.kind === 'files')).toHaveLength(1)

    activeConversationId.value = 'viewer'
    const grant = { conversationId: 'owner', root: '/work/out', path: 'a.md' }
    reverse.openGrantedFile(grant, { conversationId: 'owner', runId: 'run-a' }, false)
    const grantTab = reverse.activeTab.value!
    expect(reverse.openGrantedSourceFile(grant, false)?.tabId).toBe(grantTab.id)
    expect(reverse.allTabs.value.filter(tab => tab.kind === 'files' && tab.id !== artifactTab.id)).toHaveLength(1)
    reverse.openGrantedFile({ ...grant, conversationId: 'viewer' }, { conversationId: 'viewer', runId: 'run-b' }, false)
    expect(reverse.activeTab.value?.id).not.toBe(grantTab.id)
    expect(reverse.allTabs.value.find(tab => tab.id === grantTab.id)).toMatchObject({ scope: 'task:owner', target: grant })
  })

  it('does not reuse another task file tab when space mode shows both tasks', () => {
    const space = fileSpace()
    const panel = createTaskPanel({
      mode: shallowRef('space'),
      activeConversationId: shallowRef<string | null>('a'),
      scopeSpaceIds: shallowRef(new Map<string, string | null>([['task:a', 'first'], ['task:b', 'first']])),
      activeSpace: shallowRef(space),
      spaces: shallowRef([space]),
    })
    const sourceA = { conversationId: 'a', runId: 'run-a' }
    const sourceB = { conversationId: 'b', runId: 'run-b' }
    panel.previewFile('/workspace/README.md', sourceA, false)
    const first = panel.activeTab.value!
    panel.previewFile('/workspace/other.md', sourceB, false)
    const second = panel.activeTab.value!
    expect(second.id).not.toBe(first.id)
    expect(panel.allTabs.value.filter(tab => tab.kind === 'files')).toMatchObject([
      { id: first.id, scope: 'task:a', target: { path: 'README.md' } },
      { id: second.id, scope: 'task:b', target: { path: 'other.md' } },
    ])
    panel.previewFile('/workspace/README.md', sourceA, false)
    expect(panel.activeTab.value?.id).toBe(first.id)
    expect(panel.allTabs.value.find(tab => tab.id === second.id)).toMatchObject({ scope: 'task:b', target: { path: 'other.md' } })
  })

  it('attributes a reopened panel to the card that opened it, not the previous file tab', async () => {
    const space = fileSpace()
    const fixture = contextPanelFixture({
      activeConversationId: shallowRef('conversation'),
      activeRunId: shallowRef('stale-run'),
      activeSpace: shallowRef(space),
      spaces: shallowRef([space]),
    })
    const panel = fixture.scope.run(() => useTaskContextPanel(fixture.options))!
    const sourceA = { conversationId: 'conversation', runId: 'run-a' }
    const sourceB = { conversationId: 'conversation', runId: 'run-b' }
    const sourceC = { conversationId: 'conversation', runId: 'run-c' }
    const sourceD = { conversationId: 'conversation', runId: 'run-d' }
    const opens = () => fixture.operations.filter(operation => operation.action === 'open').map(operation => operation.source)

    await nextTick()
    panel.previewFile('/workspace/a.md', sourceA, false)
    await nextTick()
    const tabId = panel.activeTab.value!.id
    expect(panel.activeTab.value).toMatchObject({ source: sourceA, target: { path: 'a.md' } })
    expect(opens().at(-1)).toEqual(sourceA)

    await panel.closePanel()
    panel.previewFile('/workspace/a.md', sourceB, false)
    await nextTick()
    expect(panel.activeTab.value).toMatchObject({ id: tabId, source: sourceB, target: { path: 'a.md' } })
    expect(opens().at(-1)).toEqual(sourceB)

    await panel.closePanel()
    panel.previewFile('/workspace/b.md', sourceC, false)
    await nextTick()
    const secondId = panel.activeTab.value!.id
    expect(secondId).not.toBe(tabId)
    expect(panel.activeTab.value).toMatchObject({ source: sourceC, target: { path: 'b.md' } })
    expect(opens().at(-1)).toEqual(sourceC)

    await panel.closePanel()
    panel.openDirectory('/workspace/docs', sourceD)
    await nextTick()
    expect(panel.activeTab.value).toMatchObject({ id: secondId, source: sourceD, expand: { path: 'docs' } })
    expect(opens().at(-1)).toEqual(sourceD)

    await panel.closePanel()
    const granted = { conversationId: 'conversation', runId: 'run-e' }
    panel.openGrantedDirectory({ conversationId: 'conversation', root: '/granted', path: 'nest' }, granted)
    await nextTick()
    const grantedId = panel.activeTab.value!.id
    expect(grantedId).not.toBe(tabId)
    expect(panel.activeTab.value).toMatchObject({ source: granted, target: { root: '/granted', path: '' }, expand: { path: 'nest' } })
    expect(opens().at(-1)).toEqual(granted)

    await panel.closePanel()
    const grantedAgain = { conversationId: 'conversation', runId: 'run-f' }
    panel.openGrantedDirectory({ conversationId: 'conversation', root: '/granted', path: 'nest' }, grantedAgain)
    await nextTick()
    expect(panel.activeTab.value).toMatchObject({ id: grantedId, source: grantedAgain })
    expect(opens().at(-1)).toEqual(grantedAgain)
  })
})

function fileSpace(): LocalSpace {
  const now = '2026-09-10T00:00:00.000Z'
  return {
    id: 'space',
    name: 'Files',
    icon: 'folder',
    iconColor: 'default',
    memoryScope: 'space_only',
    activeRunCount: 0,
    additionalDirectories: [],
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
    primaryDirectory: {
      id: 'directory',
      spaceId: 'space',
      root: '/workspace',
      canonicalRoot: '/workspace',
      revision: 1,
      accessGrantedAt: now,
      resourcesTrustedAt: now,
      revokedAt: null,
      createdAt: now,
      updatedAt: now,
    },
  }
}

function changeSet(
  changeSetId: string,
  conversationId: string,
  fileCount: number,
): LocalChangeSetSummary {
  return {
    changeSetId,
    conversationId,
    coverage: 'complete',
    fileCount,
    runId: `run-${changeSetId}`,
    status: 'completed',
    updatedAt: '2026-08-27T00:00:00.000Z',
  }
}

function output(runId: string, artifacts: ReadonlyArray<LocalArtifact>): LocalRunOutput {
  return {
    artifacts,
    createdAt: '2026-08-27T00:00:00.000Z',
    runId,
    sourceToolCallId: `tool-${runId}`,
  }
}

function artifact(
  artifactId: string,
  conversationId: string,
  path: string,
  kind: LocalArtifact['kind'] = 'file',
): LocalArtifact {
  const name = path.split('/').at(-1)!
  return {
    artifactId,
    conversationId,
    createdAt: '2026-08-27T00:00:00.000Z',
    kind,
    mimeType: kind === 'directory' ? 'inode/directory' : 'image/png',
    name,
    path: `/workspace/${path}`,
    previewUrl: null,
    runId: `run-${artifactId}`,
    sizeBytes: kind === 'directory' ? 0 : 1,
    sourceArtifactId: null,
    sourceToolCallId: `tool-${artifactId}`,
    updatedAt: '2026-08-27T00:00:00.000Z',
  }
}
