import type { TaskFilesContextTab } from '@/modules/tasks/model/context-panel/taskContextPanel'
import { describe, expect, it } from 'vitest'
import { filesTabPresentation } from '../filesTabPresentation'

function tab(path: string): TaskFilesContextTab {
  return {
    id: 'files:example',
    kind: 'files',
    scope: 'independent',
    rootName: 'workspace',
    pinned: true,
    target: { spaceId: 'space', directoryId: 'directory', revision: 1, path },
  }
}

describe('filesTabPresentation', () => {
  it.each(['docs/report.md', 'docs\\report.md', 'report.md'])('uses the basename and full path for %s', (path) => {
    expect(filesTabPresentation(tab(path), '文件')).toEqual({
      id: 'files:example',
      pinned: true,
      title: 'report.md',
      fileName: 'report.md',
      tooltip: path,
      icon: 'file',
    })
  })

  it('uses the translated files title and folder icon when no file is selected', () => {
    expect(filesTabPresentation(tab(''), '文件')).toEqual({
      id: 'files:example',
      pinned: true,
      title: '文件',
      icon: 'folder',
    })
  })
})
