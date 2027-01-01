// @vitest-environment jsdom
import { NMessageProvider } from 'naive-ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopTaskRow from '../DesktopTaskRow.vue'
import DesktopTaskSpaceRow from '../DesktopTaskSpaceRow.vue'

vi.mock('@/modules/tasks/taskContext', () => ({ useTaskEnvironment: () => ({ conversationExport: { busy: { value: false } } }) }))
vi.mock('../useTaskHistoryDrag', () => ({ useTaskHistoryDrag: vi.fn() }))
vi.mock('@/workbench/browser/useTaskTitleDrag', () => ({
  useTaskTitleDrag: () => ({ native: shallowRef(false) }),
}))
vi.mock('@dnd-kit/vue', () => ({
  useDragDropMonitor: vi.fn(),
  useDroppable: () => ({ isDropTarget: shallowRef(false) }),
}))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal<typeof import('vue-router')>(),
  useRouter: () => ({ push: vi.fn() }),
}))

let unmount: () => void
afterEach(() => {
  unmount?.()
  document.body.replaceChildren()
})

it.each(['space', 'task', 'task-without-pin'])('keeps both %s menus consistent and dismisses the context menu on Escape and selection', async (kind) => {
  const archive = vi.fn()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(() => h(NMessageProvider, null, {
    default: () => kind === 'space'
      ? h(DesktopTaskSpaceRow, {
          space: { id: 'space', name: 'Design', icon: 'folder', iconColor: 'default', activeRunCount: 0, additionalDirectories: [], primaryDirectory: null, memoryScope: 'space_only', createdAt: '2026-09-08T00:00:00Z', revokedAt: null, updatedAt: '2026-09-08T00:00:00Z' },
          expanded: true,
          language: 'zh-CN',
          pinMode: 'pin',
          onMenu: archive,
        })
      : h(DesktopTaskRow, {
          taskId: 'task',
          active: false,
          pinMode: kind === 'task' ? 'pin' : undefined,
          moveToSpaceAvailable: kind === 'task' ? true : undefined,
          marks: [],
          marksBusy: false,
          activity: 'idle',
          language: 'zh-CN',
          now: Date.now(),
          occurredAt: '2026-09-08T00:00:00Z',
          title: '测试',
          onArchive: archive,
        }),
  }))
  unmount = () => app.unmount()
  app.mount(root)
  const row = root.querySelector<HTMLElement>('.desktop-task-row, .desktop-task-space-row')!
  const menu = () => document.querySelector<HTMLElement>('.n-dropdown-menu')
  const open = async () => {
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 80 }))
    await vi.waitFor(() => expect(menu()).toBeTruthy())
  }
  await open()
  const labels = () => [...menu()!.querySelectorAll('.n-dropdown-option, .n-dropdown-divider')].map(el => el.textContent || '|')
  const expected = labels()
  expect(expected.filter(label => label === '|')).toHaveLength(2)
  expect(expected.slice(-3)).toEqual(['归档', '|', kind === 'space' ? '删除' : '永久删除…'])
  const boundary = expected.indexOf('|')
  if (kind === 'task-without-pin') {
    expect(boundary).toBe(2)
    expect(expected[boundary + 1]).toBe('重命名')
  }
  else {
    expect(expected[boundary - 1]).toBe('置顶')
    if (kind === 'task') {
      expect(boundary).toBe(3)
      expect(expected[boundary + 1]).toContain('空间')
    }
  }
  function checkAppearance() {
    expect(menu()!.style.getPropertyValue('--n-font-size')).toBe('13px')
    expect(menu()!.style.getPropertyValue('--n-option-icon-size')).toBe('14px')
    expect(menu()!.querySelector('.n-dropdown-option:last-child .text-danger')).toBeTruthy()
  }
  checkAppearance()
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => expect(menu()).toBeNull())
  await open()
  for (const type of ['mousedown', 'mouseup', 'click'])
    document.body.dispatchEvent(new MouseEvent(type, { bubbles: true }))
  await vi.waitFor(() => expect(menu()).toBeNull())
  expect(archive).not.toHaveBeenCalled()
  await open()
  const action = [...menu()!.querySelectorAll<HTMLElement>('.n-dropdown-option-body')].find(el => el.textContent === '归档')!
  action.click()
  await vi.waitFor(() => expect(menu()).toBeNull())
  expect(archive).toHaveBeenCalledOnce()
  if (kind === 'space')
    expect(archive).toHaveBeenCalledWith('archive')
  row.querySelector<HTMLButtonElement>('.desktop-task-sidebar__more, .desktop-task-space-row__action')!.click()
  await nextTick()
  await vi.waitFor(() => expect(menu()).toBeTruthy())
  expect(labels()).toEqual(expected)
  checkAppearance()
})
