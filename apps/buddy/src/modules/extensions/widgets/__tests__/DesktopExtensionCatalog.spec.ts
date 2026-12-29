// @vitest-environment jsdom
import type { ExtensionStatus } from '@buddy-shared/extensions/extensionApi'
import type { ExtensionCatalogSnapshot } from '@buddy-shared/extensions/extensionCatalog'
import { extensionManifestSchema } from '@buddy-shared/extensions/extensionManifest'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, shallowRef } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { useProvideSettingsContext } from '@/modules/settings'
import { DESKTOP_ROUTE_NAMES, desktopRouteLocations } from '@/shared/navigation/desktopRoutes'
import { extensionLabels } from '../../extensionLabels'
import { useExtensionCatalog } from '../../state/useExtensionCatalog'
import DesktopExtensionCatalog from '../DesktopExtensionCatalog.vue'

const context = vi.hoisted(() => ({ read: () => ({}) }))
vi.mock('../../extensionContext', () => ({ useExtensionContext: () => context.read() }))
const cleanup: Array<() => void> = []

interface CatalogTestSettings {
  getDownloads?: () => { enabled: boolean, proxies: Array<{ enabled: boolean }> }
  updateSettings?: (patch: { downloads: { enabled: boolean } }) => Promise<boolean>
}

// The manager owns the catalog snapshot and hands it down, so the host reads it the same way before rendering the market page.
function catalogHost(props: Record<string, unknown> = {}, settings: CatalogTestSettings = {}) {
  return defineComponent({
    setup() {
      const config = computed(() => ({ downloads: settings.getDownloads?.() ?? { enabled: true, proxies: [{ enabled: true }] } }))
      useProvideSettingsContext({
        applicationSettings: {
          config,
          language: shallowRef('zh-CN'),
          settingsError: shallowRef(null),
          updateSettings: settings.updateSettings ?? (async () => true),
        },
      } as unknown as Parameters<typeof useProvideSettingsContext>[0])
      const { snapshot, loading, error, refresh } = useExtensionCatalog((context.read() as { state: { api: Parameters<typeof useExtensionCatalog>[0] } }).state.api)
      return () => h('div', [
        h(RouterView),
        h(DesktopExtensionCatalog, { busy: false, snapshot: snapshot.value, loading: loading.value, error: error.value, onRefresh: () => void refresh(true), ...props }),
      ])
    },
  })
}

function mountCatalog(props: Record<string, unknown> = {}, settings: CatalogTestSettings = {}) {
  const element = document.createElement('div')
  document.body.append(element)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'tests.market-home', component: { render: () => null } },
      { path: '/settings/proxy', name: DESKTOP_ROUTE_NAMES.settingsProxy, component: { render: () => h('div', 'Proxy settings') } },
    ],
  })
  const app = createApp(catalogHost(props, settings))
  app.use(router)
  cleanup.push(() => {
    app.unmount()
    element.remove()
  })
  app.mount(element)
  return { element, router }
}

function listing(id: string, kind = 'plugin', source = 'official') {
  return {
    kind,
    source,
    manifest: extensionManifestSchema.parse({ schemaVersion: 1, id, name: id, version: '1.0.0', apiVersion: 4, engines: { lexora: '>=0.9.0' }, permissions: {}, contributes: {} }),
    repository: 'https://github.com/QAyong/XTLaw',
    artifact: { url: 'https://example.com/a.lexora-extension', sha256: 'a'.repeat(64), size: 100 },
    compatible: true,
    incompatibility: null,
  }
}

function snapshotOf(plugins: unknown[], extra: Partial<ExtensionCatalogSnapshot> = {}): ExtensionCatalogSnapshot {
  return { plugins: plugins as ExtensionCatalogSnapshot['plugins'], packs: [], invalidEntries: 0, error: null, stale: false, cachedAt: '2025-01-01T00:00:00.000Z', ...extra }
}

afterEach(() => {
  for (const action of cleanup.splice(0).reverse()) action()
})

it('shows type and source tags on cards and filters by them', async () => {
  const catalog = vi.fn(async () => snapshotOf([listing('tests.plugin', 'plugin', 'official'), listing('tests.cli', 'cli', 'listed')], { cachedAt: null }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog()
  await vi.waitFor(() => expect(element.querySelectorAll('[data-catalog-id]')).toHaveLength(2))
  const card = (id: string) => element.querySelector(`[data-catalog-id="${id}"]`)!
  expect(card('tests.plugin').querySelector('[data-testid="catalog-kind"]')?.textContent?.trim()).toBe('插件')
  expect(card('tests.plugin').querySelector('[data-testid="catalog-source"]')).toBeNull()
  expect(card('tests.cli').querySelector('[data-testid="catalog-kind"]')?.textContent?.trim()).toBe('CLI')
  expect(card('tests.cli').querySelector('[data-testid="catalog-source"]')?.textContent?.trim()).toBe('推荐 · 第三方')
  expect(element.querySelector('[data-testid="catalog-kind-filter"]')).not.toBeNull()
  expect(element.querySelector('[data-testid="catalog-source-filter"]')).not.toBeNull()
})

it('shows a bundled Office card as installed, and allows reinstall after it is removed', async () => {
  const manifest = extensionManifestSchema.parse({ schemaVersion: 1, id: 'tests.office', name: 'Office DOCX', version: '0.1.1', apiVersion: 4, engines: { lexora: '>=0.9.0' }, permissions: {}, contributes: {} })
  const entry = { manifest, repository: 'https://github.com/QAyong/XTLaw', artifact: { kind: 'bundled' as const, file: 'office.lexora-extension', sha256: 'a'.repeat(64), size: 100 }, compatible: true }
  const status: ExtensionStatus = { manifest, revision: 'package-1', enabled: true, compatible: true, development: false, pending: null, state: 'inactive', generation: null, error: null, activationMs: null, logs: [] }
  const installed = shallowRef([status])
  const catalog = vi.fn(async () => snapshotOf([{ ...entry, incompatibility: null }], { cachedAt: null }))
  context.read = () => ({ state: { installed, unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const install = vi.fn()
  const { element } = mountCatalog({ onInstall: install })
  await vi.waitFor(() => expect(element.querySelector('[data-catalog-id="tests.office"]')).not.toBeNull())
  const card = () => element.querySelector('[data-catalog-id="tests.office"]')!
  const button = () => card().querySelector('button')!
  expect(card().textContent).toContain('Office DOCX')
  expect(button().textContent).toContain('已安装')
  expect(button().disabled).toBe(true)
  installed.value = []
  await nextTick()
  expect(button().textContent).toContain('安装')
  expect(button().disabled).toBe(false)
  button().click()
  expect(install).toHaveBeenCalledWith(expect.objectContaining({ manifest: expect.objectContaining({ id: manifest.id }), artifact: expect.objectContaining({ kind: 'bundled' }) }))
})

it('shows a built-in capability as built in without an install button', async () => {
  const catalog = vi.fn(async () => snapshotOf([listing('xtlaw.pkulaw', 'mcp'), listing('xtlaw.skill-creator', 'skill'), listing('xtlaw.legal-search', 'mcp'), listing('xtlaw.pkulaw-plugin', 'plugin')], { cachedAt: null }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog()
  // Built-in items ship with the application, so the grid lists only what can actually be installed.
  await vi.waitFor(() => expect(element.querySelectorAll('[data-catalog-id]')).toHaveLength(2))
  const card = (id: string) => element.querySelector(`[data-catalog-id="${id}"]`)!
  for (const id of ['xtlaw.pkulaw', 'xtlaw.skill-creator'])
    expect(element.querySelector(`[data-catalog-id="${id}"]`)).toBeNull()
  for (const id of ['xtlaw.legal-search', 'xtlaw.pkulaw-plugin'])
    expect(card(id).querySelector('button')?.textContent).toContain('安装')
})

it('sends an installed MCP entry that still lacks its token to settings instead of showing it as done', async () => {
  const manifest = extensionManifestSchema.parse({ schemaVersion: 1, id: 'tests.legal', name: 'Legal', version: '1.0.0', apiVersion: 4, engines: { lexora: '>=0.9.0' }, permissions: {}, contributes: { mcpConnectors: [{ id: 'legal-search', name: 'Legal search', transport: 'streamable-http', url: 'https://legal.example.com/mcp', credential: 'bearer' }] } })
  const status: ExtensionStatus = { manifest, revision: 'package-1', enabled: true, compatible: true, development: false, pending: null, state: 'inactive', generation: null, error: null, activationMs: null, logs: [] }
  const catalog = vi.fn(async () => snapshotOf([{ kind: 'mcp', source: 'official', manifest, repository: 'https://github.com/QAyong/XTLaw', artifact: { url: 'https://example.com/a.lexora-extension', sha256: 'a'.repeat(64), size: 100 }, compatible: true, incompatibility: null }], { cachedAt: null }))
  const connectors = shallowRef<unknown[]>([{ id: 'legal-search', credentialConfigured: false, enabled: false }])
  const loadConnectors = vi.fn()
  context.read = () => ({ state: { installed: shallowRef([status]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN'), capabilityStatus: { connectors, buddies: shallowRef([]), defaultBuddyId: shallowRef(null), loadConnectors } })
  const configure = vi.fn()
  const { element } = mountCatalog({ onConfigure: configure })
  await vi.waitFor(() => expect(element.querySelector('[data-catalog-id="tests.legal"]')).not.toBeNull())
  const card = () => element.querySelector('[data-catalog-id="tests.legal"]')!
  expect(loadConnectors).toHaveBeenCalled()
  expect(card().querySelector('[data-testid="catalog-needs-setup"]')?.textContent?.trim()).toBe('待配置')
  card().querySelector<HTMLElement>('[data-testid="catalog-configure"]')!.click()
  expect(configure).toHaveBeenCalledWith('tests.legal')
  connectors.value = [{ id: 'legal-search', credentialConfigured: true, enabled: true }]
  await nextTick()
  expect(card().querySelector('[data-testid="catalog-needs-setup"]')).toBeNull()
  expect(card().querySelector('button')?.textContent).toContain('已安装')
})

it('shows packs as a shelf whose state follows their members, and hands the missing ones over', async () => {
  const pack = (id: string, includes: string[]) => ({ id, name: `Pack ${id}`, description: '', tags: [], source: 'official' as const, includes })
  const catalog = vi.fn(async () => snapshotOf([listing('tests.docx'), listing('tests.pptx')], {
    packs: [pack('office', ['tests.docx', 'tests.pptx']), pack('done', ['tests.docx']), pack('broken', ['tests.docx', 'tests.gone'])],
    cachedAt: null,
  }))
  const status = (id: string) => ({ manifest: listing(id).manifest, revision: 'package-1', enabled: true, compatible: true, development: false, pending: null, state: 'inactive', generation: null, error: null, activationMs: null, logs: [] }) as ExtensionStatus
  const installed = shallowRef([status('tests.docx')])
  context.read = () => ({ state: { installed, unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const installPack = vi.fn()
  const { element } = mountCatalog({ onInstallPack: installPack })
  await vi.waitFor(() => expect(element.querySelectorAll('[data-testid="catalog-pack"]')).toHaveLength(3))
  const card = (id: string) => element.querySelector(`[data-pack-id="${id}"]`)!
  expect(card('office').getAttribute('data-pack-state')).toBe('available')
  expect(card('office').querySelector('[data-testid="pack-install"]')?.textContent?.trim()).toBe('安装剩余 1 项')
  expect(card('done').getAttribute('data-pack-state')).toBe('complete')
  expect(card('done').querySelector('[data-testid="pack-install"]')).toBeNull()
  expect(card('broken').getAttribute('data-pack-state')).toBe('unavailable')
  expect(card('broken').querySelector('[data-testid="pack-install"]')).toBeNull()
  ;(card('office').querySelector('[data-testid="pack-install"]') as HTMLElement).click()
  expect(installPack).toHaveBeenCalledOnce()
  expect((installPack.mock.calls[0]![0] as Array<{ manifest: { id: string } }>).map(entry => entry.manifest.id)).toEqual(['tests.pptx'])
  installed.value = [...installed.value, status('tests.pptx')]
  await vi.waitFor(() => expect(card('office').getAttribute('data-pack-state')).toBe('complete'))
  const filter = (value: string) => Array.from(element.querySelectorAll('[data-testid="catalog-pack"]')).filter(node => node.textContent?.includes(value))
  expect(filter('Pack office')).toHaveLength(1)
})

it('shows no shelf for catalogs that carry no packs', async () => {
  const catalog = vi.fn(async () => snapshotOf([], { cachedAt: null }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog()
  await vi.waitFor(() => expect(catalog).toHaveBeenCalled())
  await nextTick()
  expect(element.querySelector('[data-testid="catalog-packs"]')).toBeNull()
})

it('keeps built-in members in the pack card, listed as built in, while the grid hides them', async () => {
  const named = (id: string, kind: string, name: string) => ({ ...listing(id, kind), manifest: extensionManifestSchema.parse({ schemaVersion: 1, id, name, version: '1.0.0', apiVersion: 4, engines: { lexora: '>=0.9.0' }, permissions: {}, contributes: {} }) })
  const catalog = vi.fn(async () => snapshotOf(
    [named('xtlaw.pkulaw', 'mcp', '北大法宝'), named('xtlaw.legal-research', 'skill', '法律检索'), named('xtlaw.legal-research-agent', 'agent', '法律检索员')],
    { packs: [{ id: 'legal-research', name: '法律检索', description: '', tags: [], source: 'official', includes: ['xtlaw.legal-research', 'xtlaw.pkulaw', 'xtlaw.legal-research-agent'] }], cachedAt: null },
  ))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog()
  await vi.waitFor(() => expect(element.querySelectorAll('[data-testid="catalog-pack"]')).toHaveLength(1))
  expect(Array.from(element.querySelectorAll('[data-catalog-id]')).map(node => node.getAttribute('data-catalog-id'))).toEqual(['xtlaw.legal-research', 'xtlaw.legal-research-agent'])
  const members = Array.from(element.querySelectorAll('[data-testid="catalog-pack"] li[data-member-state]')).map(node => [node.getAttribute('data-member-state'), node.querySelector('.pack-card__member-name')?.textContent, node.querySelector('.pack-card__member-state')?.textContent])
  expect(members).toEqual([['installable', '法律检索', '未安装'], ['builtin', '北大法宝', '内置'], ['installable', '法律检索员', '未安装']])
  expect(element.querySelector('[data-testid="pack-status"]')?.textContent?.trim()).toBe('还差 2 项')
})

it('shows a first-load prompt, then offers retry and network settings on a failure without cache, and keeps cards on later refreshes', async () => {
  type Result = ExtensionCatalogSnapshot
  let resolveFirst!: (value: Result) => void
  let resolveSecond!: (value: Result) => void
  let resolveThird!: (value: Result) => void
  const catalog = vi.fn()
    .mockImplementationOnce(() => new Promise<Result>((resolve) => { resolveFirst = resolve }))
    .mockImplementationOnce(() => new Promise<Result>((resolve) => { resolveSecond = resolve }))
    .mockImplementationOnce(() => new Promise<Result>((resolve) => { resolveThird = resolve }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog()
  await nextTick()
  expect(element.querySelector('[data-testid="catalog-loading"]')?.textContent).toContain('正在加载市场内容')
  expect(element.querySelector('.n-spin-body')).not.toBeNull()
  expect(element.querySelector('.n-empty')).toBeNull()
  expect(catalog).toHaveBeenNthCalledWith(1, false)

  resolveFirst(snapshotOf([], { error: 'EXTENSION_CATALOG_UNAVAILABLE', stale: true, cachedAt: null }))
  await vi.waitFor(() => expect(element.querySelector('[data-testid="catalog-load-error"]')).not.toBeNull())
  expect(element.querySelector('[data-testid="catalog-loading"]')).toBeNull()
  expect(element.querySelector('.n-empty')).toBeNull()
  expect(element.querySelector('[data-testid="catalog-refresh-warning"]')).toBeNull()
  expect(element.querySelector('[data-testid="catalog-enable-mirrors"]')).toBeNull()

  // Retrying without a cache keeps the failure actions in place with a busy button instead of flashing the empty placeholder.
  element.querySelector<HTMLElement>('[data-testid="catalog-retry"]')!.click()
  await nextTick()
  expect(catalog).toHaveBeenNthCalledWith(2, true)
  expect(element.querySelector('[data-testid="catalog-load-error"]')).not.toBeNull()
  expect(element.querySelector('[data-testid="catalog-loading"]')).toBeNull()
  expect(element.querySelector('.n-empty')).toBeNull()

  resolveSecond(snapshotOf([listing('tests.loaded')], { cachedAt: null }))
  await vi.waitFor(() => expect(element.querySelector('[data-catalog-id="tests.loaded"]')).not.toBeNull())
  expect(element.querySelector('[data-testid="catalog-load-error"]')).toBeNull()
  expect(element.querySelector('.n-empty')).toBeNull()

  // Refreshing a loaded catalog keeps existing cards visible instead of reverting to the full-area spinner.
  const refreshButton = () => Array.from(element.querySelectorAll('button')).find(button => button.textContent?.includes('刷新'))!
  refreshButton().click()
  await nextTick()
  expect(catalog).toHaveBeenNthCalledWith(3, true)
  expect(element.querySelector('[data-catalog-id="tests.loaded"]')).not.toBeNull()
  expect(element.querySelector('[data-testid="catalog-loading"]')).toBeNull()
  expect(element.querySelector('[data-testid="catalog-refresh-warning"]')).toBeNull()
  resolveThird(snapshotOf([listing('tests.loaded')], { cachedAt: null }))
  await vi.waitFor(() => expect(refreshButton().classList.contains('n-button--loading')).toBe(false))
})

it('reuses a fresh cache without refetching it', async () => {
  const catalog = vi.fn(async () => snapshotOf([listing('tests.cached')]))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog()
  await vi.waitFor(() => expect(element.querySelector('[data-catalog-id="tests.cached"]')).not.toBeNull())
  expect(catalog).toHaveBeenCalledTimes(1)
  expect(catalog).toHaveBeenCalledWith(false)
  expect(element.querySelector('[data-testid="catalog-refresh-warning"]')).toBeNull()
})

it('shows expired cached entries immediately and refreshes them in the background', async () => {
  let resolveRefresh!: (value: ExtensionCatalogSnapshot) => void
  const catalog = vi.fn()
    .mockResolvedValueOnce(snapshotOf([listing('tests.old')], { stale: true }))
    .mockImplementationOnce(() => new Promise<ExtensionCatalogSnapshot>((resolve) => { resolveRefresh = resolve }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog()
  await vi.waitFor(() => expect(element.querySelector('[data-catalog-id="tests.old"]')).not.toBeNull())
  expect(catalog.mock.calls.map(call => call[0])).toEqual([false, true])
  expect(element.querySelector('[data-testid="catalog-loading"]')).toBeNull()
  expect(element.querySelector('[data-testid="catalog-refresh-warning"]')).toBeNull()

  resolveRefresh(snapshotOf([listing('tests.fresh')]))
  await vi.waitFor(() => expect(element.querySelector('[data-catalog-id="tests.fresh"]')).not.toBeNull())
  expect(element.querySelector('[data-catalog-id="tests.old"]')).toBeNull()
})

it('keeps cached cards and shows only a light hint when a refresh fails on a stale cached catalog', async () => {
  const catalog = vi.fn()
    .mockResolvedValueOnce(snapshotOf([listing('tests.cached')], { stale: true }))
    .mockResolvedValueOnce(snapshotOf([listing('tests.cached')], { stale: true, error: 'EXTENSION_CATALOG_UNAVAILABLE' }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog()
  await vi.waitFor(() => expect(element.querySelector('[data-testid="catalog-refresh-warning"]')).not.toBeNull())
  expect(element.querySelector('[data-testid="catalog-refresh-warning"]')?.textContent).toContain('暂时无法刷新市场，当前显示上次加载的内容。')
  expect(element.querySelector('[data-catalog-id="tests.cached"]')).not.toBeNull()
  expect(element.querySelector('[data-testid="catalog-load-error"]')).toBeNull()
  expect(element.querySelector('[data-testid="catalog-loading"]')).toBeNull()

  // A rejected forced refresh of cached entries also keeps the cards and marks the snapshot stale.
  catalog.mockRejectedValueOnce(new Error('network down'))
  const refreshButton = Array.from(element.querySelectorAll('button')).find(button => button.textContent?.includes('刷新'))!
  refreshButton.click()
  await vi.waitFor(() => expect(catalog).toHaveBeenCalledTimes(3))
  await nextTick()
  expect(element.querySelector('[data-catalog-id="tests.cached"]')).not.toBeNull()
  expect(element.querySelector('[data-testid="catalog-refresh-warning"]')).not.toBeNull()
})

it('navigates to network settings with target proxy.downloadsEnabled and still shows bundled plugins on a no-cache failure', async () => {
  const manifest = extensionManifestSchema.parse({ schemaVersion: 1, id: 'tests.office', name: 'Office DOCX', version: '0.1.1', apiVersion: 4, engines: { lexora: '>=0.9.0' }, permissions: {}, contributes: {} })
  const bundled = { manifest, repository: 'https://github.com/QAyong/XTLaw', artifact: { kind: 'bundled' as const, file: 'office.lexora-extension', sha256: 'a'.repeat(64), size: 100 }, compatible: true, incompatibility: null }
  const catalog = vi.fn(async () => snapshotOf([bundled], { cachedAt: null, stale: true, error: 'EXTENSION_CATALOG_UNAVAILABLE' }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element, router } = mountCatalog()
  await vi.waitFor(() => expect(element.querySelector('[data-testid="catalog-load-error"]')).not.toBeNull())
  expect(element.querySelector('[data-catalog-id="tests.office"]')).not.toBeNull()

  element.querySelector<HTMLElement>('[data-testid="catalog-network-settings"]')!.click()
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(DESKTOP_ROUTE_NAMES.settingsProxy))
  expect(router.currentRoute.value.query).toEqual({ target: 'proxy.downloadsEnabled' })
  expect(router.resolve(desktopRouteLocations.settings('proxy')).name).toBe(DESKTOP_ROUTE_NAMES.settingsProxy)
})

it('offers to turn on mirror acceleration and retries once enabled, and reports a failed settings save', async () => {
  const mirrorsEnabled = shallowRef(false)
  const updateSettings = vi.fn()
    .mockResolvedValueOnce(false)
    .mockImplementationOnce(async () => {
      mirrorsEnabled.value = true
      return true
    })
  const catalog = vi.fn()
    .mockResolvedValueOnce(snapshotOf([], { cachedAt: null, stale: true, error: 'EXTENSION_CATALOG_UNAVAILABLE' }))
    .mockResolvedValueOnce(snapshotOf([listing('tests.online')]))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog({}, { getDownloads: () => ({ enabled: mirrorsEnabled.value, proxies: [{ enabled: true }] }), updateSettings })
  await vi.waitFor(() => expect(element.querySelector('[data-testid="catalog-enable-mirrors"]')).not.toBeNull())
  expect(element.querySelector('[data-testid="catalog-load-error"]')?.textContent).toContain('当前未启用镜像加速，开启后可尝试通过镜像站获取市场内容。')
  expect(element.querySelector('[data-testid="catalog-enable-mirrors"]')?.textContent).toContain('开启镜像加速并重试')

  element.querySelector<HTMLElement>('[data-testid="catalog-enable-mirrors"]')!.click()
  await vi.waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1))
  expect(updateSettings).toHaveBeenNthCalledWith(1, { downloads: { enabled: true } })
  await vi.waitFor(() => expect(element.querySelector('[data-testid="catalog-load-error"] [role="alert"]')).not.toBeNull())
  expect(catalog).toHaveBeenCalledTimes(1)

  element.querySelector<HTMLElement>('[data-testid="catalog-enable-mirrors"]')!.click()
  await vi.waitFor(() => expect(element.querySelector('[data-catalog-id="tests.online"]')).not.toBeNull())
  expect(updateSettings).toHaveBeenCalledTimes(2)
  expect(mirrorsEnabled.value).toBe(true)
  expect(catalog.mock.calls.map(call => call[0])).toEqual([false, true])
  expect(element.querySelector('[data-testid="catalog-load-error"]')).toBeNull()
})

it('does not offer a master-switch-only button when no mirror in the list is enabled', async () => {
  const catalog = vi.fn(async () => snapshotOf([], { cachedAt: null, stale: true, error: 'EXTENSION_CATALOG_UNAVAILABLE' }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog({}, { getDownloads: () => ({ enabled: false, proxies: [{ enabled: false }, { enabled: false }] }) })
  await vi.waitFor(() => expect(element.querySelector('[data-testid="catalog-load-error"]')).not.toBeNull())
  expect(element.querySelector('[data-testid="catalog-enable-mirrors"]')).toBeNull()
  expect(element.querySelector('[data-testid="catalog-retry"]')).not.toBeNull()
  expect(element.querySelector('[data-testid="catalog-network-settings"]')).not.toBeNull()

  // Even with an empty mirror list there is nothing for the master switch alone to turn on.
  const emptyMirrorsCatalog = vi.fn(async () => snapshotOf([], { cachedAt: null, stale: true, error: 'EXTENSION_CATALOG_UNAVAILABLE' }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog: emptyMirrorsCatalog } }, language: shallowRef('zh-CN') })
  const second = mountCatalog({}, { getDownloads: () => ({ enabled: false, proxies: [] }) })
  await vi.waitFor(() => expect(second.element.querySelector('[data-testid="catalog-load-error"]')).not.toBeNull())
  expect(second.element.querySelector('[data-testid="catalog-enable-mirrors"]')).toBeNull()
})

it('keeps packs failure prompts separate and never hides working plugins', async () => {
  const catalog = vi.fn(async () => snapshotOf([listing('tests.plugin')], { packsStale: true }))
  context.read = () => ({ state: { installed: shallowRef([]), unavailable: shallowRef([]), api: { catalog } }, language: shallowRef('zh-CN') })
  const { element } = mountCatalog()
  await vi.waitFor(() => expect(element.querySelector('[data-testid="catalog-packs-warning"]')).not.toBeNull())
  expect(element.querySelector('[data-testid="catalog-packs-warning"]')?.textContent).toContain('能力包列表')
  expect(element.querySelector('[data-testid="catalog-refresh-warning"]')).toBeNull()
  expect(element.querySelector('[data-testid="catalog-load-error"]')).toBeNull()
  const card = element.querySelector('[data-catalog-id="tests.plugin"]')!
  expect(card).not.toBeNull()
  expect(card.querySelector('button')?.textContent).toContain('安装')
})

it('keeps the confirmed catalog notices free of direct-connection and proxy wording in both languages', () => {
  const zh = extensionLabels('zh-CN')
  const en = extensionLabels('en-US')
  const keys = ['catalogLoading', 'catalogLoadFailedHint', 'catalogLoadFailedMirrorsOffHint', 'enableMirrorsRetry', 'catalogRefreshFailedHint'] as const
  for (const key of keys) {
    expect(zh[key]).not.toMatch(/代理|直连/)
    expect(en[key]).not.toMatch(/proxy|direct connection/i)
  }
})
