// @vitest-environment jsdom
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { VNodeChild } from 'vue'
import type { TaskSpaceMenuAction } from '../useTaskIndexManagement'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, shallowRef } from 'vue'
import DesktopTaskSpaceRow from '../DesktopTaskSpaceRow.vue'

vi.mock('../useTaskHistoryDrag', () => ({ useTaskHistoryDrag: vi.fn() }))
vi.mock('@dnd-kit/vue', () => ({
  useDragDropMonitor: vi.fn(),
  useDroppable: () => ({ isDropTarget: shallowRef(false) }),
}))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal<typeof import('vue-router')>(),
  useRouter: () => ({ push: vi.fn() }),
}))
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
  return { ...actual, NDropdown, NTooltip }
})

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  document.body.innerHTML = ''
})

function space(): LocalSpace {
  return { id: 'space-a', name: 'Design', icon: 'folder', iconColor: 'default', activeRunCount: 0, additionalDirectories: [], primaryDirectory: null, memoryScope: 'space_only', createdAt: '2026-09-08T00:00:00.000Z', revokedAt: null, updatedAt: '2026-09-08T00:00:00.000Z' }
}

async function mount(language: 'zh-CN' | 'en-US' = 'zh-CN') {
  const menu = vi.fn<(action: TaskSpaceMenuAction) => void>()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(DesktopTaskSpaceRow, { space: space(), expanded: true, language, pinMode: 'pin', onMenu: menu }) })
  app.mount(root)
  cleanups.push(() => app.unmount())
  return { root, menu }
}

it.each([
  ['zh-CN', '编辑', '归档', '删除'],
  ['en-US', 'Edit', 'Archive', 'Delete'],
] as const)('places archive between edit and delete in the space menu and emits archive in %s', async (language, edit, archive, deleteLabel) => {
  const f = await mount(language)
  const options = f.root.querySelector<HTMLElement>('.test-dropdown-options')!
  const labels = [...options.querySelectorAll('button')].map(button => button.textContent?.trim())
  expect(labels).toContain(archive)
  expect(labels.indexOf(edit)).toBeLessThan(labels.indexOf(archive))
  expect(labels.indexOf(archive)).toBeLessThan(labels.indexOf(deleteLabel))
  options.querySelector<HTMLButtonElement>('[data-dropdown-key="archive"]')!.click()
  expect(f.menu).toHaveBeenCalledExactlyOnceWith('archive')
})
