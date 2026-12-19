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

  it('shows the root only until a file is selected and keeps the pinned tab identity', () => {
    const current = tab('')
    expect(filesTabPresentation(current, '文件')).toMatchObject({ title: 'workspace', tooltip: '文件 · workspace', icon: 'folder' })
    for (const name of ['a.md', 'b.md']) {
      const next = { ...current, target: { ...current.target, path: `docs/${name}` } }
      expect(filesTabPresentation(next, '文件')).toEqual({ id: current.id, pinned: true, title: name, fileName: name, tooltip: next.target.path, icon: 'file' })
    }
  })

  it('falls back to the translated files title without a root name', () => {
    expect(filesTabPresentation({ ...tab(''), rootName: '' }, '文件')).toEqual({
      id: 'files:example',
      pinned: true,
      title: '文件',
      icon: 'folder',
    })
  })
})
