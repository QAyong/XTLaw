// @vitest-environment jsdom
import type { WorkbenchView } from '@/workbench/common/workbench'
import { expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import { nearestDropZone } from '@/platform/desktop/contentWindowDragZones'
import WorkbenchPaneTitle from '@/workbench/browser/WorkbenchPaneTitle.vue'
import paneTitleSource from '@/workbench/browser/WorkbenchPaneTitle.vue?raw'
import DesktopChatWorkspaceHeader from '../DesktopChatWorkspaceHeader.vue'
import workspaceHeaderSource from '../DesktopChatWorkspaceHeader.vue?raw'

const { pointerDown, dragStart } = vi.hoisted(() => ({
  pointerDown: vi.fn(),
  dragStart: vi.fn(),
}))

vi.mock('@dnd-kit/vue', () => ({
  useDraggable: () => ({ isDragging: ref(false) }),
}))

vi.mock('@/workbench/browser/useTaskTitleDrag', () => ({
  useTaskTitleDrag: () => ({ pointerDown, dragStart, startPointer: vi.fn(), native: ref(true) }),
}))

const view: WorkbenchView = {
  id: 'conversation-view',
  type: 'task',
  location: 'main',
  resource: { scheme: 'task', id: 'conversation', data: {} },
  title: 'A conversation title that can be truncated in a narrow pane',
  state: {},
}

it('sizes the drag handle to fill the title column and keeps the title truncation', () => {
  // jsdom has no layout engine, so check the scoped declarations that size the handle.
  expect(workspaceHeaderSource).toMatch(/\.desktop-chat-workspace-header__copy\s*\{[^{}]*\sheight:\s*100%;/)
  expect(paneTitleSource).toMatch(/\.workbench-pane-title\s*\{[^{}]*\swidth:\s*100%;/)
  expect(paneTitleSource).toMatch(/\.workbench-pane-title\s*\{[^{}]*\sheight:\s*100%;/)
  expect(paneTitleSource).toMatch(/\.workbench-pane-title\s*\{[^{}]*\stext-overflow:\s*ellipsis;/)
})

it('captures title drags and leaves the adjacent canvas action clickable', () => {
  const toggleCanvas = vi.fn()
  const root = document.createElement('div')
  const app = createApp({
    render: () => h(DesktopChatWorkspaceHeader, {
      title: view.title,
      language: 'en-US',
      viewMode: 'chat',
      canToggleCanvas: true,
      onToggleCanvas: toggleCanvas,
    }, {
      title: () => h(WorkbenchPaneTitle, { view }),
    }),
  })
  app.mount(root)

  try {
    const handle = root.querySelector<HTMLElement>('.workbench-pane-title')!
    const title = handle.querySelector('span')!
    const canvas = root.querySelector<HTMLButtonElement>('[data-testid="conversation-canvas-toggle"]')!
    expect(handle.draggable).toBe(true)
    expect(title.textContent).toBe(view.title)
    expect(title.classList.contains('truncate')).toBe(true)
    expect(nearestDropZone(handle)?.zone.kind).toBe('task')

    const handlePress = new MouseEvent('pointerdown', { bubbles: true })
    const titlePress = new MouseEvent('pointerdown', { bubbles: true })
    const nativeDrag = new Event('dragstart', { bubbles: true, cancelable: true })
    title.addEventListener('pointerdown', event => event.stopPropagation())
    handle.dispatchEvent(handlePress)
    title.dispatchEvent(titlePress)
    handle.dispatchEvent(nativeDrag)
    expect(pointerDown.mock.calls).toEqual([[handlePress], [titlePress]])
    expect(dragStart.mock.calls).toEqual([[nativeDrag]])

    canvas.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    canvas.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }))
    canvas.click()
    expect(pointerDown).toHaveBeenCalledTimes(2)
    expect(dragStart).toHaveBeenCalledTimes(1)
    expect(toggleCanvas).toHaveBeenCalledTimes(1)
  }
  finally {
    app.unmount()
  }
})
