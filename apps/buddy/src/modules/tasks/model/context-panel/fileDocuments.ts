import type { TaskFilesContextTab } from './taskContextPanel'

export function documentPaths(tab: TaskFilesContextTab): readonly string[] {
  return tab.documents ?? (tab.target.path ? [tab.target.path] : [])
}

export function validDocumentPath(path: string): boolean {
  return path.length > 0 && path.length <= 4096 && !/^[a-z]:|[\\\0]/i.test(path)
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

export function openDocument(tab: TaskFilesContextTab, path: string, linkPosition?: TaskFilesContextTab['linkPosition']): TaskFilesContextTab {
  const paths = documentPaths(tab)
  if (path && !validDocumentPath(path))
    return tab
  return {
    ...tab,
    target: { ...tab.target, path },
    documents: !path || paths.includes(path) ? paths : [...paths, path],
    linkPosition,
    treeTarget: undefined,
  }
}

// Browsing an existing document never demotes it. Only a new path consumes the preview slot.
export function previewDocument(tab: TaskFilesContextTab, path: string, position?: TaskFilesContextTab['linkPosition']): TaskFilesContextTab {
  const paths = documentPaths(tab)
  if (!validDocumentPath(path))
    return tab
  const next = openDocument(tab, path, position)
  if (paths.includes(path))
    return next
  return {
    ...next,
    documents: tab.previewPath ? paths.map(item => item === tab.previewPath ? path : item) : next.documents,
    previewPath: path,
  }
}

// Keep the active document when possible. On removal prefer its right neighbour, then the left.
export function mapDocuments(tab: TaskFilesContextTab, map: (path: string) => string): TaskFilesContextTab {
  const paths = documentPaths(tab)
  const mapped = paths.map(path => map(path))
  const tree = tab.treeTarget
  const location = tree?.path ? map(tree.path) : tree?.path
  const expand = tab.expand
  const folder = expand && map(expand.path)
  if (mapped.every((path, i) => path === paths[i]) && location === tree?.path && folder === expand?.path)
    return tab
  const index = paths.indexOf(tab.target.path)
  const path = index < 0 ? '' : mapped[index] || mapped.slice(index + 1).find(Boolean) || mapped.slice(0, index).filter(Boolean).at(-1) || ''
  return {
    ...tab,
    documents: [...new Set(mapped.filter(Boolean))],
    previewPath: tab.previewPath && mapped[paths.indexOf(tab.previewPath)] === tab.previewPath ? tab.previewPath : undefined,
    tree: !path && tab.target.path ? { visible: true, token: crypto.randomUUID() } : tab.tree,
    target: path === tab.target.path ? tab.target : { ...tab.target, path },
    treeTarget: tree && location ? { ...tree, path: location } : undefined,
    expand: expand && folder ? { ...expand, path: folder } : undefined,
    linkPosition: path === tab.target.path ? tab.linkPosition : undefined,
  }
}
