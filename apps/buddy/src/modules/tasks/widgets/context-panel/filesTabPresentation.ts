import type { ContextPanelTab, TaskFilesContextTab } from '@/modules/tasks/model/context-panel/taskContextPanel'

export function filesTabPresentation(tab: TaskFilesContextTab, folderTitle: string): ContextPanelTab {
  const { id, pinned, target: { path } } = tab
  if (!path)
    return { id, pinned, title: folderTitle, icon: 'folder' }
  const fileName = path.split(/[\\/]/).at(-1) ?? path
  return { id, pinned, title: fileName, fileName, tooltip: path, icon: 'file' }
}
