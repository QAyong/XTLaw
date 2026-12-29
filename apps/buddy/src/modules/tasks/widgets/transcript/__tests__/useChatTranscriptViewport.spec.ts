// @vitest-environment jsdom
import type { Ref } from 'vue'
import type { ChatTranscriptDisplayRow } from '../../../model/transcript/chatMessageTime'
import type { ChatMessageScrollAnchor, ChatMessageScrollMetrics } from '../chatMessageViewport'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, onScopeDispose, shallowRef, watch } from 'vue'
import { readChatTranscriptEstimateLayout } from '../chatTranscriptEstimates'
import { useChatTranscriptViewport } from '../useChatTranscriptViewport'

interface Rect {
  width: number
  height: number
}

interface GeometryOptions {
  count: number
  paddingStart: number
  paddingEnd: number
  scrollPaddingStart: number
  getScrollElement: () => HTMLElement
  getItemKey: (index: number) => string
  measureElement: (element: HTMLElement, entry: undefined, instance: GeometryVirtualizer) => number
  scrollToFn: (offset: number, options: { adjustments?: number }, instance: GeometryVirtualizer) => void
  observeElementRect: (instance: GeometryVirtualizer, callback: (rect: Rect) => void) => () => void
  observeElementOffset: (instance: GeometryVirtualizer, callback: (offset: number, isScrolling: boolean) => void) => unknown
}

const geometry = { rowHeight: 100, nextRowHeight: 100 }
const rectListeners = new Set<(rect: Rect) => void>()
const frames = new Map<number, FrameRequestCallback>()
const cleanups: (() => void)[] = []
let frameId = 0
let currentVirtualizer: GeometryVirtualizer

class GeometryVirtualizer {
  readonly itemSizeCache = new Map<string, number>()
  readonly elementsCache = new Map<string, HTMLElement>()
  readonly resized: Array<{ index: number, size: number }> = []
  readonly forwardedOffsets: number[] = []
  readonly timeline: string[] = []
  readonly targetWindow = window
  reportedScrollOffset: number | null = null
  scrollRect = { width: 800, height: 200 }

  constructor(public options: GeometryOptions) {
    for (let index = 0; index < options.count; index++)
      this.itemSizeCache.set(options.getItemKey(index), geometry.rowHeight)
  }

  get scrollElement() {
    return this.options.getScrollElement()
  }

  get scrollOffset() {
    return this.reportedScrollOffset ?? this.scrollElement.scrollTop
  }

  get measurementsCache() {
    return this.getVirtualItems()
  }

  indexFromElement(element: HTMLElement) {
    return Number(element.dataset.index)
  }

  setOptions(options: GeometryOptions) {
    this.options = options
  }

  resizeItem(index: number, size: number) {
    this.resized.push({ index, size })
    this.timeline.push(`resize:${index}`)
    this.itemSizeCache.set(this.options.getItemKey(index), size)
  }

  getVirtualItems() {
    let start = this.options.paddingStart
    return Array.from({ length: this.options.count }, (_, index) => {
      const key = this.options.getItemKey(index)
      const size = this.itemSizeCache.get(key) ?? geometry.rowHeight
      const item = { index, key, start, end: start + size, size, lane: 0 }
      start += size
      return item
    })
  }

  getTotalSize() {
    let total = this.options.paddingStart + this.options.paddingEnd
    for (let index = 0; index < this.options.count; index++)
      total += this.itemSizeCache.get(this.options.getItemKey(index)) ?? geometry.rowHeight
    return total
  }

  getOffsetForIndex(index: number) {
    let start = this.options.paddingStart
    for (let current = 0; current < index; current++)
      start += this.itemSizeCache.get(this.options.getItemKey(current)) ?? geometry.rowHeight
    return [start - this.options.scrollPaddingStart, 'start'] as const
  }

  cancelScroll() {}

  scrollToIndex(index: number) {
    const element = this.options.getScrollElement()
    this.timeline.push(`index:${index}`)
    element.scrollTop = Math.max(0, Math.min(this.getOffsetForIndex(index)[0], element.scrollHeight - element.clientHeight))
  }

  scrollToOffset(offset: number) {
    this.timeline.push(`offset:${offset}`)
    this.scrollElement.scrollTop = offset
  }

  scrollToEnd() {
    const element = this.options.getScrollElement()
    this.timeline.push('end')
    element.scrollTop = this.getTotalSize() - element.clientHeight
  }

  measure() {
    geometry.rowHeight = geometry.nextRowHeight
    this.itemSizeCache.clear()
  }
}

vi.mock('@tanstack/vue-virtual', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/vue-virtual')>()
  return {
    ...actual,
    observeElementRect: (_instance: GeometryVirtualizer, callback: (rect: Rect) => void) => {
      rectListeners.add(callback)
      callback({ width: 800, height: 200 })
      return () => rectListeners.delete(callback)
    },
    useVirtualizer: (options: Readonly<Ref<GeometryOptions>>) => {
      const instance = new GeometryVirtualizer(options.value)
      currentVirtualizer = instance
      watch(options, value => instance.setOptions(value), { flush: 'sync' })
      const stopRect = options.value.observeElementRect(instance, rect => instance.scrollRect = rect)
      const stopOffset = options.value.observeElementOffset(instance, (offset) => {
        instance.reportedScrollOffset = offset
        instance.forwardedOffsets.push(offset)
      })
      onScopeDispose(() => {
        stopRect()
        if (typeof stopOffset === 'function')
          stopOffset()
      })
      return shallowRef(instance)
    },
  }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  geometry.rowHeight = 100
  geometry.nextRowHeight = 100
  rectListeners.clear()
  frames.clear()
  frameId = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})

afterEach(() => {
  cleanups.splice(0).reverse().forEach(cleanup => cleanup())
  vi.unstubAllGlobals()
  vi.useRealTimers()
  frames.clear()
  rectListeners.clear()
})

function runFrame() {
  const pending = [...frames.values()]
  frames.clear()
  pending.forEach(callback => callback(0))
}

function stubVisibility() {
  let visibility: DocumentVisibilityState = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  cleanups.push(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  })
  return (next: DocumentVisibilityState) => {
    visibility = next
  }
}

function positioningCalls(instance: GeometryVirtualizer) {
  return instance.timeline.filter(entry => entry === 'end' || entry.startsWith('index:') || entry.startsWith('offset:'))
}

async function mountViewport(options: { following?: () => boolean } = {}) {
  const host = document.createElement('div')
  const mountPoint = document.createElement('div')
  const scrollport = document.createElement('div')
  scrollport.className = 'buddy-chat-transcript-viewport__scrollport'
  const content = document.createElement('div')
  scrollport.append(content)
  host.append(mountPoint, scrollport)
  document.body.append(host)
  const rows = shallowRef<ChatTranscriptDisplayRow[]>(Array.from({ length: 10 }, (_, index) => ({
    kind: 'message',
    key: `row-${index}`,
    turnOutputs: null,
    message: {
      id: `message-${index}`,
      role: 'user',
      attachments: [],
      branchId: 'branch-test',
      content: { text: `Message ${index}` },
      conversationId: 'conversation-test',
      createdAt: '2026-09-08T00:00:00.000Z',
      runId: null,
    },
  })))
  let clientHeight = 200
  Object.defineProperties(scrollport, {
    clientHeight: { configurable: true, get: () => clientHeight },
    scrollHeight: { get: () => currentVirtualizer.getTotalSize() },
  })
  scrollport.scrollTop = 234
  let viewport!: ReturnType<typeof useChatTranscriptViewport>
  const observations: ChatMessageScrollMetrics[] = []
  const onSuspend = vi.fn()
  const app = createApp({
    setup() {
      viewport = useChatTranscriptViewport(shallowRef(host), shallowRef(content), {
        rows: () => rows.value,
        hasTail: () => false,
        hasOlderMessages: () => false,
        following: () => options.following?.() ?? false,
        editingMessageId: () => null,
      }, {
        onActiveMessageChange: () => {},
        onContentResize: metrics => observations.push(metrics),
        onReaderScrollIntent: () => {},
        onScroll: metrics => observations.push(metrics),
        onSuspend,
      })
      return () => null
    },
  })
  app.mount(mountPoint)
  cleanups.push(() => {
    app.unmount()
    host.remove()
  })
  await nextTick()
  return {
    handle: viewport.handle,
    syncRowHeight: viewport.syncRowHeight,
    scrollport,
    content,
    rows,
    instance: currentVirtualizer,
    observations,
    onSuspend,
    setClientHeight(value: number) {
      clientHeight = value
    },
    report() {
      viewport.handleScroll()
      runFrame()
    },
    measured(index: number, readHeight: () => number = () => geometry.rowHeight) {
      const element = document.createElement('div')
      content.append(element)
      Object.defineProperties(element, {
        offsetHeight: { configurable: true, get: readHeight },
        offsetParent: { configurable: true, get: () => content },
      })
      currentVirtualizer.elementsCache.set(`row-${index}`, element)
      return element
    },
    resize(width = 700, height = 200) {
      rectListeners.forEach(listener => listener({ width, height }))
    },
  }
}

it.each([['1.64', 22.96], ['24px', 24]] as const)('estimates Markdown line height for %s', (leading, expected) => {
  const element = document.createElement('div')
  element.style.setProperty('--buddy-chat-final-font-size', '14px')
  element.style.setProperty('--buddy-chat-final-line-height', leading)
  expect(readChatTranscriptEstimateLayout(element, 800).lineHeight).toBeCloseTo(expected)
})

it('does not interpret a hidden viewport as a measured empty transcript', async () => {
  const fixture = await mountViewport()
  const measured = fixture.handle.readScrollMetrics()
  Object.defineProperty(fixture.scrollport, 'clientHeight', { configurable: true, value: 0 })
  expect(fixture.handle.readScrollMetrics()).toBeNull()
  expect(fixture.handle.captureScrollAnchor()).toBeNull()
  Object.defineProperty(fixture.scrollport, 'clientHeight', { configurable: true, value: 200 })
  expect(fixture.handle.readScrollMetrics()).toEqual(measured)
})

it('retires an equal-size restoration without a size-cache entry and does not replay it after index changes', async () => {
  const fixture = await mountViewport()
  fixture.instance.itemSizeCache.clear()
  fixture.measured(2)
  fixture.handle.restoreScrollAnchor({ rowKey: 'row-2', rowSize: 100, messageId: 'message-2', messageOffsetTop: -10, metrics: fixture.handle.readScrollMetrics()! })
  fixture.report()
  fixture.scrollport.scrollTop = 534
  expect(fixture.handle.captureScrollAnchor()).toMatchObject({ rowKey: 'row-5', messageOffsetTop: -10 })
  fixture.rows.value = fixture.rows.value.slice(1)
  await nextTick()
  expect(fixture.scrollport.scrollTop).toBe(534)
})

it('retires a short-tail navigation at its reachable boundary', async () => {
  const fixture = await mountViewport()
  fixture.measured(9)
  fixture.handle.scrollToMessage('message-9')
  fixture.report()
  expect(fixture.handle.captureScrollAnchor()).toMatchObject({ rowKey: 'row-8', messageOffsetTop: -16 })
})

it('does not accept a bottom clamp before the remaining tail is measured', async () => {
  const fixture = await mountViewport()
  fixture.measured(8)
  fixture.handle.restoreScrollAnchor({ rowKey: 'row-8', rowSize: 100, messageId: 'message-8', messageOffsetTop: -80, metrics: fixture.handle.readScrollMetrics()! })
  fixture.report()
  expect(fixture.handle.captureScrollAnchor()).toMatchObject({ messageOffsetTop: -80 })
  fixture.measured(9)
  fixture.report()
  expect(fixture.handle.captureScrollAnchor()).toMatchObject({ rowKey: 'row-8', messageOffsetTop: -16 })
})

it('does not publish a transient tail clamp while a reading anchor is still being restored', async () => {
  const fixture = await mountViewport()
  fixture.handle.restoreScrollAnchor({ rowKey: 'row-2', rowSize: 100, messageId: 'message-2', messageOffsetTop: -10, metrics: fixture.handle.readScrollMetrics()! })
  fixture.scrollport.scrollTop = 840
  fixture.report()
  expect(fixture.observations).toEqual([])
  fixture.scrollport.scrollTop = 234
  fixture.measured(2)
  fixture.report()
  expect(fixture.observations).toEqual([{ clientHeight: 200, scrollHeight: 1040, scrollTop: 234 }])
})

it('resumes viewport observations when a pending anchor row is removed', async () => {
  const fixture = await mountViewport()
  fixture.handle.scrollToMessage('message-2')
  fixture.rows.value = fixture.rows.value.filter(row => row.key !== 'row-2')
  await nextTick()
  fixture.report()
  expect(fixture.observations.length).toBeGreaterThan(0)
})

it('normalizes an obsolete reading depth after a completed message shrinks', async () => {
  const fixture = await mountViewport()
  fixture.measured(2)
  fixture.handle.restoreScrollAnchor({ rowKey: 'row-2', rowSize: 600, messageId: 'message-2', messageOffsetTop: -500, metrics: { clientHeight: 200, scrollHeight: 1540, scrollTop: 724 } })
  fixture.report()
  fixture.report()
  expect(fixture.handle.captureScrollAnchor()).toMatchObject({ rowKey: 'row-2', messageOffsetTop: 0 })
  expect(fixture.content.style.height).toBe('1040px')
})

it('normalizes an unreachable reading depth in an execution input and resumes metrics', async () => {
  const fixture = await mountViewport()
  fixture.rows.value = fixture.rows.value.map(row => row.key === 'row-2'
    ? {
        kind: 'execution-input',
        key: row.key,
        input: {
          kind: 'supplement',
          messageId: 'supplement-1',
          text: 'A long supplementary input',
          createdAt: '2026-01-01T00:00:00.000Z',
          state: 'consumed',
          conversationId: 'conversation-test',
          branchId: 'branch-test',
          runId: 'run-test',
          rootRunId: 'run-test',
          buddyId: 'default',
          buddyName: '晓晓',
          task: '',
        },
      }
    : row)
  await nextTick()
  fixture.measured(2)
  fixture.handle.restoreScrollAnchor({ rowKey: 'row-2', rowSize: 600, messageId: '', messageOffsetTop: -500, metrics: { clientHeight: 200, scrollHeight: 1540, scrollTop: 724 } })
  fixture.report()
  fixture.report()
  expect(fixture.handle.captureScrollAnchor()).toMatchObject({ rowKey: 'row-2', messageOffsetTop: 0 })
  expect(fixture.observations.at(-1)).toEqual({ clientHeight: 200, scrollHeight: 1040, scrollTop: 224 })
})

it('does not treat an incomplete streaming render as a completed message shrinking', async () => {
  const fixture = await mountViewport()
  fixture.rows.value = fixture.rows.value.map(row => row.key === 'row-2' ? { ...row, streaming: true } : row)
  await nextTick()
  fixture.measured(2)
  fixture.handle.restoreScrollAnchor({ rowKey: 'row-2', rowSize: 600, messageId: 'message-2', messageOffsetTop: -500, metrics: { clientHeight: 200, scrollHeight: 1540, scrollTop: 724 } })
  fixture.report()
  expect(fixture.handle.captureScrollAnchor()).toMatchObject({ rowKey: 'row-2', messageOffsetTop: -500 })
  expect(fixture.content.style.height).toBe('1540px')
})

type Navigation = 'message' | 'tail' | 'restore'
const expectedTargets = {
  message: { top: 624, rowKey: 'row-6', messageId: 'message-6', offset: 0 },
  tail: { top: 840, rowKey: 'row-8', messageId: 'message-8', offset: -16 },
  restore: { top: 506, rowKey: 'row-5', messageId: 'message-5', offset: 18 },
}

function navigate(fixture: Awaited<ReturnType<typeof mountViewport>>, target: Navigation) {
  if (target === 'message')
    return fixture.handle.scrollToMessage('message-6')
  if (target === 'tail')
    return fixture.handle.scrollToTail()
  const anchor: ChatMessageScrollAnchor = {
    rowKey: 'row-5',
    messageId: 'message-5',
    messageOffsetTop: 18,
    metrics: { clientHeight: 200, scrollHeight: 1040, scrollTop: 506 },
  }
  return fixture.handle.restoreScrollAnchor(anchor)
}

function expectTarget(fixture: Awaited<ReturnType<typeof mountViewport>>, target: Navigation) {
  const expected = expectedTargets[target]
  expect(fixture.scrollport.scrollTop).toBe(expected.top)
  expect(fixture.handle.readScrollMetrics()).toEqual({ clientHeight: 200, scrollHeight: 1040, scrollTop: expected.top })
  expect(fixture.handle.captureScrollAnchor()).toEqual({
    rowKey: expected.rowKey,
    ...(target === 'tail' ? { rowSize: geometry.rowHeight } : {}),
    messageId: expected.messageId,
    messageOffsetTop: expected.offset,
    metrics: { clientHeight: 200, scrollHeight: 1040, scrollTop: expected.top },
  })
}

describe('transcript resize and explicit navigation ordering', () => {
  it('keeps the unrounded scroll target for the next resize until the reader takes over', async () => {
    const f = await mountViewport()
    f.instance.options.scrollToFn(235, {}, f.instance)
    f.scrollport.scrollTop = 235 + 1 / 3
    expect(f.handle.captureScrollAnchor()).toMatchObject({
      messageOffsetTop: -11,
      metrics: { scrollTop: f.scrollport.scrollTop },
    })
    f.scrollport.dispatchEvent(new WheelEvent('wheel'))
    expect(f.handle.captureScrollAnchor()?.messageOffsetTop).toBeCloseTo(-11 - 1 / 3)
  })

  it.each(['reading', 'restoring'])('ignores fractional zoom jitter but compensates a real header change while %s', async (state) => {
    const f = await mountViewport()
    const row = f.measured(2)
    row.dataset.index = '2'
    row.dataset.virtualRowKey = 'row-2'
    row.innerHTML = '<div data-message-id="message-2"><div class="buddy-chat-message__body"></div></div>'
    const body = row.querySelector('.buddy-chat-message__body')!
    function measure(inset: number) {
      body.getBoundingClientRect = () => DOMRect.fromRect({ y: inset })
      f.instance.options.measureElement(row, undefined, f.instance)
    }

    const inset = 43.989013671875
    const jitter = 43.9888916015625
    if (state === 'restoring')
      f.handle.restoreScrollAnchor({ ...f.handle.captureScrollAnchor()!, contentOffsetTop: inset })
    else
      measure(inset)
    measure(jitter)
    expect(f.scrollport.scrollTop).toBe(234)
    measure(inset)
    measure(inset + 32)
    expect(f.scrollport.scrollTop).toBe(266)
    measure(jitter + 32)
    expect(f.scrollport.scrollTop).toBe(266)
    f.report()
    expect(f.observations.at(-1)?.scrollTop).toBe(266)
    expect(f.handle.captureScrollAnchor()?.contentOffsetTop).toBe(jitter + 32)
  })

  it('restores the reading anchor after a resize when no newer navigation supersedes it', async () => {
    const fixture = await mountViewport()
    expect(fixture.handle.captureScrollAnchor()).toMatchObject({ rowKey: 'row-2', messageOffsetTop: -10 })
    geometry.nextRowHeight = 110
    fixture.resize()
    vi.advanceTimersByTime(100)
    fixture.resize(600)
    vi.advanceTimersByTime(149)
    expect(geometry.rowHeight).toBe(100)
    expect(fixture.scrollport.scrollTop).toBe(234)
    vi.advanceTimersByTime(1)
    expect(fixture.scrollport.scrollTop).toBe(234)
    await nextTick()
    expect(fixture.scrollport.scrollTop).toBe(254)
    expect(fixture.handle.captureScrollAnchor()).toMatchObject({
      rowKey: 'row-2',
      messageId: 'message-2',
      messageOffsetTop: -10,
      metrics: { scrollTop: 254, scrollHeight: 1140 },
    })
  })

  describe.each(['before-settle', 'after-settle-before-tick'] as const)('%s', (timing) => {
    it.each(['message', 'tail', 'restore'] as const)('keeps explicit %s positioning instead of returning to the queued resize anchor', async (target) => {
      const fixture = await mountViewport()
      expect(fixture.handle.captureScrollAnchor()).toMatchObject({ rowKey: 'row-2', messageOffsetTop: -10 })
      fixture.resize()
      expect(fixture.scrollport.scrollTop).toBe(234)
      if (timing === 'after-settle-before-tick')
        vi.advanceTimersByTime(150)
      expect(navigate(fixture, target)?.scrollTop).toBe(expectedTargets[target].top)
      expectTarget(fixture, target)
      if (timing === 'before-settle')
        vi.advanceTimersByTime(150)
      await nextTick()
      expectTarget(fixture, target)
      runFrame()
      await nextTick()
      expectTarget(fixture, target)
    })
  })
})

describe('transcript mounted row height reconciliation', () => {
  it('reconciles a stale cached row height via syncRowHeight and skips unchanged rows', async () => {
    const fixture = await mountViewport()
    let rowHeight = 130
    fixture.instance.itemSizeCache.set('row-1', 130)
    fixture.measured(1, () => rowHeight)

    fixture.syncRowHeight('row-1')
    expect(fixture.instance.resized).toEqual([])

    rowHeight = 53
    fixture.syncRowHeight('row-1')
    expect(fixture.instance.resized).toEqual([{ index: 1, size: 53 }])
    expect(fixture.instance.itemSizeCache.get('row-1')).toBe(53)
  })

  it('defers row height reconciliation while the viewport is 0x0 and flushes on same-width recovery', async () => {
    const fixture = await mountViewport()
    // Let initial estimateLayout settle at width=800 so restoring to 800x200 exercises the same-width recovery path.
    vi.advanceTimersByTime(150)
    await nextTick()
    fixture.instance.resized.length = 0

    const rowHeight = 53
    fixture.instance.itemSizeCache.set('row-1', 130)
    fixture.measured(1, () => rowHeight)

    fixture.resize(0, 0)
    fixture.syncRowHeight('row-1')
    expect(fixture.instance.resized).toEqual([])
    expect(fixture.instance.itemSizeCache.get('row-1')).toBe(130)

    fixture.resize(800, 200)
    await nextTick()
    expect(fixture.instance.resized).toEqual([{ index: 1, size: 53 }])
    expect(fixture.instance.itemSizeCache.get('row-1')).toBe(53)
  })

  it('reconciles mismatched mounted rows when document visibility returns to visible without touching accurate rows', async () => {
    const fixture = await mountViewport()
    let visibility: DocumentVisibilityState = 'hidden'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
    try {
      fixture.instance.itemSizeCache.set('row-0', 100)
      fixture.instance.itemSizeCache.set('row-1', 130)
      fixture.measured(0, () => 100)
      fixture.measured(1, () => 53)

      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(fixture.instance.resized).toEqual([])

      visibility = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(fixture.instance.resized).toEqual([{ index: 1, size: 53 }])
      expect(fixture.instance.itemSizeCache.get('row-1')).toBe(53)
    }
    finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    }
  })

  it('reconciles mounted rows left uncached after rebuildLayout', async () => {
    const fixture = await mountViewport()
    fixture.measured(1, () => 53)
    fixture.measured(2, () => 100)
    fixture.resize(700, 200)
    vi.advanceTimersByTime(150)
    await nextTick()
    expect(fixture.instance.resized).toEqual([
      { index: 1, size: 53 },
      { index: 2, size: 100 },
    ])
    expect(fixture.instance.itemSizeCache.get('row-1')).toBe(53)
    expect(fixture.instance.itemSizeCache.get('row-2')).toBe(100)
  })
})

async function flushViewportResume() {
  await nextTick()
  await nextTick()
}

describe('transcript viewport suspend and resume', () => {
  it('keeps bottom following across blur, hidden, zero-size and focus without writing a stale offset before positioning', async () => {
    const setVisibility = stubVisibility()
    const f = await mountViewport({ following: () => true })
    f.scrollport.scrollTop = 840

    window.dispatchEvent(new Event('blur'))
    setVisibility('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    f.setClientHeight(0)
    f.resize(0, 0)
    expect(f.onSuspend).toHaveBeenCalledTimes(1)

    // Browser clamps DOM scrollTop while virtualizer still holds a stale internal offset.
    f.scrollport.scrollTop = 0
    f.instance.reportedScrollOffset = 640
    // AI output continues growing while away; the mounted row cache is stale on return.
    f.instance.itemSizeCache.set('row-9', 100)
    f.measured(9, () => 140)

    f.setClientHeight(200)
    f.resize(800, 200)
    expect(f.scrollport.scrollTop).toBe(0)

    setVisibility('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    await flushViewportResume()

    expect(f.onSuspend).toHaveBeenCalledTimes(1)
    expect(positioningCalls(f.instance)).toEqual(['end'])
    expect(f.instance.timeline.indexOf('resize:9')).toBeLessThan(f.instance.timeline.indexOf('end'))
    expect(f.instance.itemSizeCache.get('row-9')).toBe(140)
    expect(f.scrollport.scrollTop).toBe(f.instance.getTotalSize() - 200)

    f.report()
    expect(positioningCalls(f.instance)).toEqual(['end'])
  })

  it.each(['rect-first', 'visibility-first'] as const)('restores a detached reading anchor once after resume (%s)', async (order) => {
    const setVisibility = stubVisibility()
    const f = await mountViewport()
    f.scrollport.scrollTop = 349 // row-3 starts at 324: anchor offset is -25.

    window.dispatchEvent(new Event('blur'))
    setVisibility('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    f.setClientHeight(0)
    f.resize(0, 0)

    f.scrollport.scrollTop = 0
    f.instance.reportedScrollOffset = 349
    f.measured(0, () => 60) // row above the anchor shrinks by 40 while cache still says 100
    f.measured(3, () => 100)

    if (order === 'rect-first') {
      f.setClientHeight(200)
      f.resize(800, 200)
      setVisibility('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
      await flushViewportResume()
      // Late duplicate return signals for the same episode must not position again.
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
      await flushViewportResume()
    }
    else {
      // focus + visibility arrive before the viewport gets a non-zero box.
      setVisibility('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
      await flushViewportResume()
      expect(positioningCalls(f.instance)).toEqual([])

      f.setClientHeight(200)
      f.resize(800, 200)
      await flushViewportResume()
      window.dispatchEvent(new Event('focus'))
      await flushViewportResume()
    }

    expect(f.onSuspend).toHaveBeenCalledTimes(1)
    expect(positioningCalls(f.instance)).toEqual(['index:3'])
    expect(f.instance.timeline).toContain('resize:0')
    expect(f.instance.itemSizeCache.get('row-0')).toBe(60)
    expect(f.instance.timeline.indexOf('resize:0')).toBeLessThan(f.instance.timeline.indexOf('index:3'))
    // Row-3 now starts at 284; keeping its top 25px above the viewport yields 309, not 0 or stale 349.
    expect(f.scrollport.scrollTop).toBe(309)

    f.report()
    expect(f.handle.captureScrollAnchor()).toMatchObject({ rowKey: 'row-3', messageOffsetTop: -25 })
    expect(f.observations.length).toBeGreaterThan(0)
    expect(f.observations.every(metrics => metrics.scrollTop === 309)).toBe(true)
    vi.advanceTimersByTime(200)
    await flushViewportResume()
    expect(positioningCalls(f.instance)).toEqual(['index:3'])
    expect(f.scrollport.scrollTop).toBe(309)
  })

  it('keeps measuring rows and following bottom during blur-only suspension while the window stays visible', async () => {
    const f = await mountViewport({ following: () => true })
    f.scrollport.scrollTop = 840

    window.dispatchEvent(new Event('blur'))
    expect(f.onSuspend).toHaveBeenCalledTimes(1)

    f.measured(9, () => 150)
    f.syncRowHeight('row-9')
    expect(f.instance.itemSizeCache.get('row-9')).toBe(150)
    expect(f.instance.resized).toEqual([{ index: 9, size: 150 }])

    // Normal follow-on-resize still runs before focus returns; nothing is frozen by blur alone.
    f.report()
    expect(f.observations.length).toBeGreaterThan(0)
    expect(f.scrollport.scrollTop).toBe(f.instance.getTotalSize() - 200)

    window.dispatchEvent(new Event('focus'))
    await flushViewportResume()
    expect(f.scrollport.scrollTop).toBe(f.instance.getTotalSize() - 200)
  })

  it('does not restore a pre-blur anchor after the reader wheels during suspension', async () => {
    const f = await mountViewport()
    window.dispatchEvent(new Event('blur'))

    f.scrollport.dispatchEvent(new WheelEvent('wheel'))
    f.scrollport.scrollTop = 450
    window.dispatchEvent(new Event('focus'))
    await flushViewportResume()

    expect(f.scrollport.scrollTop).toBe(450)
    expect(positioningCalls(f.instance)).toEqual([])
  })

  it('ignores hidden scroll offsets and transient metrics, then resumes normal offset observation after anchoring', async () => {
    const setVisibility = stubVisibility()
    const f = await mountViewport()

    setVisibility('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    f.scrollport.scrollTop = 0
    f.scrollport.dispatchEvent(new Event('scroll'))
    f.report()

    expect(f.instance.forwardedOffsets).toEqual([])
    expect(f.instance.reportedScrollOffset).toBeNull()
    expect(f.observations).toEqual([])
    expect(f.onSuspend).toHaveBeenCalledTimes(1)

    setVisibility('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    await flushViewportResume()

    expect(positioningCalls(f.instance)).toEqual(['index:2'])
    expect(f.scrollport.scrollTop).toBe(234)

    f.scrollport.dispatchEvent(new Event('scroll'))
    expect(f.instance.forwardedOffsets).toEqual([234])
  })

  it('restores the pre-hide position when the first suspend signal is an already-zero viewport rect', async () => {
    const f = await mountViewport()
    f.scrollport.scrollTop = 334 // row-3 starts at 324: offset -10.
    f.scrollport.dispatchEvent(new Event('scroll'))
    f.report()

    // Layout-only pane collapse: no blur and no visibilitychange, and clientHeight is already 0.
    f.setClientHeight(0)
    f.resize(0, 0)
    f.scrollport.scrollTop = 0
    expect(f.onSuspend).toHaveBeenCalledTimes(1)

    f.setClientHeight(200)
    f.resize(800, 200)
    window.dispatchEvent(new Event('focus'))
    await flushViewportResume()

    expect(f.scrollport.scrollTop).toBe(334)
    expect(positioningCalls(f.instance).length).toBe(1)
  })
})
