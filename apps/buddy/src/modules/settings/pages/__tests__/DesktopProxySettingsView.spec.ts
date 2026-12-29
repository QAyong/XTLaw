// @vitest-environment jsdom
import { DEFAULT_DOWNLOAD_SETTINGS } from '@buddy-shared/network/downloadSettings'
import { NMessageProvider } from 'naive-ui'
import { expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { useProvideSettingsContext } from '../../settingsContext'
import DesktopProxySettingsView from '../DesktopProxySettingsView.vue'

vi.mock('../../layouts/DesktopSettingsModuleLayout.vue', () => ({ default: (_: unknown, { slots }: { slots: { default: () => unknown } }) => slots.default() }))

it('locates mirror acceleration after navigation and delayed settings load without scrolling again on edits', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', component: { render: () => null } },
    { path: '/network', component: DesktopProxySettingsView },
  ] })
  const config = shallowRef<object | null>(null)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup() {
      useProvideSettingsContext({ applicationSettings: { config, updateSettings: vi.fn(), language: shallowRef('zh-CN'), settingsError: shallowRef(null) } } as unknown as Parameters<typeof useProvideSettingsContext>[0])
      return () => h(NMessageProvider, null, () => h(RouterView))
    },
  })
  app.use(router)
  app.mount(root)
  const scroll = vi.fn()
  const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll })
  try {
    await router.push('/network?target=proxy.downloadsEnabled')
    await nextTick()
    expect(scroll).not.toHaveBeenCalled()
    config.value = { proxy: { mode: 'system', server: '' }, downloads: DEFAULT_DOWNLOAD_SETTINGS }
    await nextTick()
    const target = root.querySelector('[data-settings-target="proxy.downloadsEnabled"]')
    expect(target?.classList.contains('settings-search-highlight')).toBe(true)
    config.value = { ...config.value }
    await nextTick()
    expect(scroll).toHaveBeenCalledTimes(1)
  }
  finally {
    if (previous)
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previous)
    else
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    app.unmount()
    root.remove()
  }
})
