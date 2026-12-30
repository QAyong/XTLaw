import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { SpaceFilesChange } from '@buddy-shared/spaces/spaceFileApi'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkbenchStateStore } from '@buddy-electron/main/workbench/WorkbenchStateStore'
import { expect, it, onTestFinished, vi } from 'vitest'
import { computed, effectScope, nextTick, shallowRef, watch } from 'vue'
import { createTaskPanel } from '@/modules/tasks/state/context-panel/__tests__/contextPanelFixture'
import { ContributionRegistry } from '@/workbench/services/ContributionRegistry'
import { WorkbenchController } from '@/workbench/services/WorkbenchController'
import { WorkbenchPersistence } from '@/workbench/services/WorkbenchPersistence'
import { WorkingCopyService } from '@/workbench/services/WorkingCopyService'
import { useWorkspaceFilePreview } from '../useWorkspaceFilePreview'

const now = '2026-09-10T00:00:00.000Z'
const space: LocalSpace = {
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
  primaryDirectory: { id: 'dir', spaceId: 'space', root: '/fixture', canonicalRoot: '/fixture', revision: 1, accessGrantedAt: now, resourcesTrustedAt: now, revokedAt: null, createdAt: now, updatedAt: now },
}

type Cleanups = Array<() => Promise<void>>

async function start(directory: string, cleanups: Cleanups) {
  const scope = effectScope()
  const store = new WorkbenchStateStore(directory)
  const controller = new WorkbenchController(new ContributionRegistry())
  const copies = new WorkingCopyService({ read: async () => ({ text: '', etag: '' }), save: async () => {
    throw new Error('unused')
  } })
  const persistence = new WorkbenchPersistence({ read: () => store.read(), write: (state, options) => store.write(state, options?.resetRecovery) }, controller, copies, vi.fn())
  let closed = false
  cleanups.push(async () => {
    if (closed)
      return
    closed = true
    scope.stop()
    await persistence.dispose()
    await copies.dispose()
    await controller.dispose()
    controller.registry.dispose()
  })
  await persistence.restore()
  const panel = createTaskPanel({ spaces: shallowRef([space]) })
  panel.restoreSnapshot(controller.layout.auxiliary.context)
  // Same auxiliary snapshot bridge as DesktopAppProvider: react to tab changes after state has updated.
  scope.run(() => watch(() => JSON.stringify(panel.snapshot()), (snapshot) => {
    controller.setAuxiliary('context', JSON.parse(snapshot))
  }, { immediate: true }))

  const tree: Record<string, Array<{ name: string, kind: 'file' | 'directory', unavailable?: boolean }>> = {
    '': [
      { name: 'src', kind: 'directory' },
      { name: 'lib', kind: 'directory' },
      { name: 'private', kind: 'directory', unavailable: true },
      { name: 'README.md', kind: 'file' },
    ],
    'src': [{ name: 'doc.txt', kind: 'file' }, { name: 'deep', kind: 'directory' }],
    'src/deep': [{ name: 'leaf.txt', kind: 'file' }],
    'lib': [{ name: 'note.md', kind: 'file' }],
  }
  let failList = false
  let extraRootFile = false
  let notify: ((event: SpaceFilesChange) => void) | undefined
  const listDirectory = vi.fn(async ({ path }: { path: string }) => {
    if (failList)
      throw new Error('Disk unreadable')
    const items = [...(tree[path] ?? [])]
    if (path === '' && extraRootFile)
      items.push({ name: 'added.txt', kind: 'file' })
    return {
      entries: items.map(entry => ({ name: entry.name, path: path ? `${path}/${entry.name}` : entry.name, kind: entry.kind, unavailable: !!entry.unavailable })),
      nextCursor: null,
    }
  })
  const api = {
    listDirectory,
    onFilesChanged(listener: (event: SpaceFilesChange) => void) {
      notify = listener
      return () => notify = undefined
    },
  }

  const previews = new Map<string, ReturnType<typeof useWorkspaceFilePreview>>()
  function previewFor(id: string) {
    let preview = previews.get(id)
    if (!preview) {
      const selected = computed(() => {
        const active = panel.groupActiveTab(panel.groupOf(id))
        return active?.kind === 'files' && active.id === id ? active : null
      })
      preview = scope.run(() => useWorkspaceFilePreview(selected, api as never, panel.hasTab, panel.updateTreeView))!
      previews.set(id, preview)
    }
    return preview
  }
  function show(id?: string) {
    const selectedId = id ?? panel.activeTab.value?.id
    if (!selectedId)
      throw new Error('Expected an active file tab')
    if (panel.activeTab.value?.id !== selectedId)
      panel.selectTab(selectedId)
    return previewFor(selectedId).current.value!
  }

  await nextTick()
  return {
    panel,
    controller,
    persistence,
    listDirectory,
    show,
    preview: (id: string) => previewFor(id),
    addRootFile() {
      extraRootFile = true
      notify?.({ kind: 'changed', spaceId: 'space', directoryId: 'dir', directoryRevision: 1, revision: 2, operationId: 'external' })
    },
    setFailList(value: boolean) {
      failList = value
    },
  }
}

async function profile(cleanups: Cleanups) {
  const directory = await mkdtemp(join(tmpdir(), 'xtlaw-tree-test-'))
  onTestFinished(async () => {
    await stopAll(cleanups)
    await rm(directory, { recursive: true, force: true })
  })
  return directory
}

async function stopAll(cleanups: Cleanups) {
  for (const cleanup of cleanups.splice(0).reverse())
    await cleanup()
}

it('round trips two independent views of one binding through a real workbench file without search input or nodes', async () => {
  const cleanups: Cleanups = []
  const directory = await profile(cleanups)
  const first = await start(directory, cleanups)
  first.panel.openFiles(space.id)
  const filesId = first.panel.activeTab.value!.id
  first.panel.updateTreeView(first.panel.activeTab.value as never, { treeWidth: 220, treeVisible: true, searching: false, expandedKeys: ['src', 'missing'], anchor: null })
  const files = first.show(filesId)
  await vi.waitFor(() => expect(files.anchorReady).toBe(true))
  files.expandedKeys = ['src']
  await first.preview(filesId).refresh()
  files.treeWidth = 321
  files.anchor = { key: 'src/doc.txt', offset: 7 }
  files.search.query = 'unopened-private-query'

  first.panel.openFiles(space.id)
  const searchId = first.panel.activeTab.value!.id
  expect(searchId).not.toBe(filesId)
  const search = first.show(searchId)
  await vi.waitFor(() => expect(search.anchorReady).toBe(true))
  search.searching = true
  search.search.query = 'transient query'
  search.treeWidth = 191

  // Previews are cached per tab and only receive a tab object while it is active in its group.
  expect(first.preview(filesId).current.value).toBeNull()
  first.panel.selectTab(filesId)
  expect(first.preview(filesId).current.value?.treeWidth).toBe(321)
  first.panel.selectTab(searchId)
  first.panel.flushTreeViews()
  await nextTick()
  await first.persistence.flush()
  const serialized = await readFile(join(directory, 'workbench.json'), 'utf8')
  expect(serialized).toContain('"treeView"')
  expect(serialized).not.toMatch(/transient query|unopened-private-query|"search"|loadingKeys|"nodes"|"missing"/)

  const second = await start(directory, cleanups)
  expect(second.panel.allTabs.value.map(tab => tab.id)).toEqual([filesId, searchId])
  expect(second.listDirectory).not.toHaveBeenCalled()
  const restoredSearch = second.show(searchId)
  await vi.waitFor(() => expect(restoredSearch.anchorReady).toBe(true))
  expect(restoredSearch).toMatchObject({ treeWidth: 191, treeVisible: true, searching: true, expandedKeys: [], anchor: null, search: { query: '' } })
  expect(second.listDirectory).not.toHaveBeenCalledWith(expect.objectContaining({ path: 'src' }))

  const restoredFiles = second.show(filesId)
  await vi.waitFor(() => expect(restoredFiles.anchorReady && restoredFiles.nodes.some(node => node.key === 'src')).toBe(true))
  expect(restoredFiles).toMatchObject({ treeWidth: 321, treeVisible: true, searching: false, expandedKeys: ['src'], anchor: { key: 'src/doc.txt', offset: 7 }, search: { query: '' } })
  expect(second.listDirectory.mock.calls.map(([target]) => target.path)).toEqual(['', '', 'src'])
  await stopAll(cleanups)
})

it('coalesces scroll and width before full snapshots and flushes on explicit flush or tab switch without reloading directories', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const cleanups: Cleanups = []
  const directory = await profile(cleanups)
  const f = await start(directory, cleanups)
  f.panel.openFiles(space.id)
  const id = f.panel.activeTab.value!.id
  const view = f.show(id)
  await vi.advanceTimersByTimeAsync(0)
  expect(view.anchorReady).toBe(true)
  const snapshot = vi.spyOn(f.panel, 'snapshot')
  const before = f.controller.layoutRevision
  const loadsBefore = f.listDirectory.mock.calls.length
  for (let i = 0; i < 100; i++) {
    view.anchor = { key: 'lib', offset: i % 24 }
    view.treeWidth = 200 + i
    await nextTick()
  }
  expect(snapshot).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(249)
  expect(snapshot).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await nextTick()
  expect(snapshot).toHaveBeenCalledTimes(1)
  expect(f.controller.layoutRevision).toBe(before + 1)
  expect(f.controller.layout.auxiliary.context).toHaveProperty('tabs.0.treeView', { anchor: { key: 'lib', offset: 3 }, treeVisible: true, searching: false, treeWidth: 299, expandedKeys: [] })

  view.anchor = { key: 'lib', offset: 3 }
  await vi.advanceTimersByTimeAsync(500)
  expect(snapshot).toHaveBeenCalledTimes(1)
  expect(f.listDirectory.mock.calls.length).toBe(loadsBefore)

  // Switching away flushes pending deferred scroll/width immediately instead of dropping them.
  view.treeWidth = 275
  await nextTick()
  f.panel.openFiles(space.id)
  await nextTick()
  expect(snapshot.mock.calls.length).toBeGreaterThanOrEqual(2)
  expect(f.controller.layout.auxiliary.context).toHaveProperty('tabs.0.treeView.treeWidth', 275)
  expect(snapshot).toHaveBeenCalledTimes(2)
})

it('remaps pending anchors and expanded folders with documents including inactive tabs and drops removed paths', async () => {
  const cleanups: Cleanups = []
  const f = await start(await profile(cleanups), cleanups)
  f.panel.openFiles(space.id)
  const id = f.panel.activeTab.value!.id
  const view = f.show(id)
  f.panel.selectFile(id, 'src/doc.txt')
  view.expandedKeys = ['src']
  await f.preview(id).refresh()
  view.anchor = { key: 'src/doc.txt', offset: 8 }
  await nextTick()

  f.panel.mapFileDocuments(id, path => path.replace(/^src/, 'lib'))
  await nextTick()
  expect(view).toMatchObject({ expandedKeys: ['lib'], anchor: { key: 'lib/doc.txt', offset: 8 } })
  expect(f.panel.activeTab.value).toMatchObject({ target: { path: 'lib/doc.txt' }, treeView: { expandedKeys: ['lib'], anchor: view.anchor } })

  // Closing the open file preview keeps the tree anchor on the still-existing row.
  f.panel.selectFile(id, '')
  await nextTick()
  expect(view.anchor).toEqual({ key: 'lib/doc.txt', offset: 8 })
  expect(f.panel.activeTab.value).toMatchObject({ target: { path: '' }, treeView: { anchor: { key: 'lib/doc.txt', offset: 8 } } })

  // An inactive tab picks up external path remaps when it becomes active again.
  f.panel.openFiles(space.id)
  f.panel.mapFileDocuments(id, path => path.replace(/^lib/, 'src'))
  expect(view.expandedKeys).toEqual(['lib'])
  f.panel.selectTab(id)
  expect(view).toMatchObject({ expandedKeys: ['src'], anchor: { key: 'src/doc.txt', offset: 8 } })

  // Deleting the anchored row maps it to '' and drops both the expanded path and the anchor.
  f.panel.mapFileDocuments(id, () => '')
  expect(view).toMatchObject({ expandedKeys: [], anchor: null })
  expect(f.panel.snapshot().tabs[0]).toMatchObject({ target: { path: '' }, treeView: { expandedKeys: [], anchor: null } })
  await stopAll(cleanups)
})

it('lets an explicit locate override a hidden tree, open search pane and stale anchor and is not replayed from snapshot', async () => {
  const cleanups: Cleanups = []
  const directory = await profile(cleanups)
  const f = await start(directory, cleanups)
  f.panel.restoreTab({
    kind: 'files',
    id: 'reveal',
    scope: 'draft:draft-new',
    rootName: 'fixture',
    target: { spaceId: 'space', directoryId: 'dir', revision: 1, path: '' },
    treeTarget: { kind: 'file', path: 'src/doc.txt' },
    treeView: { treeWidth: 260, treeVisible: false, searching: true, expandedKeys: ['lib'], anchor: { key: 'lib/note.md', offset: 4 } },
  })
  const view = f.show('reveal')
  expect(view).toMatchObject({ treeWidth: 260, treeVisible: true, searching: false, anchor: null, pendingReveal: { kind: 'file', path: 'src/doc.txt' } })
  await vi.waitFor(() => {
    if (!view.anchorReady || view.treeFailed || view.expandedKeys.join(',') !== 'lib,src')
      throw new Error('Reveal directories are still loading')
  })
  expect(view.expandedKeys).toEqual(['lib', 'src'])
  expect(view.pendingReveal?.path).toBe('src/doc.txt')

  // Simulate ExplorerTree completing the reveal, then the user scrolling elsewhere.
  view.pendingReveal = undefined
  view.anchor = { key: 'lib', offset: 9 }
  expect(view.anchor).toEqual({ key: 'lib', offset: 9 })
  f.panel.flushTreeViews()
  await nextTick()
  expect(f.panel.snapshot().tabs[0]).not.toHaveProperty('treeTarget')
  expect(f.panel.activeTab.value?.kind === 'files' && f.panel.activeTab.value.treeView?.anchor).toEqual({ key: 'lib', offset: 9 })

  // Switching tabs and back does not replay the completed locate or overwrite the user's new anchor.
  f.panel.openFiles(space.id)
  f.panel.selectTab('reveal')
  expect(view.pendingReveal).toBeUndefined()
  expect(view.anchor).toEqual({ key: 'lib', offset: 9 })
  expect(view.expandedKeys).toContain('src')

  // Restart restores the saved position without the consumed reveal.
  f.panel.flushTreeViews()
  await nextTick()
  await f.persistence.flush()
  const restarted = await start(directory, cleanups)
  const restored = restarted.show('reveal')
  expect(restored.pendingReveal).toBeUndefined()
  expect(restored.anchor).toEqual({ key: 'lib', offset: 9 })
  expect(restored.treeVisible).toBe(true)

  // A fresh locate on the existing tab takes priority over the current scroll position immediately.
  restarted.panel.locateFile({ spaceId: 'space', directoryId: 'dir', revision: 1, path: 'src/doc.txt' }, 'file')
  expect(restored).toMatchObject({ treeVisible: true, searching: false, anchor: null, pendingReveal: { path: 'src/doc.txt', kind: 'file' } })
  await stopAll(cleanups)
})

it('keeps the saved anchor across manual and background refreshes, including recovery from a failed refresh', async () => {
  const cleanups: Cleanups = []
  const f = await start(await profile(cleanups), cleanups)
  f.panel.openFiles(space.id)
  const id = f.panel.activeTab.value!.id
  f.panel.updateTreeView(f.panel.activeTab.value as never, { treeWidth: 240, treeVisible: true, searching: false, expandedKeys: ['src'], anchor: { key: 'src/doc.txt', offset: 5 } })
  const view = f.show(id)
  await vi.waitFor(() => expect(view.anchorReady && view.nodes.some(node => node.key === 'src' && !!node.children?.length)).toBe(true))
  expect(view.anchor).toEqual({ key: 'src/doc.txt', offset: 5 })

  await f.preview(id).refresh()
  expect(view.anchor).toEqual({ key: 'src/doc.txt', offset: 5 })
  expect(view.expandedKeys).toEqual(['src'])

  // Refresh failures keep the last known anchor and expansion so a later retry can restore them in place.
  f.setFailList(true)
  await f.preview(id).refresh()
  expect(view.treeFailed).toBe(true)
  expect(view.anchor).toEqual({ key: 'src/doc.txt', offset: 5 })
  expect(view.expandedKeys).toEqual(['src'])

  f.setFailList(false)
  f.addRootFile()
  await vi.waitFor(() => {
    if (view.treeFailed || !view.nodes.some(node => node.key === 'added.txt'))
      throw new Error('Background refresh has not arrived yet')
  })
  expect(view.anchor).toEqual({ key: 'src/doc.txt', offset: 5 })
  expect(view.expandedKeys).toEqual(['src'])
  expect(view.anchorReady).toBe(true)
  await stopAll(cleanups)
})
