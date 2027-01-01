import type { LocalChatApi } from '@buddy-electron/shared/localChatApi'
import type { Ref } from 'vue'
import type { FileTreeView } from '@/modules/tasks/model/context-panel/fileTreeView'
import type { TaskFilesContextTab } from '@/modules/tasks/model/context-panel/taskContextPanel'
import type { ExplorerNode } from '@/shared/ui/explorer/treeCollection'
import { fileChangeAffects, sameFileRoot } from '@buddy-shared/spaces/spaceFileApi'
import { computed, onScopeDispose, shallowReactive, watch, watchEffect } from 'vue'
import { createFileTreeView } from '@/modules/tasks/model/context-panel/fileTreeView'
import { replaceChildren } from '@/shared/ui/explorer/treeCollection'
import { createDirectorySearch } from './useDirectorySearch'
import { useFileTreeViewPersistence } from './useFileTreeViewPersistence'

export type WorkspaceFilesApi = Pick<LocalChatApi['spaces'], 'searchDirectory' | 'listDirectory' | 'readFile' | 'revealFile' | 'fileHistory' | 'acknowledgeFileOperation' | 'cancelFileOperation' | 'onFilesChanged'>

interface FileView extends FileTreeView {
  generation: number
  tab: TaskFilesContextTab
  nodes: ExplorerNode[]
  search: ReturnType<typeof createDirectorySearch>
  wrap: boolean
  treeFailed: boolean
  anchorReady: boolean
  pendingReveal: { path: string, kind: 'file' | 'directory' } | undefined
  location: TaskFilesContextTab['treeTarget']
  walkedPath: string
  walkId: number
  treeToken: string | undefined
  loadingKeys: Set<string>
  requests: Map<string, Promise<void>>
}

export function useWorkspaceFilePreview(
  tab: Readonly<Ref<TaskFilesContextTab | null>>,
  api: Omit<WorkspaceFilesApi, 'searchDirectory'>,
  hasTab: (id: string) => boolean,
  save?: (tab: TaskFilesContextTab, view: FileTreeView, defer?: boolean) => void,
) {
  const views = shallowReactive(new Map<string, FileView>())
  const initialLoads = new WeakMap<FileView, number>()
  let disposed = false
  watchEffect(() => {
    for (const id of views.keys()) {
      if (!hasTab(id))
        views.delete(id)
    }
  })
  onScopeDispose(() => {
    disposed = true
    views.clear()
  })
  const current = computed(() => tab.value ? views.get(tab.value.id) ?? null : null)

  function retained(id: string, view: FileView): boolean {
    return !disposed && hasTab(id) && views.get(id) === view
  }

  function markAnchorReady(view: FileView) {
    if (!view.anchorReady && (initialLoads.get(view) ?? 0) === 0 && view.loadingKeys.size === 0 && views.get(view.tab.id) === view)
      view.anchorReady = true
  }

  function trackInitial(view: FileView, task: Promise<unknown>) {
    initialLoads.set(view, (initialLoads.get(view) ?? 0) + 1)
    void task.finally(() => {
      initialLoads.set(view, Math.max(0, (initialLoads.get(view) ?? 1) - 1))
      markAnchorReady(view)
    })
  }

  function createView(value: TaskFilesContextTab): FileView {
    const saved = createFileTreeView(value)
    const view: FileView = shallowReactive<FileView>({
      ...saved,
      expandedKeys: [...saved.expandedKeys],
      anchor: saved.anchor ? { ...saved.anchor } : null,
      generation: 0,
      tab: value,
      nodes: [],
      search: createDirectorySearch(),
      wrap: false,
      treeFailed: false,
      anchorReady: false,
      pendingReveal: value.treeTarget ? { ...value.treeTarget } : undefined,
      location: value.treeTarget,
      walkedPath: value.target.path,
      walkId: 0,
      treeToken: value.tree?.token,
      loadingKeys: shallowReactive(new Set<string>()),
      requests: new Map(),
    })
    return view
  }

  watch(tab, (value) => {
    if (!value)
      return
    let view = views.get(value.id)
    if (!view || !sameFileRoot(view.tab.target, value.target)) {
      view = createView(value)
      views.set(value.id, view)
      trackInitial(view, refresh(value))
      if (value.treeTarget)
        trackInitial(view, walkTree(value, view, value.treeTarget.path, value.treeTarget.kind, { reload: true, checkTarget: true }))
      else if (!value.treeView && value.target.path)
        trackInitial(view, walkTree(value, view, value.target.path, 'file', { reload: false, checkTarget: false }))
      return
    }
    view.tab = value
    // A card opens the tab with the tree shown or folded; the user can still toggle it afterwards.
    if (value.tree && value.tree.token !== view.treeToken) {
      view.treeToken = value.tree.token
      view.treeVisible = value.tree.visible
    }
    // "Locate" (treeTarget) always shows the tree and opens every folder down to the target, reloading each one.
    if (value.treeTarget !== view.location) {
      view.location = value.treeTarget
      if (value.treeTarget) {
        view.searching = false
        view.treeVisible = true
        view.treeFailed = false
        view.anchor = null
        view.pendingReveal = { ...value.treeTarget }
        trackInitial(view, walkTree(value, view, value.treeTarget.path, value.treeTarget.kind, { reload: true, checkTarget: true }))
      }
      else {
        view.walkId++
        view.pendingReveal = undefined
      }
    }
    else if (!value.treeTarget && value.target.path !== view.walkedPath) {
      view.walkedPath = value.target.path
      if (value.target.path)
        void walkTree(value, view, value.target.path, 'file', { reload: false, checkTarget: false })
    }
  }, { immediate: true, flush: 'sync' })

  useFileTreeViewPersistence(tab, current, save)

  function findNode(nodes: readonly ExplorerNode[], path: string): ExplorerNode | undefined {
    let key = ''
    let node: ExplorerNode | undefined
    for (const segment of path.split('/')) {
      key = key ? `${key}/${segment}` : segment
      node = nodes.find(node => node.key === key)
      nodes = node?.children ?? []
    }
    return node
  }

  async function walkTree(
    value: TaskFilesContextTab,
    view: FileView,
    targetPath: string,
    kind: 'file' | 'directory',
    options: { reload: boolean, checkTarget: boolean, rootLoaded?: boolean },
  ): Promise<void> {
    const walkId = ++view.walkId
    const active = () => retained(value.id, view) && view.walkId === walkId && sameFileRoot(view.tab.target, value.target)
    if (!options.rootLoaded) {
      if (options.reload)
        await readNodes(value, '', view)
      else
        await view.requests.get('')
    }
    const segments = targetPath.split('/').filter(Boolean)
    let path = ''
    for (const segment of kind === 'directory' ? segments : segments.slice(0, -1)) {
      if (!active())
        return
      path = path ? `${path}/${segment}` : segment
      const node = findNode(view.nodes, path)
      if (!node || node.kind !== 'directory' || node.disabled) {
        if (options.checkTarget)
          view.treeFailed = true
        return
      }
      if (!view.expandedKeys.includes(path))
        view.expandedKeys = [...view.expandedKeys, path]
      if (options.reload || !node.children || view.loadingKeys.has(path))
        await readNodes(value, path, view)
    }
    if (options.checkTarget && targetPath && active()) {
      const node = findNode(view.nodes, targetPath)
      if (!node || node.disabled || node.kind !== kind)
        view.treeFailed = true
    }
  }

  function readNodes(value: TaskFilesContextTab, path: string, view: FileView): Promise<void> {
    const pending = view.requests.get(path)
    if (pending)
      return pending
    const generation = view.generation
    const active = () => retained(value.id, view) && generation === view.generation
    view.loadingKeys.add(path)
    const request = (async () => {
      const previous = path ? findNode(view.nodes, path)?.children ?? [] : view.nodes
      const previousByKey = new Map(previous.map(node => [node.key, node]))
      const nodes: ExplorerNode[] = []
      const cursors = new Set<string>()
      let cursor: string | undefined
      do {
        const page = await api.listDirectory({ ...value.target, path, cursor })
        if (!active())
          return
        nodes.push(...page.entries.map((entry) => {
          const old = previousByKey.get(entry.path)
          return {
            key: entry.path,
            label: entry.name,
            kind: entry.kind,
            disabled: entry.unavailable,
            children: entry.kind === 'directory' && !entry.unavailable && view.expandedKeys.includes(entry.path) ? old?.children : undefined,
          }
        }))
        const currentNodes = new Map((path ? findNode(view.nodes, path)?.children ?? [] : view.nodes).map(node => [node.key, node]))
        const visibleNodes = nodes.map(node => node.kind === 'directory' && !node.disabled && view.expandedKeys.includes(node.key)
          ? { ...node, children: currentNodes.get(node.key)?.children ?? node.children }
          : node)
        view.nodes = path ? replaceChildren(view.nodes, path, visibleNodes) : visibleNodes
        cursor = page.nextCursor ?? undefined
        if (cursor && cursors.has(cursor))
          throw new Error('FILE_LIST_CHANGED')
        if (cursor)
          cursors.add(cursor)
      } while (cursor)
    })().catch(() => {
      if (active())
        view.treeFailed = true
    }).finally(() => {
      if (active()) {
        view.loadingKeys.delete(path)
        view.requests.delete(path)
      }
      markAnchorReady(view)
    })
    view.requests.set(path, request)
    return request
  }

  async function load(node: ExplorerNode): Promise<void> {
    const value = tab.value
    const view = current.value
    if (value && view) {
      const generation = view.generation
      await readNodes(value, node.key, view)
      await loadExpanded(value, view, generation, node.key)
    }
  }

  async function refresh(targetTab?: TaskFilesContextTab | null): Promise<void> {
    const value = targetTab ?? tab.value
    if (!value)
      return
    const view = views.get(value.id)
    if (!view)
      return
    // A retry of a failed explicit locate also walks down to the still-pending target row.
    const retryReveal = !targetTab && view.pendingReveal && view.treeFailed ? { ...view.pendingReveal } : undefined
    const generation = ++view.generation
    view.requests.clear()
    view.loadingKeys.clear()
    view.treeFailed = false
    await readNodes(value, '', view)
    await loadExpanded(value, view, generation)
    if (retryReveal && view.pendingReveal && generation === view.generation && retained(value.id, view))
      await walkTree(value, view, retryReveal.path, retryReveal.kind, { reload: false, checkTarget: true, rootLoaded: true })
  }

  async function loadExpanded(value: TaskFilesContextTab, view: FileView, generation: number, parent = ''): Promise<void> {
    const sortedKeys = view.expandedKeys.filter(key => !parent || key.startsWith(`${parent}/`)).sort((a, b) => a.split('/').length - b.split('/').length)
    for (const key of sortedKeys) {
      if (!retained(value.id, view) || generation !== view.generation)
        return
      const segments = key.split('/')
      const visible = segments.slice(0, -1).every((_, index) => view.expandedKeys.includes(segments.slice(0, index + 1).join('/')))
      if (!view.expandedKeys.includes(key) || !visible)
        continue
      const node = findNode(view.nodes, key)
      if (node?.kind === 'directory' && !node.disabled) {
        await readNodes(value, key, view)
      }
      else if (!view.treeFailed) {
        view.expandedKeys = view.expandedKeys.filter(path => path !== key && !path.startsWith(`${key}/`))
      }
    }
  }

  const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
  onScopeDispose(api.onFilesChanged((event) => {
    for (const [id, view] of views) {
      if (!fileChangeAffects(event, view.tab.target))
        continue
      clearTimeout(refreshTimers.get(id))
      refreshTimers.set(id, setTimeout(() => {
        refreshTimers.delete(id)
        if (retained(id, view))
          void refresh(view.tab)
      }, 200))
    }
  }))
  onScopeDispose(() => {
    for (const timer of refreshTimers.values()) clearTimeout(timer)
  })

  let lastFocusSync = 0
  function handleFocus() {
    if (disposed || !tab.value)
      return
    const now = Date.now()
    if (now - lastFocusSync < 2000)
      return
    lastFocusSync = now
    void refresh()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleFocus)
    onScopeDispose(() => {
      window.removeEventListener('focus', handleFocus)
    })
  }

  return { current, load, refresh }
}
