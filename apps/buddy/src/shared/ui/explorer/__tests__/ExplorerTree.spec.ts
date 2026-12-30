// @vitest-environment jsdom
import type { ExplorerNode } from '../treeCollection'
import { describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import ExplorerTree from '../ExplorerTree.vue'

// The virtual list probes touch support and watches its size; jsdom provides neither.
window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
Element.prototype.scrollTo ??= () => {}

vi.mock('naive-ui', async (original) => {
  const actual = await original<typeof import('naive-ui')>()
  const { defineComponent, h } = await import('vue')
  return {
    ...actual,
    NVirtualList: defineComponent({
      props: ['items'],
      setup(props, { slots, expose }) {
        expose({ scrollTo: vi.fn() })
        return () => h('div', props.items.map((item: unknown) => slots.default?.({ item })))
      },
    }),
  }
})

const unloaded = (key: string): ExplorerNode => ({ key, label: key.split('/').at(-1)!, kind: 'directory' })

function mount(initialNodes: ExplorerNode[] = [unloaded('src')], initialSelectedKey: string | null = null) {
  const nodes = shallowRef<ExplorerNode[]>(initialNodes)
  const selectedKey = shallowRef<string | null>(initialSelectedKey)
  const expandedKeys = shallowRef<string[]>([])
  const expand = shallowRef<{ path: string, token: string } | undefined>()
  const onSelect = vi.fn()
  const onKeep = vi.fn()
  const onContextmenu = vi.fn()
  const loaded: string[] = []
  // Folders load like the file manager does: children arrive after the folder is clicked.
  const load = async (node: ExplorerNode) => {
    loaded.push(node.key)
    const children = node.key === 'src' ? [unloaded('src/utils')] : node.key === 'src/utils' ? [{ key: 'src/utils/math.ts', label: 'math.ts', kind: 'file' as const }] : []
    const fill = (items: readonly ExplorerNode[]): ExplorerNode[] => items.map(item => item.key === node.key ? { ...item, children } : { ...item, children: item.children && fill(item.children) })
    nodes.value = fill(nodes.value)
  }
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(ExplorerTree, {
      'language': 'zh-CN',
      'nodes': nodes.value,
      'selectedKey': selectedKey.value,
      'expandedKeys': expandedKeys.value,
      'onUpdate:expandedKeys': (value: string[]) => { expandedKeys.value = value },
      'load': load,
      'expand': expand.value,
      'onSelect': onSelect,
      'onKeep': onKeep,
      'onContextmenu': onContextmenu,
    }),
  })
  app.mount(root)
  const focused = () => root.querySelector('[role="tree"]')?.getAttribute('aria-activedescendant') ?? ''
  const treeHasFocus = () => root.querySelector('[role="tree"]') === document.activeElement
  return { app, expandedKeys, focused, loaded, onContextmenu, onKeep, onSelect, reveal: expand, root, selectedKey, treeHasFocus }
}

describe('explorer tree reveal', () => {
  it('opens each folder on the way down as a click would, then focuses the last one', async () => {
    const tree = mount()
    tree.reveal.value = { path: 'src/utils', token: 'one' }
    await vi.waitFor(() => expect(tree.expandedKeys.value).toEqual(['src', 'src/utils']))
    expect(tree.loaded).toEqual(['src', 'src/utils'])
    await vi.waitFor(() => expect(decodeURIComponent(tree.focused())).toMatch(/src\/utils$/))
    expect(tree.treeHasFocus()).toBe(true)
    tree.app.unmount()
  })

  it('opens the folder again for a new request after the user closed it, but not for the same one', async () => {
    const tree = mount()
    tree.reveal.value = { path: 'src', token: 'one' }
    await vi.waitFor(() => expect(tree.expandedKeys.value).toEqual(['src']))
    tree.expandedKeys.value = []
    await nextTick()
    await nextTick()
    expect(tree.expandedKeys.value).toEqual([])
    tree.reveal.value = { path: 'src', token: 'two' }
    await vi.waitFor(() => expect(tree.expandedKeys.value).toEqual(['src']))
    tree.app.unmount()
  })
})

describe('explorer tree row clicks and context menu', () => {
  it('emits select on single click and never emits keep on double click', async () => {
    const file: ExplorerNode = { key: 'src/main.ts', label: 'main.ts', kind: 'file' }
    const tree = mount([file])
    try {
      const row = tree.root.querySelector<HTMLElement>('[data-path="src/main.ts"]')
      expect(row).not.toBeNull()
      row!.click()
      await nextTick()
      expect(tree.onSelect).toHaveBeenCalledTimes(1)
      expect(tree.onSelect).toHaveBeenLastCalledWith('src/main.ts')

      row!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      await nextTick()
      expect(tree.onKeep).not.toHaveBeenCalled()
      expect(tree.onSelect).toHaveBeenCalledTimes(1)
    }
    finally {
      tree.app.unmount()
      tree.root.remove()
    }
  })

  it('keeps the selected row unchanged when another row is right-clicked', async () => {
    const first: ExplorerNode = { key: 'a.md', label: 'a.md', kind: 'file' }
    const second: ExplorerNode = { key: 'b.md', label: 'b.md', kind: 'file' }
    const tree = mount([first, second], 'a.md')
    try {
      const rowA = tree.root.querySelector<HTMLElement>('[data-path="a.md"]')!
      const rowB = tree.root.querySelector<HTMLElement>('[data-path="b.md"]')!
      expect(rowA.getAttribute('aria-selected')).toBe('true')
      expect(rowB.getAttribute('aria-selected')).toBe('false')

      rowB.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      await nextTick()

      expect(tree.onContextmenu).toHaveBeenCalledTimes(1)
      expect(tree.onContextmenu.mock.calls[0]?.[0]).toEqual(second)
      expect(tree.onSelect).not.toHaveBeenCalled()
      expect(tree.selectedKey.value).toBe('a.md')
      expect(rowA.getAttribute('aria-selected')).toBe('true')
      expect(rowB.getAttribute('aria-selected')).toBe('false')
    }
    finally {
      tree.app.unmount()
      tree.root.remove()
    }
  })
})
