// @vitest-environment jsdom
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import DesktopSpaceArchivePanel from '../DesktopSpaceArchivePanel.vue'

const cleanups: (() => void)[] = []
beforeEach(() => {
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true }))
})
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

function space(id: string, archivedAt: string | null = '2026-11-02T00:00:00Z', overrides: Partial<LocalSpace> = {}): LocalSpace {
  return { id, name: `空间 ${id}`, revokedAt: null, icon: 'folder', iconColor: 'default', activeRunCount: 0, additionalDirectories: [], primaryDirectory: null, memoryScope: 'space_only', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', archivedAt, ...overrides }
}

async function mount(spaces: readonly LocalSpace[], options: { language?: 'zh-CN' | 'en-US', restoreSpace?: (spaceId: string) => Promise<boolean> } = {}) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(DesktopSpaceArchivePanel, { spaces, language: options.language ?? 'zh-CN', restoreSpace: options.restoreSpace ?? vi.fn() }) })
  app.mount(root)
  cleanups.push(() => app.unmount())
  await nextTick()
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find(item => (item.getAttribute('aria-label') || item.textContent?.trim()) === label)!
  return { root, button }
}

it('lists only archived non-revoked spaces with newest archive date first and shows an empty state otherwise', async () => {
  const older = space('older', '2026-11-01T00:00:00Z')
  const newer = space('newer', '2026-11-03T00:00:00Z', { primaryDirectory: { id: 'dir-1', root: '/tmp/newer', canonicalRoot: '/tmp/newer', accessGrantedAt: '2026-11-01T00:00:00Z', createdAt: '2026-11-01T00:00:00Z', resourcesTrustedAt: '2026-11-01T00:00:00Z', revokedAt: null, revision: 1, spaceId: 'newer', updatedAt: '2026-11-01T00:00:00Z' } })
  const f = await mount([
    older,
    space('active', null),
    space('revoked', '2026-11-02T00:00:00Z', { revokedAt: '2026-11-04T00:00:00Z' }),
    newer,
  ])
  const ids = [...f.root.querySelectorAll('[data-archived-space-id]')].map(row => row.getAttribute('data-archived-space-id'))
  expect(ids).toEqual(['newer', 'older'])
  expect(f.root.textContent).toContain('/tmp/newer')
  expect(f.button('恢复空间')).toBeDefined()

  const empty = await mount([space('active', null)], { language: 'en-US' })
  expect(empty.root.textContent).toContain('No archived spaces')
  expect(empty.root.querySelectorAll('[data-archived-space-id]')).toHaveLength(0)
})

it('restores through the provided callback only on click and reflects success or failure immediately', async () => {
  const spaces = reactive([space('a'), space('b')])
  const restoreSpace = vi.fn(async (id: string) => {
    if (id !== 'a')
      return false
    spaces[0] = space(id, null)
    return true
  })
  const f = await mount(spaces, { restoreSpace })
  const rows = () => [...f.root.querySelectorAll('[data-archived-space-id]')].map(row => row.getAttribute('data-archived-space-id'))
  expect(f.root.querySelectorAll('[data-archived-space-id] button')).toHaveLength(2)
  f.root.querySelector<HTMLButtonElement>('[data-archived-space-id="a"] button')!.click()
  await vi.waitFor(() => expect(rows()).toEqual(['b']))
  expect(restoreSpace).toHaveBeenNthCalledWith(1, 'a')

  f.root.querySelector<HTMLButtonElement>('[data-archived-space-id="b"] button')!.click()
  await vi.waitFor(() => expect(f.root.querySelector('.n-alert')).not.toBeNull())
  expect(rows()).toEqual(['b'])
  expect(restoreSpace).toHaveBeenNthCalledWith(2, 'b')
})
