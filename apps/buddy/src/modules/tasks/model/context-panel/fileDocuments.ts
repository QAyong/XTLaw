import type { TaskFilesContextTab } from './taskContextPanel'

export function validDocumentPath(path: string): boolean {
  return path.length > 0 && path.length <= 4096 && !/^[a-z]:|[\\\0]/i.test(path)
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

export function openDocument(tab: TaskFilesContextTab, path: string, linkPosition?: TaskFilesContextTab['linkPosition']): TaskFilesContextTab {
  if (path && !validDocumentPath(path))
    return tab
  return {
    ...tab,
    target: { ...tab.target, path },
    linkPosition,
    treeTarget: undefined,
  }
}

// Remap the current file and tree locations; clearing the current file reveals the tree.
export function mapDocuments(tab: TaskFilesContextTab, map: (path: string) => string): TaskFilesContextTab {
  const path = tab.target.path ? map(tab.target.path) : ''
  const tree = tab.treeTarget
  const location = tree?.path ? map(tree.path) : tree?.path
  const expand = tab.expand
  const folder = expand && map(expand.path)
  if (path === tab.target.path && location === tree?.path && folder === expand?.path)
    return tab
  return {
    ...tab,
    tree: !path && tab.target.path ? { visible: true, token: crypto.randomUUID() } : tab.tree,
    target: path === tab.target.path ? tab.target : { ...tab.target, path },
    treeTarget: tree && location ? { ...tree, path: location } : undefined,
    expand: expand && folder ? { ...expand, path: folder } : undefined,
    linkPosition: path === tab.target.path ? tab.linkPosition : undefined,
  }
}
