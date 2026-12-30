// @vitest-environment jsdom
import type { DesktopBrowserApi } from '@buddy-electron/shared/desktopApi'
import type { DesktopBrowserGuestSurfaceHost } from '../browserGuestSurface'
import type { SurfaceLayout, SurfaceLayoutOptions } from '@/shared/ui/surfaces/surfaceLayout'
import { expect, it, vi } from 'vitest'
import { createApp, h, shallowRef } from 'vue'
import { hiddenSurfaceGeometry } from '@/shared/ui/surfaces/surfaceLayout'
import { SurfaceLayoutController } from '@/workbench/browser/surfaces/SurfaceLayoutController'
import { BrowserGuestCatalog } from '../BrowserGuestCatalog'
import DesktopBrowserGuestHost from '../DesktopBrowserGuestHost.vue'

it('measures and occludes only the owning document, retaining the new anchor after a late hide', async () => {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const child = frame.contentDocument!
  const childWindow = child.defaultView!
  Object.defineProperty(childWindow, 'innerWidth', { value: 320 })
  const resizeObserver = class { observe() {}; unobserve() {}; disconnect() {} }
  vi.stubGlobal('ResizeObserver', resizeObserver)
  Object.defineProperty(childWindow, 'ResizeObserver', { value: resizeObserver })
  const layout = new SurfaceLayoutController()
  const api = {
    acquirePresentation: async () => 'token',
    listDetachedSessions: async () => [],
    onPresentationLocationsChanged: () => () => {},
    listGuests: async () => ['one', 'two'].map(sessionId => ({ sessionId, pageId: sessionId, partition: 'fixture' })),
    onGuestsChanged: () => () => {},
    present: vi.fn<DesktopBrowserApi['present']>().mockResolvedValue(null),
  }
  const catalog = new BrowserGuestCatalog(api)
  const host = shallowRef<DesktopBrowserGuestSurfaceHost | null>(null)
  const root = document.createElement('div')
  document.body.append(root)
  const anchor = (doc: Document, pageId: string) => {
    const element = doc.createElement('div')
    doc.body.append(element)
    element.getBoundingClientRect = () => new DOMRect(40, 80, 400, 250)
    return { pageId, element, onPresented: vi.fn() }
  }
  const one = anchor(document, 'one')
  const old = anchor(document, 'two')
  const two = anchor(child, 'two')
  two.element.dataset.browserContextWindow = 'group'
  const app = createApp({ render: () => h(DesktopBrowserGuestHost, { ref: host, api: api as unknown as DesktopBrowserApi, layout, catalog }) })
  const latest = (sessionId: string) => api.present.mock.calls.map(([input]) => input).findLast(input => input.sessionId === sessionId && !input.previewOnly)
  layout.start()
  app.mount(root)
  try {
    host.value!.show('two', old)
    await vi.waitFor(() => expect(old.onPresented).toHaveBeenCalled())
    host.value!.show('two', two)
    host.value!.show('one', one)
    host.value!.hide('two', old)
    await vi.waitFor(() => expect(latest('two')).toMatchObject({ nativeName: 'group', visible: true, clip: { x: 40, width: 280 }, bounds: { width: 400 } }))
    expect(latest('one')).toMatchObject({ visible: true, clip: { width: 400 } })
    const overlay = child.createElement('div')
    overlay.setAttribute('role', 'menu')
    overlay.getBoundingClientRect = () => new DOMRect(50, 90, 100, 40)
    child.body.append(overlay)
    await vi.waitFor(() => expect(latest('two')).toMatchObject({ nativeName: 'group', visible: false, occluded: true }))
    expect(latest('one')?.visible).toBe(true)
    overlay.remove()
    await vi.waitFor(() => expect(latest('two')?.visible).toBe(true))
    host.value!.hide('two', two)
    host.value!.show('two', old)
    await vi.waitFor(() => expect(latest('two')).toMatchObject({ nativeName: undefined, visible: true, clip: { width: 400 } }))
  }
  finally {
    app.unmount()
    catalog.dispose()
    layout.dispose()
    frame.remove()
    root.remove()
    old.element.remove()
    one.element.remove()
    vi.unstubAllGlobals()
  }
})

function mountGuest() {
  let detached: string[] = []
  let changed!: () => void
  const api = {
    acquirePresentation: async () => 'generation',
    listDetachedSessions: vi.fn(async () => detached),
    onPresentationLocationsChanged(listener: () => void) {
      changed = listener
      return () => {}
    },
    listGuests: async () => [{ sessionId: 'session', partition: 'storage', pageId: 'page' }],
    onGuestsChanged: () => () => {},
    present: vi.fn<DesktopBrowserApi['present']>().mockResolvedValue(null),
  }
  const host = shallowRef<DesktopBrowserGuestSurfaceHost | null>(null)
  const catalog = new BrowserGuestCatalog(api)
  const bounds = { x: 100, y: 200, width: 320, height: 280 }
  const geometry = { bounds, clip: bounds, visible: true, width: bounds.width, height: bounds.height }
  let lease: SurfaceLayoutOptions | undefined
  const layout: SurfaceLayout = {
    attach(_, options) {
      lease = options
      return {
        update(next) { lease = next },
        dispose() { lease = undefined },
      }
    },
    invalidate() { lease?.onLayout?.(lease.visible ? geometry : hiddenSurfaceGeometry) },
  }
  const app = createApp({ render: () => h(DesktopBrowserGuestHost, { ref: host, api: api as unknown as DesktopBrowserApi, layout, catalog }) })
  app.mount(document.createElement('div'))
  const onPresented = vi.fn()
  const element = document.createElement('div')
  host.value!.show('session', { pageId: 'page', element, onPresented })
  return {
    api,
    host,
    element,
    onPresented,
    bounds,
    layout,
    setDetached(ids: string[]) { detached = ids },
    changed: () => changed(),
    dispose() {
      app.unmount()
      catalog.dispose()
    },
  }
}

it('does not present a detached guest and refreshes identical main bounds after the window closes', async () => {
  const { api, host, onPresented, bounds, changed, setDetached, dispose } = mountGuest()
  try {
    await vi.waitFor(() => expect(onPresented).toHaveBeenCalledOnce())
    const first = api.present.mock.lastCall![0]
    setDetached(['session'])
    changed()
    await vi.waitFor(() => expect(host.value!.presentations!.location('session')).toBe('window'))
    api.present.mockClear()
    host.value!.layout!()
    expect(api.present).not.toHaveBeenCalled()
    setDetached([])
    changed()
    await vi.waitFor(() => expect(onPresented).toHaveBeenCalledTimes(2))
    expect(api.present.mock.lastCall![0]).toEqual({ ...first, revision: expect.any(Number) })
    expect(api.present.mock.lastCall![0].revision!).toBeGreaterThan(first.revision!)
    expect(first).toMatchObject({ pageId: 'page', sessionId: 'session', bounds, visible: true })
    api.listDetachedSessions.mockRejectedValueOnce(new Error('unavailable'))
    changed()
    await vi.waitFor(() => expect(api.present.mock.lastCall![0].visible).toBe(false))
  }
  finally {
    dispose()
  }
})

it('paints one preview before hiding at the latest drag bounds and retains it through restore', async () => {
  const { api, element, onPresented, bounds, layout, dispose } = mountGuest()
  const overlay = document.createElement('div')
  overlay.dataset.browserOccluder = ''
  overlay.getBoundingClientRect = () => new DOMRect(100, 200, 50, 50)
  const original = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode')
  const decode = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: decode })
  try {
    await vi.waitFor(() => expect(onPresented).toHaveBeenCalledOnce())
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    const present = api.present.mockClear()
    present.mockImplementation(async input => input.previewOnly ? 'data:image/png;base64,AA==' : null)
    document.body.append(overlay)
    layout.invalidate()
    bounds.width += 20
    layout.invalidate()
    await vi.advanceTimersByTimeAsync(0)
    expect(element.querySelector('img')).toBeTruthy()
    expect(decode).toHaveBeenCalledOnce()
    vi.advanceTimersToNextFrame()
    expect(present).toHaveBeenCalledOnce()
    expect(present.mock.calls[0]![0].previewOnly).toBe(true)
    vi.advanceTimersToNextFrame()
    await vi.advanceTimersByTimeAsync(0)
    expect(present.mock.lastCall![0]).toMatchObject({ visible: false, occluded: true, bounds: { width: 340 } })
    expect(present.mock.lastCall![0].previewOnly).toBeUndefined()
    expect(present.mock.lastCall![0].revision!).toBeGreaterThan(present.mock.calls[0]![0].revision!)
    overlay.remove()
    layout.invalidate()
    await vi.advanceTimersByTimeAsync(0)
    expect(present.mock.lastCall![0].visible).toBe(true)
    expect(element.querySelector('img')).toBeTruthy()
    vi.advanceTimersToNextFrame()
    vi.advanceTimersToNextFrame()
    await vi.advanceTimersByTimeAsync(0)
    expect(element.querySelector('img')).toBeNull()

    // Release before the pending hide runs. It must not hide the live page later.
    document.body.append(overlay)
    layout.invalidate()
    await vi.advanceTimersByTimeAsync(0)
    overlay.remove()
    layout.invalidate()
    await vi.advanceTimersByTimeAsync(100)
    expect(present.mock.calls.filter(([input]) => input.occluded && !input.previewOnly)).toHaveLength(1)
    expect(element.querySelector('img')).toBeNull()
  }
  finally {
    dispose()
    overlay.remove()
    vi.useRealTimers()
    if (original)
      Object.defineProperty(HTMLImageElement.prototype, 'decode', original)
    else
      Reflect.deleteProperty(HTMLImageElement.prototype, 'decode')
  }
})
