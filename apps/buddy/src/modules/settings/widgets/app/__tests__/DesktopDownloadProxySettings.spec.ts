// @vitest-environment jsdom
import type { LexoraConfig, LexoraConfigPatch } from '@buddy-electron/shared/desktopApi'
import type { DownloadProxy, DownloadSettings } from '@buddy-shared/network/downloadSettings'
import type { Component } from 'vue'
import { downloadSettingsSchema } from '@buddy-shared/network/downloadSettings'
import { DEFAULT_PROXY_SETTINGS } from '@buddy-shared/network/proxySettings'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopDownloadProxySettings from '../DesktopDownloadProxySettings.vue'
import DesktopProxySettings from '../DesktopProxySettings.vue'

const feedback = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }))

vi.mock('naive-ui', async (importOriginal) => {
  const { defineComponent, h } = await import('vue')
  interface DropdownOption { key: string, label?: string, type?: string, disabled?: boolean }
  return {
    ...await importOriginal<typeof import('naive-ui')>(),
    useMessage: () => feedback,
    NModal: defineComponent({
      name: 'NModal',
      inheritAttrs: false,
      props: { show: Boolean },
      setup(props, { slots }) {
        return () => props.show
          ? h('div', { class: 'mock-modal', role: 'dialog' }, [
              h('div', { class: 'mock-modal-header' }, slots.header?.()),
              h('div', { class: 'mock-modal-body' }, slots.default?.()),
            ])
          : null
      },
    }),
    NDropdown: defineComponent({
      name: 'NDropdown',
      inheritAttrs: false,
      props: { options: { type: Array, default: () => [] } },
      emits: ['select', 'update:show'],
      setup(props, { slots, emit }) {
        return () => h('div', { class: 'mock-dropdown' }, [
          slots.default?.(),
          ...(props.options as DropdownOption[])
            .filter(option => option.type !== 'divider')
            .map(option => h('button', {
              'type': 'button',
              'class': 'mock-dropdown-item',
              'data-key': option.key,
              'disabled': option.disabled === true,
              'onClick': () => {
                if (!option.disabled)
                  emit('select', option.key)
              },
            }, option.label)),
        ])
      },
    }),
    NTooltip: defineComponent({
      name: 'NTooltip',
      inheritAttrs: false,
      setup(_, { slots }) {
        return () => h('div', { class: 'mock-tooltip' }, slots.trigger?.())
      },
    }),
  }
})

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  feedback.error.mockClear()
})

function mirror(id: string, overrides: Partial<DownloadProxy> = {}): DownloadProxy {
  return { id, name: `Mirror ${id}`, url: `https://${id}.example.com/`, enabled: true, ...overrides }
}

interface MountOptions {
  component?: Component
  downloads?: Partial<DownloadSettings>
  language?: 'zh-CN' | 'en-US'
}

function mountView(options: MountOptions = {}) {
  const base = {
    proxy: DEFAULT_PROXY_SETTINGS,
    downloads: downloadSettingsSchema.parse(options.downloads ?? {}),
  } as LexoraConfig
  const config = shallowRef<LexoraConfig>(base)
  const updateSettings = vi.fn(async (patch: LexoraConfigPatch) => {
    const next: LexoraConfig = { ...config.value }
    if (patch.downloads)
      next.downloads = { ...config.value.downloads, ...patch.downloads }
    if (patch.proxy)
      next.proxy = { ...config.value.proxy, ...patch.proxy }
    config.value = next
    return true
  })
  const component = options.component ?? DesktopDownloadProxySettings
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup() {
      return () => h(component, {
        config: config.value,
        error: null,
        language: options.language ?? 'zh-CN',
        updateSettings,
      })
    },
  })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  return { root, config, updateSettings }
}

function findButton(scope: ParentNode, label: string): HTMLButtonElement {
  return Array.from(scope.querySelectorAll('button')).find(element => element.textContent?.trim() === label)!
}

function statusText(root: HTMLElement): string {
  return root.querySelector('[data-testid="mirror-status-hint"]')?.textContent?.trim() ?? ''
}

function rows(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-testid="download-proxy-row"]'))
}

function dialogOf(root: HTMLElement): HTMLElement {
  const dialog = root.querySelector<HTMLElement>('[role="dialog"]')
  expect(dialog).not.toBeNull()
  return dialog!
}

async function fillInput(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

async function submitDialog() {
  const form = document.querySelector<HTMLFormElement>('[role="dialog"] form')!
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await nextTick()
}

async function settle() {
  for (let i = 0; i < 5; i++)
    await Promise.resolve()
  await nextTick()
}

describe('mirror acceleration settings', () => {
  it('keeps app connection, system proxy, settings targets and original downloads storage under 镜像加速', async () => {
    const { root, config, updateSettings } = mountView({ component: DesktopProxySettings })

    expect(Array.from(root.querySelectorAll('h2')).map(element => element.textContent?.trim())).toEqual(['应用连接', '镜像加速'])
    expect(root.textContent).toContain('系统代理')
    expect(root.querySelector('[data-settings-target="proxy.mode"]')).not.toBeNull()

    const enabledRow = root.querySelector('[data-settings-target="proxy.downloadsEnabled"]')!
    expect(enabledRow).not.toBeNull()
    expect(root.querySelector('[data-settings-target="proxy.downloadProxies"]')).not.toBeNull()
    expect(enabledRow.textContent).toContain('启用镜像加速')
    expect(enabledRow.textContent).toContain('通过镜像站加速市场内容加载、插件下载和软件更新包下载，无需额外安装代理软件。')
    expect(findButton(root, '添加镜像')).toBeDefined()
    expect(root.textContent).not.toContain('下载代理')
    expect(root.querySelector('[data-testid="mirror-trust-notice"]')?.textContent?.trim()).toBe('请仅添加你信任的镜像站。')

    const originalProxies = config.value.downloads.proxies.map(proxy => ({ ...proxy }))
    enabledRow.querySelector<HTMLElement>('[role="switch"]')!.click()
    await vi.waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1))

    const patch = updateSettings.mock.calls[0]![0]
    expect(Object.keys(patch)).toEqual(['downloads'])
    expect(patch.downloads?.enabled).toBe(false)
    expect(patch.downloads?.proxies).toEqual(originalProxies)
    expect(config.value.downloads.enabled).toBe(false)
  })

  it('shows distinct hints for switch off, empty list, all mirrors disabled and normal priority order', async () => {
    const priorityHint = '按列表顺序尝试已启用的镜像，全部不可用时自动尝试原始地址。'
    const paused = mountView({ downloads: { enabled: false, proxies: [mirror('a')] } })
    expect(statusText(paused.root)).toBe('镜像加速已关闭，将使用原始地址访问，已保存的镜像配置不会丢失。')
    expect(rows(paused.root)).toHaveLength(1)

    const empty = mountView({ downloads: { enabled: true, proxies: [] } })
    expect(empty.root.querySelector('ol')).toBeNull()
    expect(empty.root.textContent).toContain('镜像列表为空')
    expect(statusText(empty.root)).toBe('当前未添加镜像，将使用原始地址访问。添加镜像后可按优先级加速下载。')

    const allDisabled = mountView({
      downloads: { enabled: true, proxies: [mirror('a', { enabled: false }), mirror('b', { enabled: false })] },
    })
    expect(statusText(allDisabled.root)).toBe('镜像加速已开启，但所有镜像均已停用，将使用原始地址访问。启用至少一个镜像后生效。')

    const active = mountView({
      downloads: { enabled: true, proxies: [mirror('a', { enabled: false }), mirror('b', { enabled: true })] },
    })
    expect(statusText(active.root)).toBe(priorityHint)

    expect(new Set([
      statusText(paused.root),
      statusText(empty.root),
      statusText(allDisabled.root),
      statusText(active.root),
    ]).size).toBe(4)

    // Enabling one mirror in the all-disabled state moves straight to the priority hint.
    rows(allDisabled.root)[1]!.querySelector<HTMLElement>('[role="switch"]')!.click()
    await vi.waitFor(() => expect(statusText(allDisabled.root)).toBe(priorityHint))
    expect(allDisabled.config.value.downloads.proxies.map(proxy => proxy.enabled)).toEqual([false, true])
  })

  it('adds a mirror with 镜像名称 and 镜像地址, validates input and shows the trust notice in the dialog', async () => {
    const { root, config, updateSettings } = mountView({
      downloads: { enabled: true, proxies: [mirror('first')] },
    })

    findButton(root, '添加镜像').click()
    await nextTick()

    const dialog = dialogOf(root)
    expect(dialog.querySelector('.mock-modal-header')?.textContent?.trim()).toBe('添加镜像')
    expect(Array.from(dialog.querySelectorAll('label')).map(label => label.textContent?.trim())).toEqual(['镜像名称', '镜像地址'])
    expect(dialog.querySelector('[data-testid="mirror-dialog-trust-notice"]')?.textContent?.trim()).toBe('请仅添加你信任的镜像站。')

    const [nameInput, urlInput] = Array.from(dialog.querySelectorAll<HTMLInputElement>('input'))
    await submitDialog()
    expect(Array.from(dialog.querySelectorAll('[role="alert"]')).map(alert => alert.textContent)).toEqual([
      '请输入镜像名称。',
      expect.stringContaining('HTTPS'),
    ])
    expect(updateSettings).not.toHaveBeenCalled()

    await fillInput(nameInput!, '我的镜像')
    await fillInput(urlInput!, 'http://insecure.example.com')
    await submitDialog()
    expect(dialog.querySelectorAll('[role="alert"]').length).toBe(1)
    expect(updateSettings).not.toHaveBeenCalled()

    await fillInput(urlInput!, 'https://mirror.custom.example/prefix')
    await submitDialog()

    await vi.waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')).toBeNull())
    expect(Object.keys(updateSettings.mock.calls[0]![0])).toEqual(['downloads'])
    expect(config.value.downloads.proxies).toHaveLength(2)
    expect(config.value.downloads.proxies[0]).toMatchObject({ id: 'first' })
    expect(config.value.downloads.proxies[1]).toMatchObject({
      name: '我的镜像',
      url: 'https://mirror.custom.example/prefix/',
      enabled: true,
    })
    expect(config.value.downloads.proxies[1]!.id).toBeTruthy()
  })

  it('edits an existing mirror as 编辑镜像 without changing its id, position or neighbours', async () => {
    const { root, config, updateSettings } = mountView({
      downloads: { enabled: true, proxies: [mirror('a'), mirror('b'), mirror('c')] },
    })

    findButton(rows(root)[1]!, '编辑镜像').click()
    await nextTick()

    const dialog = dialogOf(root)
    expect(dialog.querySelector('.mock-modal-header')?.textContent?.trim()).toBe('编辑镜像')
    expect(dialog.querySelector('[data-testid="mirror-dialog-trust-notice"]')?.textContent?.trim()).toBe('请仅添加你信任的镜像站。')

    const [nameInput, urlInput] = Array.from(dialog.querySelectorAll<HTMLInputElement>('input'))
    expect(nameInput!.value).toBe('Mirror b')
    expect(urlInput!.value).toBe('https://b.example.com/')

    await fillInput(nameInput!, 'B 镜像（改）')
    await fillInput(urlInput!, 'https://b-new.example.com/sub')
    await submitDialog()

    await vi.waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')).toBeNull())

    expect(config.value.downloads.proxies.map(proxy => proxy.id)).toEqual(['a', 'b', 'c'])
    expect(config.value.downloads.proxies[1]).toEqual({
      id: 'b',
      name: 'B 镜像（改）',
      url: 'https://b-new.example.com/sub/',
      enabled: true,
    })
  })

  it('reorders and deletes mirrors as 删除镜像 while preserving the downloads storage shape', async () => {
    const { root, config, updateSettings } = mountView({
      downloads: { enabled: true, proxies: [mirror('a'), mirror('b'), mirror('c')] },
    })

    const initialRows = rows(root)
    expect(initialRows[0]!.querySelector<HTMLButtonElement>('button[data-key="up"]')!.disabled).toBe(true)
    expect(initialRows[2]!.querySelector<HTMLButtonElement>('button[data-key="down"]')!.disabled).toBe(true)

    const downOnFirst = initialRows[0]!.querySelector<HTMLButtonElement>('button[data-key="down"]')!
    expect(downOnFirst.textContent).toBe('下移')
    expect(downOnFirst.disabled).toBe(false)
    downOnFirst.click()
    await settle()
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(config.value.downloads.proxies.map(proxy => proxy.id)).toEqual(['b', 'a', 'c'])

    const removeOnSecond = rows(root)[1]!.querySelector<HTMLButtonElement>('button[data-key="remove"]')!
    expect(removeOnSecond.textContent).toBe('删除镜像')
    expect(removeOnSecond.disabled).toBe(false)
    removeOnSecond.click()
    await settle()
    expect(updateSettings).toHaveBeenCalledTimes(2)
    expect(config.value.downloads.proxies.map(proxy => proxy.id)).toEqual(['b', 'c'])

    const upOnRemaining = rows(root)[1]!.querySelector<HTMLButtonElement>('button[data-key="up"]')!
    expect(upOnRemaining.disabled).toBe(false)
    upOnRemaining.click()
    await settle()
    expect(updateSettings).toHaveBeenCalledTimes(3)
    expect(config.value.downloads.proxies.map(proxy => proxy.id)).toEqual(['c', 'b'])
    expect(Object.keys(config.value.downloads).sort()).toEqual(['enabled', 'proxies'])
    expect(rows(root).map(row => row.querySelector('.break-words')?.textContent?.trim())).toEqual(['Mirror c', 'Mirror b'])
  })

  it('renders English mirror acceleration copy and fields', async () => {
    const { root } = mountView({ language: 'en-US' })

    expect(root.querySelector('[data-testid="download-proxy-settings"] h2')?.textContent?.trim()).toBe('Mirror acceleration')
    expect(root.textContent).toContain('Enable mirror acceleration')
    expect(root.textContent).toContain('Speed up marketplace content loading, plugin downloads, and app update package downloads through mirror sites, with no extra proxy software to install.')
    expect(statusText(root)).toBe('Enabled mirrors are tried in list order; if none are available, the original address is tried automatically.')

    findButton(root, 'Add mirror').click()
    await nextTick()

    const dialog = dialogOf(root)
    expect(dialog.querySelector('.mock-modal-header')?.textContent?.trim()).toBe('Add mirror')
    expect(Array.from(dialog.querySelectorAll('label')).map(label => label.textContent?.trim())).toEqual(['Mirror name', 'Mirror URL'])
    expect(dialog.querySelector('[data-testid="mirror-dialog-trust-notice"]')?.textContent?.trim()).toBe('Only add mirror sites you trust.')
  })
})
