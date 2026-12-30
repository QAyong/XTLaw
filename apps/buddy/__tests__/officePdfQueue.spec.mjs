import { afterEach, expect, it, vi } from 'vitest'
import { queueThumbnail, trackDocumentScroll } from '../extensions/office-pdf/lexora-build/shims/thumbnail-queue.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('serializes thumbnail work, skips disposed pages and recovers from a failed render', async () => {
  vi.useFakeTimers()
  const order = []
  const first = queueThumbnail(() => false, async () => {
    order.push('start')
    await new Promise(resolve => setTimeout(resolve, 50))
    order.push('end')
    throw new Error('failed')
  })
  const failed = expect(first).rejects.toThrow('failed')
  const cancelled = queueThumbnail(() => true, async () => order.push('cancelled'))
  const last = queueThumbnail(() => false, async () => order.push('last'))
  await vi.advanceTimersByTimeAsync(350)
  expect(order).toEqual(['start'])
  await vi.advanceTimersByTimeAsync(50)
  await Promise.all([failed, cancelled, last])
  expect(order).toEqual(['start', 'end', 'last'])
})

it('waits until the document stops scrolling and removes its listener on abort', async () => {
  vi.useFakeTimers()
  class ScrollElement extends EventTarget {
    classList = { contains: name => name === 'pdf-scroll' }
  }
  const target = new ScrollElement()
  vi.stubGlobal('document', target)
  vi.stubGlobal('Element', ScrollElement)
  const controller = new AbortController()
  trackDocumentScroll(controller.signal)
  const render = vi.fn()
  const done = queueThumbnail(() => false, render)
  await vi.advanceTimersByTimeAsync(250)
  target.dispatchEvent(new Event('scroll'))
  await vi.advanceTimersByTimeAsync(200)
  controller.abort()
  target.dispatchEvent(new Event('scroll'))
  expect(render).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(100)
  expect(render).toHaveBeenCalledOnce()
  await done
})
