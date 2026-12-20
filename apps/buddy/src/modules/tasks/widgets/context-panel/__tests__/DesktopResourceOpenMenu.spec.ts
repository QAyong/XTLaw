// @vitest-environment jsdom
import type { TaskChatWorkspace } from '@/modules/tasks/contracts'
import type { ResourceOpenTarget } from '@/modules/tasks/model/context-panel/resourceOpenTarget'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopResourceOpenMenu from '../DesktopResourceOpenMenu.vue'

const messages = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn() }))
vi.mock('naive-ui', async (original) => {
  const actual = await original<typeof import('naive-ui')>()
  const { defineComponent, h } = await import('vue')
  return { ...actual, useMessage: () => messages, NDropdown: defineComponent({
    props: ['options', 'show', 'disabled'],
    emits: ['select', 'update:show'],
    setup(props, { emit, slots }) {
      return () => h('div', { 'data-menu-open': String(props.show) }, [
        h('div', { onClick: () => !props.disabled && emit('update:show', !props.show) }, slots.default?.()),
        ...props.options.map((option: { key: string, label: string, disabled: boolean, icon?: unknown }) => h('button', { 'data-action': option.key, 'data-has-icon': String(Boolean(option.icon)), 'disabled': props.disabled || option.disabled, 'onClick': () => emit('select', option.key) }, option.label)),
      ])
    },
  }) }
})
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  vi.clearAllMocks()
})
async function flush() {
  await Promise.resolve()
  await nextTick()
  await nextTick()
}
function fixture(initial: ResourceOpenTarget | null) {
  const target = shallowRef(initial)
  const revealFile = vi.fn().mockResolvedValue(undefined)
  const openFileExternal = vi.fn().mockResolvedValue({ status: 'opened' })
  const context = { files: { revealFile, openFileExternal, listDirectory: vi.fn(), searchDirectory: vi.fn(), readFile: vi.fn(), fileHistory: vi.fn(), acknowledgeFileOperation: vi.fn(), cancelFileOperation: vi.fn(), onFilesChanged: vi.fn(() => () => {}) } } satisfies Pick<TaskChatWorkspace['context'], 'files'>
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(DesktopResourceOpenMenu, { target: target.value, context, language: 'zh-CN' }) })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  return { target, revealFile, openFileExternal, root, action: (key: string) => root.querySelector<HTMLButtonElement>(`[data-action="${key}"]`) }
}
// An output outside the task space opens in a tab rooted at its granted directory; the menu treats it like any file.
const output: ResourceOpenTarget = { key: 'report-1', kind: 'file', target: { conversationId: 'conversation-1', root: '/work/out', path: 'report.docx' } }

it('shows two actions and opens the bound directory for both, without opening a selected file', async () => {
  const directory = { spaceId: 'space-1', directoryId: 'directory-1', revision: 1, path: '' }
  const f = fixture({ key: 'directory', kind: 'directory', directory })
  expect(f.action('open')?.textContent).toBe('默认应用打开')
  expect(f.action('reveal')?.textContent).toBe('文件夹打开')
  expect(f.action('open')?.getAttribute('data-has-icon')).toBe('false')
  expect(f.action('reveal')?.getAttribute('data-has-icon')).toBe('false')
  const trigger = f.root.querySelector<HTMLButtonElement>('[data-testid="resource-open-menu"]')!
  expect(trigger.textContent?.trim()).toBe('')
  expect(trigger.querySelectorAll('svg')).toHaveLength(1)
  expect(trigger.getAttribute('aria-label')).toBe('打开当前标签资源')
  expect(trigger.hasAttribute('title')).toBe(false)
  expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  f.action('open')!.click()
  await flush()
  f.action('reveal')!.click()
  await flush()
  expect(f.revealFile.mock.calls).toEqual([[directory], [directory]])
  expect(f.action('choose-app')).toBeNull()
})

it.each(['report.docx', 'slides.pptx', 'budget.xlsx'])('enables the menu and opens or reveals a plugin document: %s', async (path) => {
  const target = { spaceId: 'space-1', directoryId: 'directory-1', revision: 1, path }
  const f = fixture({ key: path, kind: 'file', target })
  const trigger = f.root.querySelector<HTMLButtonElement>('[data-testid="resource-open-menu"]')!
  expect(trigger.disabled).toBe(false)
  trigger.click()
  await flush()
  expect(f.root.querySelector('[data-menu-open]')!.getAttribute('data-menu-open')).toBe('true')
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  f.action('open')!.click()
  await flush()
  expect(f.openFileExternal).toHaveBeenLastCalledWith({ ...target, action: 'open' })
  f.action('reveal')!.click()
  await flush()
  expect(f.openFileExternal).toHaveBeenLastCalledWith({ ...target, action: 'reveal' })
  expect(f.revealFile).not.toHaveBeenCalled()
})

it('offers an application chooser for a plugin document and clears it on a tab switch', async () => {
  const target = { spaceId: 'space-1', directoryId: 'directory-1', revision: 1, path: 'report.docx' }
  const f = fixture({ key: 'plugin-file', kind: 'file', target })
  f.openFileExternal.mockResolvedValueOnce({ status: 'choose-app' })
  f.action('open')!.click()
  await flush()
  expect(messages.warning).toHaveBeenCalledOnce()
  f.action('choose-app')!.click()
  await flush()
  expect(f.openFileExternal).toHaveBeenLastCalledWith({ ...target, action: 'choose-app' })
  f.openFileExternal.mockResolvedValueOnce({ status: 'choose-app' })
  f.action('open')!.click()
  await flush()
  f.target.value = null
  await flush()
  expect(f.action('choose-app')).toBeNull()
  expect(f.root.querySelector<HTMLButtonElement>('[data-testid="resource-open-menu"]')!.disabled).toBe(true)
})

it('reports an unavailable plugin file without offering an application chooser', async () => {
  const f = fixture({ key: 'plugin-file', kind: 'file', target: { spaceId: 'space-1', directoryId: 'directory-1', revision: 1, path: 'report.docx' } })
  f.openFileExternal.mockRejectedValueOnce(new Error('FILE_NOT_FOUND'))
  f.action('open')!.click()
  await flush()
  expect(messages.error).toHaveBeenCalledOnce()
  expect(f.action('choose-app')).toBeNull()
})

it('offers a chooser after failed default open and allows reveal or cancellation', async () => {
  const f = fixture(output)
  f.openFileExternal.mockResolvedValueOnce({ status: 'choose-app' })
  f.action('open')!.click()
  await flush()
  expect(messages.warning).toHaveBeenCalledOnce()
  expect(f.action('choose-app')?.textContent).toBe('选择其他应用')
  expect(f.action('choose-app')?.getAttribute('data-has-icon')).toBe('false')
  f.action('reveal')!.click()
  await flush()
  expect(f.openFileExternal).toHaveBeenLastCalledWith({ ...output.target, action: 'reveal' })
  f.openFileExternal.mockResolvedValueOnce({ status: 'cancelled' })
  f.action('choose-app')!.click()
  await flush()
  expect(f.openFileExternal).toHaveBeenLastCalledWith({ ...output.target, action: 'choose-app' })
  expect(messages.error).not.toHaveBeenCalled()
})

it('disables unsupported targets and discards a late fallback when the tab changes', async () => {
  const f = fixture(null)
  expect(f.root.querySelector<HTMLButtonElement>('[data-testid="resource-open-menu"]')!.disabled).toBe(true)
  f.target.value = output
  await flush()
  let complete!: (result: { status: string }) => void
  f.openFileExternal.mockImplementationOnce(() => new Promise(resolve => complete = resolve))
  f.action('open')!.click()
  await flush()
  expect(f.root.querySelector<HTMLButtonElement>('[data-testid="resource-open-menu"]')!.disabled).toBe(true)
  f.target.value = { ...output, key: 'report-2' }
  await flush()
  complete({ status: 'choose-app' })
  await flush()
  expect(f.action('choose-app')).toBeNull()
  expect(messages.warning).not.toHaveBeenCalled()
  expect(f.root.querySelector('[data-menu-open]')!.getAttribute('data-menu-open')).toBe('false')
})

it('reports open failures without treating missing files as an application association problem', async () => {
  const f = fixture(output)
  f.openFileExternal.mockRejectedValueOnce(new Error('ARTIFACT_NOT_FOUND'))
  f.action('open')!.click()
  await flush()
  expect(messages.error).toHaveBeenCalledOnce()
  expect(f.action('choose-app')).toBeNull()
})
