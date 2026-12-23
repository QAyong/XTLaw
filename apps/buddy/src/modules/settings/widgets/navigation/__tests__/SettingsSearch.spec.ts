// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { builtinSettings } from '../../../model/builtinSettings'
import { SettingsRegistry } from '../../../model/settingsRegistry'
import SettingsSearch from '../SettingsSearch.vue'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('../../../state/useSettingsSearchNavigation', () => ({ useSettingsSearchNavigation: () => navigate }))

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  navigate.mockClear()
})

function mount(language: 'zh-CN' | 'en-US' = 'zh-CN') {
  const registry = new SettingsRegistry()
  registry.register('settings', builtinSettings)
  const modules = registry.modules.filter(module => module.category === 'general')
  const root = document.createElement('nav')
  document.body.append(root)
  const app = createApp({ render: () => h(SettingsSearch, { language, modules }, () => 'navigation') })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  const input = root.querySelector('input')!
  async function type(value: string) {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
  }
  async function key(key: string, init: KeyboardEventInit = {}) {
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
    await nextTick()
  }
  return { root, input, type, key }
}

it('keeps the selected result and query until Escape restores navigation, then blurs', async () => {
  const { input, root, type, key } = mount()
  expect(root.textContent).toContain('navigation')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }))
  expect(document.activeElement).toBe(input)
  await type('面板')
  expect(root.querySelector('mark')?.textContent).toBe('面板')
  const options = root.querySelectorAll('[role=option]')
  expect(options.length).toBeGreaterThan(1)
  await key('ArrowDown')
  expect(input.getAttribute('aria-activedescendant')).toBe(options[1]!.id)
  await key('Enter', { isComposing: true })
  expect(navigate).not.toHaveBeenCalled()
  await key('Enter')
  expect(navigate).toHaveBeenCalledTimes(1)
  expect(input.value).toBe('面板')
  expect(root.textContent).not.toContain('navigation')
  await key('Escape')
  expect(root.textContent).toContain('navigation')
  expect(document.activeElement).toBe(input)
  await key('Escape')
  expect(document.activeElement).not.toBe(input)
})

it('supports cross-language click navigation, empty results and clearing', async () => {
  const { root, input, type } = mount('en-US')
  await type('托盘')
  root.querySelector<HTMLElement>('[role=option]')!.click()
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ target: 'settings.general.minimizeToTrayOnClose' }))
  await type('.*[missing]')
  expect(root.textContent).toContain('No settings found')
  expect(input.hasAttribute('aria-activedescendant')).toBe(false)
  root.querySelector('button')!.click()
  await nextTick()
  expect(input.value).toBe('')
  expect(root.textContent).toContain('navigation')
})
