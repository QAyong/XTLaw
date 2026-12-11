// @vitest-environment jsdom
import type { MediaReadingPosition } from '../DesktopMediaPreview.vue'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopMediaPreview from '../DesktopMediaPreview.vue'

vi.mock('@/shared/ui/desktopUiContext', () => ({ useDesktopUi: () => ({ isDark: false }) }))
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mountMedia(src = 'lexora-artifact://media/first?v=1', position?: MediaReadingPosition, onPosition?: (value: MediaReadingPosition) => void) {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const source = shallowRef(src)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(() => h(DesktopMediaPreview, { kind: 'video', src: source.value, name: 'clip.mp4', language: 'zh-CN', position, onPosition }))
  app.mount(root)
  let mounted = true
  const stop = () => {
    if (mounted)
      app.unmount()
    mounted = false
    root.remove()
  }
  cleanups.push(stop)
  return { root, source, stop, fail: () => root.querySelector('video')!.dispatchEvent(new Event('error')) }
}

it('retries a media playback failure with a new player URL', async () => {
  const f = mountMedia()
  const before = f.root.querySelector('video')!
  f.fail()
  await nextTick()
  expect(f.root.querySelector('[role="alert"]')?.textContent).toContain('无法播放此文件')
  f.root.querySelector('button')!.click()
  await nextTick()
  const current = f.root.querySelector('video')!
  expect(current.src).not.toBe(before.src)
  expect(f.root.querySelector('[role="alert"]')).toBeNull()
  current.dispatchEvent(new Event('loadedmetadata'))
  await nextTick()
  expect(f.root.querySelector('[role="status"]')).toBeNull()
  expect(current.style.display).not.toBe('none')
})

it('restores the previous playback time and controls on a new presentation without starting playback', () => {
  let position: MediaReadingPosition | undefined
  const a = mountMedia(undefined, undefined, value => position = value)
  const player = a.root.querySelector('video')!
  player.dispatchEvent(new Event('loadedmetadata'))
  player.currentTime = 17.25
  player.playbackRate = 1.5
  player.volume = 0.3
  player.muted = true
  a.stop()
  expect(position).toEqual({ time: 17.25, rate: 1.5, muted: true, volume: 0.3 })
  const b = mountMedia(undefined, position)
  const restored = b.root.querySelector('video')!
  restored.dispatchEvent(new Event('loadedmetadata'))
  expect([restored.currentTime, restored.playbackRate, restored.volume, restored.muted, restored.paused]).toEqual([17.25, 1.5, 0.3, true, true])
})
