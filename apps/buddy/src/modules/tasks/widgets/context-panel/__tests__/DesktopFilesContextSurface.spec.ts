// @vitest-environment jsdom
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { TaskFilesContextTab } from '../../../model/context-panel/taskContextPanel'
import type { WorkspaceFilesApi } from '../useWorkspaceFilePreview'
import { expect, it, onTestFinished, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, shallowRef } from 'vue'
import { createTaskPanel } from '../../../state/context-panel/__tests__/contextPanelFixture'
import DesktopFilesContextSurface from '../DesktopFilesContextSurface.vue'
import { useWorkspaceFilePreview } from '../useWorkspaceFilePreview'

vi.mock('@/modules/files/ui', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    WorkspaceExplorer: defineComponent({
      props: ['anchor', 'anchorReady', 'reveal', 'expand', 'expandedKeys', 'target'],
      emits: ['update:anchor', 'revealed', 'select', 'openInTab', 'update:expandedKeys'],
      setup(props, { emit }) {
        return () => h('div', {
          'data-testid': 'explorer-stub',
          'data-anchor': JSON.stringify(props.anchor ?? null),
          'data-reveal': JSON.stringify(props.reveal ?? null),
          'data-expand': JSON.stringify(props.expand ?? null),
          'data-anchor-ready': String(!!props.anchorReady),
        }, [
          h('button', { 'data-anchor-update': '1', 'onClick': () => emit('update:anchor', { key: 'archive/42.txt', offset: 7 }) }),
          h('button', { 'data-reveal-done': '1', 'onClick': () => emit('revealed') }),
          h('button', { 'data-open-tab': '1', 'onClick': () => emit('openInTab', 'archive/note.md') }),
        ])
      },
    }),
  }
})

vi.mock('@vueuse/core', async (original) => {
  const actual = await original<typeof import('@vueuse/core')>()
  const { shallowRef } = await import('vue')
  return { ...actual, useElementSize: () => ({ width: shallowRef(1000), height: shallowRef(600) }) }
})

vi.mock('naive-ui', async (original) => {
  const actual = await original<typeof import('naive-ui')>()
  return { ...actual, NVirtualList: defineComponent({
    props: ['items'],
    setup(props, { slots, expose }) {
      expose({ scrollTo: vi.fn() })
      return () => h('div', (props.items as unknown[]).map(item => slots.default?.({ item })))
    },
  }) }
})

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

function mountSurface(options: { path?: string, tree?: TaskFilesContextTab['tree'], treeView?: TaskFilesContextTab['treeView'], expand?: TaskFilesContextTab['expand'] } = {}) {
  const panel = createTaskPanel({ spaces: shallowRef([space]) })
  const target = { spaceId: space.id, directoryId: 'dir', revision: 1, path: options.path ?? '' }
  panel.restoreTab({
    id: 'files:surface',
    kind: 'files',
    scope: 'draft:draft-new',
    rootName: 'fixture',
    target,
    tree: options.tree,
    treeView: options.treeView,
    expand: options.expand,
  })
  panel.selectTab('files:surface')
  const files = {
    searchDirectory: vi.fn(async () => ({ limited: false, hits: [] })),
    listDirectory: vi.fn(async ({ path }: { path: string }) => ({
      entries: path === ''
        ? [
            { name: 'archive', path: 'archive', kind: 'directory', unavailable: false },
            { name: 'report.docx', path: 'report.docx', kind: 'file', unavailable: false },
          ]
        : Array.from({ length: 60 }, (_, index) => {
            const name = `${String(index).padStart(2, '0')}.txt`
            return { name, path: `${path}/${name}`, kind: 'file' as const, unavailable: false }
          }),
      nextCursor: null,
    })),
    fileHistory: async () => [],
    revealFile: vi.fn(),
    acknowledgeFileOperation: vi.fn(),
    cancelFileOperation: async () => null,
    onFilesChanged: () => () => {},
  } as unknown as WorkspaceFilesApi

  const root = document.createElement('div')
  document.body.append(root)
  const openFileInTab = vi.fn()
  let preview: ReturnType<typeof useWorkspaceFilePreview> | undefined
  const app = createApp({
    setup() {
      const tabId = panel.activeTab.value!.id
      const activeTab = computed(() => {
        const active = panel.groupActiveTab(panel.groupOf(tabId))
        return active?.kind === 'files' && active.id === tabId ? active : null
      })
      preview = useWorkspaceFilePreview(activeTab, files, panel.hasTab, panel.updateTreeView)
      return () => h(DesktopFilesContextSurface, {
        tab: activeTab.value,
        filePreview: preview!,
        files,
        language: 'zh-CN',
        openFileInTab,
        onSelect: (id: string, path: string) => panel.selectFile(id, path),
      }, {
        file: ({ tab }: { tab: TaskFilesContextTab }) => h('div', { 'data-testid': 'file-slot', 'data-path': tab.target.path }, tab.target.path),
      })
    },
  })
  app.mount(root)
  onTestFinished(() => {
    app.unmount()
    root.remove()
  })
  return { root, panel, openFileInTab, preview: preview! }
}

it('passes anchor, expand and pending reveal to the explorer and writes emitted anchors back to the tab view', async () => {
  const saved = { treeWidth: 286, treeVisible: true, searching: false, expandedKeys: ['archive'], anchor: { key: 'archive/30.txt', offset: 6 } }
  const { root, panel } = mountSurface({ treeView: saved, expand: { path: 'archive', token: 'folder-1' } })
  await vi.waitFor(() => expect(root.querySelector('[data-anchor-ready="true"]')).not.toBeNull())
  const stub = () => root.querySelector<HTMLElement>('[data-testid="explorer-stub"]')!
  expect(JSON.parse(stub().dataset.anchor!)).toEqual({ key: 'archive/30.txt', offset: 6 })
  expect(JSON.parse(stub().dataset.expand!)).toEqual({ path: 'archive', token: 'folder-1' })
  expect(root.querySelector<HTMLElement>('.desktop-context-split__tree')!.style.width).toBe('286px')

  // Anchor edits from ExplorerTree are debounced into the tab view and flushed together on demand.
  root.querySelector<HTMLButtonElement>('[data-anchor-update]')!.click()
  expect(tabOf(panel).treeView?.anchor).toEqual({ key: 'archive/30.txt', offset: 6 })
  panel.flushTreeViews()
  await nextTick()
  expect(tabOf(panel).treeView?.anchor).toEqual({ key: 'archive/42.txt', offset: 7 })

  // An explicit locate on the panel shows the tree and hands the target row to ExplorerTree until consumed.
  panel.locateFile({ spaceId: space.id, directoryId: 'dir', revision: 1, path: 'archive/50.txt' }, 'file')
  await nextTick()
  expect(JSON.parse(stub().dataset.reveal!)).toEqual({ path: 'archive/50.txt', kind: 'file' })
  root.querySelector<HTMLButtonElement>('[data-reveal-done]')!.click()
  await nextTick()
  expect(stub().dataset.reveal).toBe('null')
})

it('keeps Office preview slot, separate-tab open and directory search switching intact with a restored tree', async () => {
  const { root, openFileInTab, panel } = mountSurface({
    path: 'report.docx',
    tree: { visible: false, token: 'office-1' },
    treeView: { treeWidth: 260, treeVisible: false, searching: false, expandedKeys: [], anchor: { key: 'report.docx', offset: 0 } },
  })
  await nextTick()
  expect(root.querySelector('[data-testid="file-slot"]')?.textContent).toBe('report.docx')
  expect(root.querySelector('.desktop-context-split__tree')).toBeNull()
  expect(root.querySelector('[data-testid="explorer-stub"]')).toBeNull()

  // Toolbar button shows the tree without disturbing the document in the main pane.
  root.querySelector<HTMLButtonElement>('button[aria-label="展开目录树"]')!.click()
  await nextTick()
  expect(root.querySelector('[data-testid="file-slot"]')).not.toBeNull()
  expect(root.querySelector('[data-testid="explorer-stub"]')).not.toBeNull()

  // Open-in-tab and search mode keep their local behavior while view preferences persist per tab.
  root.querySelector<HTMLButtonElement>('[data-open-tab]')!.click()
  expect(openFileInTab).toHaveBeenCalledWith('files:surface', 'archive/note.md')

  root.querySelector<HTMLButtonElement>('button[aria-label="搜索目录"]')!.click()
  await nextTick()
  expect(root.querySelector('input[aria-label="搜索文件内容"]')).not.toBeNull()
  expect(root.querySelector('[data-testid="explorer-stub"]')).toBeNull()

  root.querySelector<HTMLButtonElement>('button[aria-label="展开目录树"]')!.click()
  await nextTick()
  expect(root.querySelector('[data-testid="explorer-stub"]')).not.toBeNull()
  expect(JSON.parse(root.querySelector<HTMLElement>('[data-testid="explorer-stub"]')!.dataset.anchor!)).toEqual({ key: 'report.docx', offset: 0 })
  expect(tabOf(panel).treeView?.searching).toBe(false)
})

function tabOf(panel: ReturnType<typeof createTaskPanel>) {
  const tab = panel.allTabs.value.find(item => item.id === 'files:surface')
  if (tab?.kind !== 'files')
    throw new Error('Expected files tab')
  return tab
}
