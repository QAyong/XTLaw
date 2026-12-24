// @vitest-environment jsdom
import type { ExplorerNode } from '@/shared/ui/explorer/treeCollection'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'
import { translateBuddy } from '@/i18n/buddyI18n'
import WorkspaceExplorer from '../WorkspaceExplorer.vue'

const { command, state } = vi.hoisted(() => ({
  command: vi.fn(),
  state: { busy: undefined as unknown as { value: unknown }, menuTarget: null as unknown },
}))
const node: ExplorerNode = { key: 'note.md', label: 'note.md', kind: 'file' }

vi.mock('../useExplorerCommands', async () => {
  const { shallowRef } = await import('vue')
  state.busy = shallowRef(null)
  return {
    useExplorerCommands: () => ({
      labels: shallowRef({
        busy: 'busy',
        close: 'close',
        failure: 'failed',
        newFile: 'newFile',
        newFolder: 'newFolder',
        rename: 'rename',
        copy: 'copy',
        cut: 'cut',
        paste: 'paste',
        trash: 'trash',
        reveal: 'reveal',
        refresh: 'refresh',
      }),
      busy: state.busy,
      nameError: shallowRef(null),
      nameRequest: shallowRef(null),
      clipboard: shallowRef(null),
      canPaste: () => true,
      command,
    }),
  }
})
vi.mock('@/platform/desktop/desktopCapabilities', () => ({
  loadDesktopAppInfo: async () => ({ platform: 'win32' }),
}))
vi.mock('@/shared/ui/explorer/ExplorerTree.vue', () => ({
  default: defineComponent({
    props: { selectedKey: { type: String, default: null } },
    emits: ['contextmenu', 'select'],
    setup(props, { emit }) {
      return () => h('div', {
        'data-testid': 'tree',
        'data-selected-key': props.selectedKey ?? '',
        'onContextmenu': (event: MouseEvent) => emit('contextmenu', state.menuTarget as ExplorerNode | null, event),
      })
    },
  }),
}))
vi.mock('naive-ui', () => ({
  NDropdown: defineComponent({
    props: { show: Boolean, x: Number, y: Number, options: Array },
    emits: ['clickoutside', 'select'],
    setup(props, { emit }) {
      return () => h('div', {
        'data-testid': 'dropdown',
        'data-show': String(props.show),
        'data-x': props.x,
        'data-y': props.y,
      }, [
        ...(props.options as { key: string, label?: string, show?: boolean }[])
          .filter(item => item.show !== false)
          .map(item => h('button', {
            'class': 'menu-option',
            'data-action': item.key,
            'onClick': () => emit('select', item.key),
          }, item.label)),
        h('button', { class: 'outside', onClick: () => emit('clickoutside') }),
        h('button', { class: 'select', onClick: () => emit('select', 'copy') }),
      ])
    },
  }),
  NSpin: defineComponent({ render: () => null }),
  NIcon: defineComponent({ render: () => null }),
}))
vi.mock('../ExplorerNameDialog.vue', () => ({ default: defineComponent({ render: () => null }) }))
vi.mock('../ExplorerRecovery.vue', () => ({ default: defineComponent({ render: () => null }) }))

beforeEach(() => {
  command.mockClear()
  state.menuTarget = node
  state.busy.value = null
})

function mountExplorer(
  fileHistory = vi.fn().mockResolvedValue([]),
  options: {
    nodes?: ExplorerNode[]
    targetPath?: string
    language?: 'zh-CN' | 'en-US'
    onSelect?: (key: string) => void
    onOpenInTab?: (path: string) => void
  } = {},
) {
  const root = document.createElement('div')
  const app = createApp({
    render: () => h(WorkspaceExplorer, {
      nodes: options.nodes ?? [node],
      loadingKeys: new Set<string>(),
      expandedKeys: [],
      target: { spaceId: 'space', directoryId: 'directory', revision: 1, path: options.targetPath ?? '' },
      language: options.language ?? 'zh-CN',
      onSelect: options.onSelect,
      onOpenInTab: options.onOpenInTab,
      api: {
        revealFile: vi.fn(),
        fileHistory,
        acknowledgeFileOperation: vi.fn(),
        cancelFileOperation: vi.fn(),
        onFilesChanged: () => () => {},
      },
      load: async () => {},
      refresh: async () => {},
    }),
  })
  app.mount(root)
  return { root, app }
}

describe('workspace explorer notices', () => {
  it('shows the busy status in the toolbar only for slow operations', async () => {
    vi.useFakeTimers()
    const { root, app } = mountExplorer()
    try {
      state.busy.value = { operation: 'trash' }
      await nextTick()
      vi.advanceTimersByTime(150)
      await nextTick()
      expect(root.querySelector('[role="status"]')).toBeNull()
      vi.advanceTimersByTime(100)
      await nextTick()
      expect(root.querySelector('[role="status"]')?.textContent).toBe('busy')
      state.busy.value = null
      await nextTick()
      expect(root.querySelector('[role="status"]')).toBeNull()
    }
    finally {
      app.unmount()
      vi.useRealTimers()
    }
  })

  it('dismisses explorer errors on a timer', async () => {
    vi.useFakeTimers()
    const { root, app } = mountExplorer(vi.fn().mockRejectedValue(new Error('history unavailable')))
    try {
      await vi.advanceTimersByTimeAsync(0)
      expect(root.querySelector('[role="alert"]')?.textContent).toContain('failed')
      await vi.advanceTimersByTimeAsync(6000)
      // The notice stays mounted until its leave transition ends.
      await vi.advanceTimersByTimeAsync(100)
      expect(root.querySelector('[role="alert"]')).toBeNull()
    }
    finally {
      app.unmount()
      vi.useRealTimers()
    }
  })
})

describe('workspace explorer context menu position', () => {
  it.each(['outside', 'select'])('preserves the leave-transition anchor after %s and repositions on reopen', async (action) => {
    command.mockClear()
    const root = document.createElement('div')
    const app = createApp({
      render: () => h(WorkspaceExplorer, {
        nodes: [node],
        loadingKeys: new Set<string>(),
        expandedKeys: [],
        target: { spaceId: 'space', directoryId: 'directory', revision: 1, path: '' },
        language: 'zh-CN',
        api: {
          revealFile: vi.fn(),
          fileHistory: vi.fn().mockResolvedValue([]),
          acknowledgeFileOperation: vi.fn(),
          cancelFileOperation: vi.fn(),
          onFilesChanged: () => () => {},
        },
        load: async () => {},
        refresh: async () => {},
      }),
    })
    app.mount(root)
    try {
      const tree = root.querySelector('[data-testid="tree"]')!
      const dropdown = root.querySelector('[data-testid="dropdown"]')!
      tree.dispatchEvent(new MouseEvent('contextmenu', { clientX: 320, clientY: 240 }))
      await nextTick()
      expect(dropdown.getAttribute('data-show')).toBe('true')
      expect(dropdown.getAttribute('data-x')).toBe('320')
      expect(dropdown.getAttribute('data-y')).toBe('240')

      root.querySelector<HTMLButtonElement>(`.${action}`)!.click()
      await nextTick()
      expect(dropdown.getAttribute('data-show')).toBe('false')
      expect(dropdown.getAttribute('data-x')).toBe('320')
      expect(dropdown.getAttribute('data-y')).toBe('240')
      if (action === 'select')
        expect(command).toHaveBeenCalledWith('copy', node)
      else
        expect(command).not.toHaveBeenCalled()

      tree.dispatchEvent(new MouseEvent('contextmenu', { clientX: 480, clientY: 360 }))
      await nextTick()
      expect(dropdown.getAttribute('data-show')).toBe('true')
      expect(dropdown.getAttribute('data-x')).toBe('480')
      expect(dropdown.getAttribute('data-y')).toBe('360')
    }
    finally {
      app.unmount()
    }
  })
})

describe('workspace explorer context menu open in tab', () => {
  const fileNode: ExplorerNode = { key: 'docs/note.md', label: 'note.md', kind: 'file' }
  const folderNode: ExplorerNode = { key: 'docs', label: 'docs', kind: 'directory' }

  async function openMenu(root: HTMLElement, target: ExplorerNode | null) {
    state.menuTarget = target
    root.querySelector('[data-testid="tree"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 320, clientY: 240 }))
    await nextTick()
  }

  it('shows desktop.files.openInTab for a file and emits openInTab without changing selection or running file commands', async () => {
    const onSelect = vi.fn()
    const onOpenInTab = vi.fn()
    const { root, app } = mountExplorer(undefined, {
      nodes: [folderNode, fileNode],
      targetPath: 'docs/open.md',
      onSelect,
      onOpenInTab,
    })
    try {
      await openMenu(root, fileNode)
      const dropdown = root.querySelector('[data-testid="dropdown"]')!
      expect(dropdown.getAttribute('data-show')).toBe('true')
      expect(dropdown.getAttribute('data-x')).toBe('320')
      expect(dropdown.getAttribute('data-y')).toBe('240')
      const preview = root.querySelector<HTMLButtonElement>('[data-action="preview"]')
      expect(preview?.textContent).toBe(translateBuddy('zh-CN', 'desktop.files.openInTab'))
      expect(root.querySelector('[data-action="newFile"]')).not.toBeNull()

      preview!.click()
      await nextTick()

      expect(onOpenInTab).toHaveBeenCalledTimes(1)
      expect(onOpenInTab).toHaveBeenCalledWith('docs/note.md')
      expect(onSelect).not.toHaveBeenCalled()
      expect(command).not.toHaveBeenCalled()
      expect(dropdown.getAttribute('data-show')).toBe('false')
      expect(dropdown.getAttribute('data-x')).toBe('320')
      expect(dropdown.getAttribute('data-y')).toBe('240')
      expect(root.querySelector('[data-testid="tree"]')?.getAttribute('data-selected-key')).toBe('docs/open.md')
    }
    finally {
      app.unmount()
      root.remove()
    }
  })

  it('uses the desktop.files.openInTab translation for the English menu label', async () => {
    const { root, app } = mountExplorer(undefined, { nodes: [fileNode], language: 'en-US' })
    try {
      await openMenu(root, fileNode)
      expect(root.querySelector('[data-action="preview"]')?.textContent).toBe(translateBuddy('en-US', 'desktop.files.openInTab'))
    }
    finally {
      app.unmount()
      root.remove()
    }
  })

  it.each([
    ['directory', folderNode],
    ['blank area', null],
  ] as const)('hides desktop.files.openInTab when right-clicking a %s', async (_label, target) => {
    const onOpenInTab = vi.fn()
    const { root, app } = mountExplorer(undefined, { nodes: [folderNode, fileNode], onOpenInTab })
    try {
      await openMenu(root, target)
      const dropdown = root.querySelector('[data-testid="dropdown"]')!
      expect(dropdown.getAttribute('data-show')).toBe('true')
      expect(root.querySelector('[data-action="preview"]')).toBeNull()
      expect(root.querySelector('[data-action="newFile"]')).not.toBeNull()
      expect(onOpenInTab).not.toHaveBeenCalled()
    }
    finally {
      app.unmount()
      root.remove()
    }
  })
})
