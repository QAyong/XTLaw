// @vitest-environment jsdom
import type { FileSearch } from '@buddy-shared/spaces/spaceFileApi'
import type { TaskFilesContextTab } from '../../../model/context-panel/taskContextPanel'
import type { WorkspaceFilesApi } from '../useWorkspaceFilePreview'
import { expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopFilesContextSurface from '../DesktopFilesContextSurface.vue'
import { useWorkspaceFilePreview } from '../useWorkspaceFilePreview'

vi.mock('@/modules/files/ui', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    WorkspaceExplorer: defineComponent({
      emits: ['select', 'openInTab'],
      setup: (_, { emit }) => () => h('div', [
        h('button', { 'data-explorer-open': 'readme.md', 'onClick': () => emit('select', 'readme.md') }),
        h('button', { 'data-explorer-tab': 'assets/logo.png', 'onClick': () => emit('openInTab', 'assets/logo.png') }),
      ]),
    }),
  }
})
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

it('opens directory search from a folded tree, replaces the current file and keeps tree open-in-tab', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const tab = shallowRef<TaskFilesContextTab>({ id: 'files:1', kind: 'files', scope: 'independent', rootName: 'docs', tree: { visible: false, token: 't' }, target: { root: '/docs', conversationId: 'original', path: 'a.md' } })
  const searchDirectory = vi.fn(async (input: FileSearch) => ({ limited: false, hits: [input.names
    ? { path: '合同.docx' }
    : { path: '材料/b.md', line: 9, column: 4, length: 2, offset: 3, text: '甲乙方合同' }] }))
  const files = { searchDirectory, listDirectory: async () => ({ entries: [], nextCursor: null }), onFilesChanged: () => () => {} } as unknown as WorkspaceFilesApi
  const selectFile = vi.fn()
  const openFileInTab = vi.fn()
  const app = createApp({
    setup() {
      const filePreview = useWorkspaceFilePreview(tab, files, () => true)
      return () => h(DesktopFilesContextSurface, {
        tab: tab.value,
        filePreview,
        files,
        language: 'zh-CN',
        onSelect: (id: string, path: string, position?: TaskFilesContextTab['linkPosition']) => {
          selectFile(id, path, position)
          tab.value = { ...tab.value, target: { ...tab.value.target, path }, linkPosition: position }
        },
        openFileInTab,
      })
    },
  })
  try {
    app.mount(root)
    expect(root.querySelector('[data-file-secondary-tabs]')).toBeNull()
    expect(root.querySelector('button[aria-label="保持打开"]')).toBeNull()

    tab.value = { ...tab.value, tree: { visible: true, token: 'tree-1' } }
    await nextTick()
    root.querySelector<HTMLButtonElement>('[data-explorer-open]')!.click()
    expect(selectFile).toHaveBeenCalledWith('files:1', 'readme.md', undefined)
    expect(tab.value.target.path).toBe('readme.md')
    root.querySelector<HTMLButtonElement>('[data-explorer-tab]')!.click()
    expect(openFileInTab).toHaveBeenCalledWith('files:1', 'assets/logo.png')
    expect(selectFile).toHaveBeenCalledTimes(1)
    expect(tab.value.target.path).toBe('readme.md')

    root.querySelector<HTMLButtonElement>('button[aria-label="搜索目录"]')!.click()
    await nextTick()
    const input = root.querySelector<HTMLInputElement>('input[aria-label="搜索文件内容"]')!
    expect(document.activeElement).toBe(input)
    input.value = '合同'
    input.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(root.querySelector('mark')?.textContent).toBe('合同'))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(selectFile).toHaveBeenLastCalledWith('files:1', '材料/b.md', { lineNumber: 9, column: 4, length: 2 })
    expect(tab.value.target.path).toBe('材料/b.md')
    root.querySelector<HTMLButtonElement>('button[aria-label="搜索文件名"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-result-path="合同.docx"]')).not.toBeNull())
    selectFile.mockClear()
    const resultButton = root.querySelector<HTMLButtonElement>('[data-result-path="合同.docx"]')!
    resultButton.click()
    resultButton.click()
    resultButton.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(selectFile).toHaveBeenCalledTimes(2)
    expect(selectFile).toHaveBeenLastCalledWith('files:1', '合同.docx', undefined)
    expect(tab.value.target.path).toBe('合同.docx')
    expect(root.querySelector('[data-file-secondary-tabs]')).toBeNull()
    expect(searchDirectory).toHaveBeenLastCalledWith(expect.objectContaining({ root: '/docs', conversationId: 'original', path: '', names: true }))
  }
  finally {
    app.unmount()
    root.remove()
  }
})
