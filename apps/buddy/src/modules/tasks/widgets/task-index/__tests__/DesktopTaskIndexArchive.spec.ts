// @vitest-environment jsdom
import type { DesktopTaskPinnedItem } from '@buddy-electron/shared/desktopApi'
import type { LocalConversationSummary } from '@buddy-shared/conversation/conversationApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { VNodeChild } from 'vue'
import type { TaskIndex, TaskMarks } from '../../../contracts'
import { NMessageProvider } from 'naive-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import { useTaskSidebarPreferences } from '@/modules/tasks/state/task-index/useTaskSidebarPreferences'
import DesktopTaskIndex from '../DesktopTaskIndex.vue'

vi.mock('../useTaskHistoryDrag', () => ({ useTaskHistoryDrag: vi.fn() }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal<typeof import('vue-router')>(),
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@dnd-kit/vue', () => ({
  useDragDropMonitor: vi.fn(),
  useDroppable: () => ({ isDropTarget: shallowRef(false) }),
}))
vi.mock('@/modules/tasks/taskContext', () => ({
  useTaskEnvironment: () => ({ openSearchHit: vi.fn(async () => true) }),
}))
vi.mock('@/modules/tasks/widgets/task-index/DesktopSpaceDialog.vue', () => ({
  default: { render: () => null },
}))
vi.mock('@/modules/tasks/widgets/task-index/DesktopTaskRow.vue', async () => {
  const { defineComponent, h: createElement } = await import('vue')
  return {
    default: defineComponent({
      props: { title: { type: String, default: '' } },
      setup(props) {
        return () => createElement('div', { class: 'stub-task-row' }, props.title)
      },
    }),
  }
})
vi.mock('@/modules/tasks/widgets/task-index/DesktopTaskSearchDialog.vue', async () => {
  const { defineComponent, h: createElement } = await import('vue')
  return {
    default: defineComponent({
      name: 'DesktopTaskSearchDialogStub',
      props: { spaces: { type: Array, default: () => [] }, show: { type: Boolean, default: false } },
      emits: ['openSpace', 'openTask', 'update:show'],
      setup(props, { emit }) {
        return () => createElement('div', {
          'class': 'stub-search-dialog',
          'data-show': String(props.show),
          'data-space-ids': (props.spaces as LocalSpace[]).map(space => space.id).join(','),
        }, (props.spaces as LocalSpace[]).map(space => createElement('button', {
          'type': 'button',
          'class': 'stub-open-space',
          'data-space-id': space.id,
          'onClick': () => emit('openSpace', space.id),
        }, 'open')))
      },
    }),
  }
})
vi.mock('@/modules/tasks/widgets/task-index/DesktopTaskMoveToSpaceDialog.vue', async () => {
  const { defineComponent, h: createElement } = await import('vue')
  return {
    default: defineComponent({
      props: { spaces: { type: Array, default: () => [] } },
      setup(props) {
        return () => createElement('div', { 'class': 'stub-move-dialog', 'data-space-ids': (props.spaces as LocalSpace[]).map(space => space.id).join(',') })
      },
    }),
  }
})
vi.mock('@/modules/tasks/widgets/task-index/DesktopTaskMarkManager.vue', () => ({ default: { render: () => null } }))
vi.mock('@/modules/tasks/widgets/task-index/DesktopTaskArchiveAction.vue', () => ({ default: { render: () => null } }))

vi.mock('naive-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('naive-ui')>()
  const { defineComponent, h: createElement } = await import('vue')
  const NDropdown = defineComponent({
    name: 'NDropdownTestStub',
    props: { options: { type: Array, default: () => [] }, trigger: { type: String, default: 'click' } },
    emits: ['select'],
    setup(props, { emit, slots }) {
      return () => createElement('div', { class: 'test-dropdown' }, [
        slots.default?.(),
        props.trigger === 'click'
          ? createElement('div', { class: 'test-dropdown-options' }, (props.options as Array<{ key?: string, label?: string | (() => VNodeChild), type?: string, show?: boolean }>).filter(option => option.show !== false).map(option => option.type === 'divider'
              ? createElement('hr')
              : createElement('button', {
                  'type': 'button',
                  'data-dropdown-key': option.key,
                  'onClick': () => emit('select', option.key),
                }, [typeof option.label === 'function' ? option.label() : option.label])))
          : null,
      ])
    },
  })
  const NTooltip = defineComponent({
    name: 'NTooltipTestStub',
    setup(_, { slots }) {
      return () => createElement('span', {}, slots.trigger?.() ?? slots.default?.())
    },
  })
  const NVirtualList = defineComponent({
    name: 'NVirtualListTestStub',
    props: { items: { type: Array, default: () => [] } },
    setup(props, { slots }) {
      return () => createElement('div', { class: 'test-virtual-list' }, props.items.map(item => slots.default?.({ item })))
    },
  })
  return { ...actual, NDropdown, NTooltip, NVirtualList }
})

const cleanups: (() => void)[] = []
beforeEach(() => {
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true }))
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 0))
})
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

function space(id: string, name: string, archivedAt: string | null = null): LocalSpace {
  return { id, name, archivedAt, icon: 'folder', iconColor: 'default', activeRunCount: 0, additionalDirectories: [], primaryDirectory: null, memoryScope: 'space_only', createdAt: '2026-09-08T00:00:00.000Z', revokedAt: null, updatedAt: '2026-09-08T00:00:00.000Z' }
}

async function mountIndex(options: {
  spaces: readonly LocalSpace[]
  pinnedItems?: readonly DesktopTaskPinnedItem[]
  archiveSpace?: (spaceId: string) => Promise<boolean>
  restoreSpace?: (spaceId: string) => Promise<boolean>
  language?: 'zh-CN' | 'en-US'
}) {
  const spaces = shallowRef(options.spaces)
  const archiveSpace = vi.fn(options.archiveSpace ?? (async (id: string) => {
    spaces.value = spaces.value.map(item => item.id === id ? { ...item, archivedAt: '2026-11-01T00:00:00Z' } : item)
    return true
  }))
  const restoreSpace = vi.fn(options.restoreSpace ?? (async (_spaceId: string) => true))
  const onNewTask = vi.fn()
  const pinnedItems = options.pinnedItems ?? []
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup() {
      const config = shallowRef({
        desktop: {
          taskSidebar: { collapsed: false, collapsedSections: [], collapsedSpaces: [], width: null },
        },
      })
      const sidebar = useTaskSidebarPreferences({
        config,
        updateSettings: async () => true,
      })
      const archive = {
        ready: shallowRef(true),
        onChanged: () => () => {},
        archive: async () => true,
        restore: async () => true,
        delete: async () => true,
        list: async () => ({ items: [], nextCursor: null }),
        get: async () => null,
        getPolicy: async () => ({ days: 0 }),
        setPolicy: async (days: number) => ({ days }),
      } as unknown as TaskIndex['archive']
      const marks = {
        items: shallowRef([]),
        states: shallowRef(new Map()),
        busy: shallowRef(false),
        loading: shallowRef(false),
        error: shallowRef(null),
      } as unknown as TaskMarks
      return () => h(NMessageProvider, null, {
        default: () => h(DesktopTaskIndex, {
          archive,
          activeConversationId: null,
          marks,
          search: (async () => ({ items: [] })) as unknown as TaskIndex['history']['search'],
          language: options.language ?? 'zh-CN',
          pinnedItems,
          sidebar,
          spaces: spaces.value,
          selectSpaceDirectory: async () => null,
          createSpace: async () => true,
          archiveSpace,
          restoreSpace,
          moveTaskToSpace: async () => true,
          updateSpace: async () => true,
          tasks: [] as readonly LocalConversationSummary[],
          activities: new Map(),
          onNewTask,
        }),
      })
    },
  })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  await nextTick()
  return { root, archiveSpace, restoreSpace, onNewTask }
}

function modalButtons(testId: string): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>(`[data-testid="${testId}"] button`)]
}

function clickModalButton(testId: string, label: string) {
  const target = modalButtons(testId).find(button => button.textContent?.trim() === label)
  expect(target, `modal button: ${testId} / ${label}`).toBeDefined()
  target!.click()
}

describe('space archiving in sidebar and dialogs', () => {
  it('hides archived spaces in sidebar and move targets while keeping them available to search', async () => {
    const f = await mountIndex({
      spaces: [space('s-active', 'AlphaActiveSpace'), space('s-archived', 'ZetaArchivedSpace', '2026-11-01T00:00:00Z')],
      pinnedItems: [{ kind: 'space', id: 's-archived' }],
    })
    const spacesSection = f.root.querySelector<HTMLElement>('.desktop-task-sidebar__spaces')!
    expect(spacesSection).not.toBeNull()
    expect(spacesSection.textContent).toContain('AlphaActiveSpace')
    expect(spacesSection.textContent).not.toContain('ZetaArchivedSpace')
    expect(f.root.querySelector('.desktop-task-sidebar__pinned')).toBeNull()

    const searchDialog = f.root.querySelector<HTMLElement>('.stub-search-dialog')!
    expect(searchDialog.dataset.spaceIds?.split(',').sort()).toEqual(['s-active', 's-archived'])
    const moveDialog = f.root.querySelector<HTMLElement>('.stub-move-dialog')!
    expect(moveDialog.dataset.spaceIds).toBe('s-active')
  })

  it('keeps an archived space pinned item hidden while showing other pinned items', async () => {
    const f = await mountIndex({
      spaces: [space('s-active', 'AlphaActiveSpace'), space('s-archived', 'ZetaArchivedSpace', '2026-11-01T00:00:00Z')],
      pinnedItems: [{ kind: 'space', id: 's-archived' }, { kind: 'space', id: 's-active' }],
    })
    const pinnedSection = f.root.querySelector('.desktop-task-sidebar__pinned')!
    expect(pinnedSection).not.toBeNull()
    expect(pinnedSection.textContent).toContain('AlphaActiveSpace')
    expect(pinnedSection.textContent).not.toContain('ZetaArchivedSpace')
  })

  it('archives immediately and offers undo in a closable message', async () => {
    const f = await mountIndex({ spaces: [space('s-active', 'AlphaActiveSpace')] })
    f.root.querySelector<HTMLButtonElement>('[data-dropdown-key="archive"]')!.click()
    expect(f.archiveSpace).toHaveBeenCalledExactlyOnceWith('s-active')
    expect(document.querySelector('[data-testid="space-archive-confirm"]')).toBeNull()
    await vi.waitFor(() => expect(document.querySelector('.n-message')?.textContent).toContain('空间已归档'))
    const undo = [...document.querySelectorAll<HTMLButtonElement>('.n-message button')].find(button => button.textContent?.trim() === '撤销归档')!
    undo.click()
    undo.click()
    expect(f.restoreSpace).toHaveBeenCalledExactlyOnceWith('s-active')
    await vi.waitFor(() => expect(document.querySelector('.n-message')).toBeNull())
  })

  it('does not offer undo after a blocked archive', async () => {
    const f = await mountIndex({ spaces: [space('s-active', 'AlphaActiveSpace')], archiveSpace: async () => false })
    f.root.querySelector<HTMLButtonElement>('[data-dropdown-key="archive"]')!.click()
    await nextTick()
    expect(f.archiveSpace).toHaveBeenCalledOnce()
    expect(document.querySelector('.n-message')).toBeNull()
    expect(f.restoreSpace).not.toHaveBeenCalled()
  })

  it('requires explicit confirmation when search opens an archived space and never auto-creates a task', async () => {
    const f = await mountIndex({
      spaces: [space('s-active', 'AlphaActiveSpace'), space('s-archived', 'ZetaArchivedSpace', '2026-11-01T00:00:00Z')],
      restoreSpace: vi.fn(async (_id: string) => true).mockResolvedValueOnce(true).mockResolvedValueOnce(false),
    })
    const openArchived = () => f.root.querySelector<HTMLButtonElement>('.stub-open-space[data-space-id="s-archived"]')!.click()
    openArchived()
    await nextTick()
    expect(f.root.querySelector<HTMLElement>('.stub-search-dialog')!.dataset.show).toBe('false')
    await vi.waitFor(() => expect(document.querySelector('[data-testid="space-restore-confirm"]')).not.toBeNull())
    expect(document.querySelector('[data-testid="space-restore-confirm"]')?.textContent).toContain('ZetaArchivedSpace')
    expect(f.restoreSpace).not.toHaveBeenCalled()
    expect(f.onNewTask).not.toHaveBeenCalled()

    clickModalButton('space-restore-confirm', '恢复空间')
    await vi.waitFor(() => expect(document.querySelector('[data-testid="space-restore-confirm"]')).toBeNull())
    expect(f.restoreSpace).toHaveBeenCalledExactlyOnceWith('s-archived')
    expect(f.onNewTask).not.toHaveBeenCalled()

    openArchived()
    await vi.waitFor(() => expect(document.querySelector('[data-testid="space-restore-confirm"]')).not.toBeNull())
    clickModalButton('space-restore-confirm', '恢复空间')
    await vi.waitFor(() => expect(f.restoreSpace).toHaveBeenCalledTimes(2))
    await nextTick()
    expect(document.querySelector('[data-testid="space-restore-confirm"]')).not.toBeNull()

    clickModalButton('space-restore-confirm', '取消')
    await vi.waitFor(() => expect(document.querySelector('[data-testid="space-restore-confirm"]')).toBeNull())
    expect(f.onNewTask).not.toHaveBeenCalled()
  })

  it('keeps direct new-task behavior from search for an active space', async () => {
    const f = await mountIndex({ spaces: [space('s-active', 'AlphaActiveSpace')] })
    f.root.querySelector<HTMLButtonElement>('.stub-open-space[data-space-id="s-active"]')!.click()
    expect(f.onNewTask).toHaveBeenCalledExactlyOnceWith('s-active')
    expect(f.restoreSpace).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="space-restore-confirm"]')).toBeNull()
  })
})
