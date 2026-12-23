// @vitest-environment jsdom
import type { FileSearch } from '@buddy-shared/spaces/spaceFileApi'
import type { TaskFilesContextTab } from '../../../model/context-panel/taskContextPanel'
import type { WorkspaceFilesApi } from '../useWorkspaceFilePreview'
import { expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopFilesContextSurface from '../DesktopFilesContextSurface.vue'
import { useWorkspaceFilePreview } from '../useWorkspaceFilePreview'

vi.mock('@/modules/files/ui', () => ({ WorkspaceExplorer: { render: () => null } }))
vi.mock('naive-ui', async (original) => {
  const actual = await original<typeof import('naive-ui')>()
  const { defineComponent, h } = await import('vue')
  return { ...actual, NVirtualList: defineComponent({
    props: ['items'],
    setup(props, { slots, expose }) {
      expose({ scrollTo: vi.fn() })
      return () => h('div', props.items.map((item: unknown) => slots.default?.({ item })))
    },
  }) }
})

it('opens directory search from a folded tree, navigates a text match and switches to file names', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const tab = shallowRef<TaskFilesContextTab>({ id: 'files:1', kind: 'files', scope: 'independent', rootName: 'docs', tree: { visible: false, token: 't' }, target: { root: '/docs', conversationId: 'original', path: 'a.md' } })
  const searchDirectory = vi.fn(async (input: FileSearch) => ({ limited: false, hits: [input.names
    ? { path: '合同.docx' }
    : { path: '材料/b.md', line: 9, column: 4, length: 2, offset: 3, text: '甲乙方合同' }] }))
  const files = { searchDirectory, listDirectory: async () => ({ entries: [], nextCursor: null }), onFilesChanged: () => () => {} } as unknown as WorkspaceFilesApi
  const onBrowse = vi.fn()
  const onKeep = vi.fn()
  const app = createApp({
    setup() {
      const filePreview = useWorkspaceFilePreview(tab, files, () => true)
      return () => h(DesktopFilesContextSurface, { tab: tab.value, filePreview, files, language: 'zh-CN', onBrowse, onKeep })
    },
  })
  try {
    app.mount(root)
    const bar = () => root.querySelector('[data-file-secondary-tabs]')
    expect(bar()).toBeNull()
    tab.value = { ...tab.value, documents: ['a.md', 'b.md'], previewPath: 'b.md' }
    await nextTick()
    expect(bar()?.querySelectorAll('[data-file-tab]')).toHaveLength(2)
    tab.value = { ...tab.value, documents: ['a.md'], previewPath: 'a.md' }
    await nextTick()
    expect(bar()).toBeNull()
    root.querySelector<HTMLButtonElement>('button[aria-label="保持打开"]')!.click()
    expect(onKeep).toHaveBeenCalledWith('files:1', 'a.md')
    root.querySelector<HTMLButtonElement>('button[aria-label="搜索目录"]')!.click()
    await nextTick()
    const input = root.querySelector<HTMLInputElement>('input[aria-label="搜索文件内容"]')!
    expect(document.activeElement).toBe(input)
    input.value = '合同'
    input.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(root.querySelector('mark')?.textContent).toBe('合同'))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(onBrowse).toHaveBeenCalledWith('files:1', '材料/b.md', { lineNumber: 9, column: 4, length: 2 })
    root.querySelector<HTMLButtonElement>('button[aria-label="搜索文件名"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-result-path="合同.docx"]')).not.toBeNull())
    root.querySelector<HTMLButtonElement>('[data-result-path="合同.docx"]')!.click()
    root.querySelector<HTMLButtonElement>('[data-result-path="合同.docx"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(onKeep).toHaveBeenCalledWith('files:1', '合同.docx')
    expect(onBrowse).toHaveBeenLastCalledWith('files:1', '合同.docx', undefined)
    expect(searchDirectory).toHaveBeenLastCalledWith(expect.objectContaining({ root: '/docs', conversationId: 'original', path: '', names: true }))
  }
  finally {
    app.unmount()
    root.remove()
  }
})
