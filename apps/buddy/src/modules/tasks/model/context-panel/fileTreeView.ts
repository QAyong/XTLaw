import type { TaskFilesContextTab } from './taskContextPanel'
import { z } from 'zod'
import { validDocumentPath } from './fileDocuments'

const MAX_EXPANDED = 32
const MAX_EXPANDED_UNITS = 8192
export const FILE_TREE_DEFAULT_WIDTH = 220

// Tree rows are always addressed by relative POSIX paths inside the tab's root (space directory or granted root).
const fileTreePath = z.string().min(1).max(4096).refine(path =>
  validDocumentPath(path) && !/^[a-z][a-z\d+.-]*:/i.test(path) && !path.startsWith('~/'))

function expandedPaths(value: unknown): string[] {
  if (!Array.isArray(value))
    return []
  const paths = new Set<string>()
  let remaining = MAX_EXPANDED_UNITS
  for (const key of value.slice(0, MAX_EXPANDED * 2)) {
    if (typeof key !== 'string' || key.length > remaining || paths.has(key) || !fileTreePath.safeParse(key).success)
      continue
    paths.add(key)
    remaining -= key.length
    if (paths.size === MAX_EXPANDED)
      break
  }
  return [...paths]
}

export const fileTreeViewSchema = z.object({
  treeWidth: z.number().transform(value => Math.max(120, Math.min(1200, Math.round(value)))).catch(FILE_TREE_DEFAULT_WIDTH),
  treeVisible: z.boolean().catch(true),
  expandedKeys: z.unknown().transform(expandedPaths).default(() => []),
  searching: z.boolean().catch(false),
  anchor: z.object({ key: fileTreePath, offset: z.number().min(0).lt(24) }).nullable().catch(null),
})

export type FileTreeView = z.infer<typeof fileTreeViewSchema>

export function createFileTreeView(tab: TaskFilesContextTab): FileTreeView {
  const view = fileTreeViewSchema.parse(tab.treeView ?? {})
  // A card's explicit visibility request applies until the user has a saved view of their own.
  if (!tab.treeView && tab.tree)
    view.treeVisible = tab.tree.visible
  // An unfulfilled explicit locate outranks a hidden tree, an open search pane and a stale scroll anchor.
  return tab.treeTarget ? { ...view, treeVisible: true, searching: false, anchor: null } : view
}

export function sameTreePaths(left: NonNullable<TaskFilesContextTab['treeView']>, right: NonNullable<TaskFilesContextTab['treeView']>) {
  return left.anchor?.key === right.anchor?.key && left.anchor?.offset === right.anchor?.offset
    && left.expandedKeys.length === right.expandedKeys.length && left.expandedKeys.every((path, index) => path === right.expandedKeys[index])
}

export function mapFileTreePaths(tab: TaskFilesContextTab, map: (path: string) => string): TaskFilesContextTab {
  const state = tab.treeView
  if (!state)
    return tab
  const mappedAnchorKey = state.anchor ? map(state.anchor.key) : ''
  const treeView = fileTreeViewSchema.parse({
    ...state,
    expandedKeys: state.expandedKeys.map(map).filter(key => fileTreePath.safeParse(key).success),
    anchor: state.anchor && fileTreePath.safeParse(mappedAnchorKey).success ? { key: mappedAnchorKey, offset: state.anchor.offset } : null,
  })
  return sameTreePaths(treeView, state) ? tab : { ...tab, treeView }
}
