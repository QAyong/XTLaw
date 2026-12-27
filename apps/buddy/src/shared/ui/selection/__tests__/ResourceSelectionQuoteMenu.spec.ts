// @vitest-environment jsdom
import type { BuddyResourceQuote } from '@buddy-shared/conversation/buddyUserContent'
import { createBuddyUserContent } from '@buddy-shared/conversation/buddyUserContent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, provide, shallowRef } from 'vue'
import ResourceSelectionQuoteMenu from '../ResourceSelectionQuoteMenu.vue'
import { WorkbenchSelectionReferences, workbenchSelectionReferencesKey } from '../workbenchSelectionReferences'

const feedback = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), info: vi.fn(), error: vi.fn() }))
const overlayState = vi.hoisted(() => ({ target: undefined as HTMLElement | undefined }))

vi.mock('@/platform/desktop/contentOverlay', async importOriginal => ({
  ...await importOriginal<typeof import('@/platform/desktop/contentOverlay')>(),
  contentOverlayTarget: () => overlayState.target,
}))
vi.mock('naive-ui', async (importOriginal) => {
  const { defineComponent, h } = await import('vue')
  return {
    ...await importOriginal<typeof import('naive-ui')>(),
    useMessage: () => feedback,
    NDropdown: defineComponent({
      props: ['show', 'options', 'menuProps'],
      emits: ['select'],
      setup: (props, { emit }) => () => props.show
        ? h('div', props.menuProps(), (props.options as { key: string, label: string, disabled?: boolean }[]).map(option =>
            h('button', { disabled: option.disabled, onClick: () => emit('select', option.key) }, option.label)))
        : null,
    }),
  }
})

const quote: BuddyResourceQuote = {
  id: 'q-blur',
  text: 'Selected source text',
  source: { kind: 'file', title: 'auth.ts', file: { spaceId: 's', directoryId: 'd', revision: 1, path: 'src/auth.ts' }, format: 'source' },
  range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 20 },
}
const cleanups: (() => void)[] = []

afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  overlayState.target = undefined
  vi.clearAllMocks()
})

async function mountMenu(split = false) {
  const root = document.createElement('div')
  document.body.append(root)
  let menu!: InstanceType<typeof ResourceSelectionQuoteMenu>
  const content = shallowRef(createBuddyUserContent('Keep input'))
  const host = new WorkbenchSelectionReferences({
    isSplit: () => split,
    targets: () => [{ id: 'a', label: 'Pane 1 · Task A', identity: 'a:draft:epoch', scope: 'task:a', read: () => content.value, write: value => content.value = value }],
  })
  host.registerProvider('test', { captureSource: () => ({ identity: 'file:one', owner: 'task:a' }) })
  const app = createApp(defineComponent({
    setup() {
      provide(workbenchSelectionReferencesKey, host)
      return () => h(ResourceSelectionQuoteMenu, {
        ref: value => menu = value as InstanceType<typeof ResourceSelectionQuoteMenu>,
        viewId: 'file',
        ownerKey: 'file:one',
        language: 'zh-CN',
        visible: true,
      })
    },
  }))
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  await nextTick()
  return { root, menu, content }
}

describe('resource selection quote menu window blur', () => {
  it('delivers a toolbar quote directly only in a single conversation', async () => {
    const single = await mountMenu()
    single.menu.prepare(quote, 10, 20, true)?.()
    await nextTick()
    expect(single.content.value.resourceQuotes).toEqual([quote])
    expect(single.root.querySelector('[role="menu"]')).toBeNull()
    const split = await mountMenu(true)
    split.menu.prepare(quote, 10, 20, true)?.()
    await nextTick()
    expect(split.content.value.resourceQuotes).toBeUndefined()
    expect(split.root.querySelector('[role="menu"]')).not.toBeNull()
  })

  it('stays open and clickable after ownerWindow blur while a native overlay exists', async () => {
    overlayState.target = document.createElement('div')
    const f = await mountMenu()

    f.menu.open(quote, 10, 20)
    await nextTick()
    expect(f.root.querySelector('[role="menu"]')).not.toBeNull()

    window.dispatchEvent(new Event('blur'))
    await nextTick()
    const quoteButton = f.root.querySelector<HTMLButtonElement>('[role="menu"] button:not(:disabled)')
    expect(quoteButton).not.toBeNull()

    quoteButton!.click()
    await nextTick()
    expect(f.content.value.resourceQuotes).toEqual([quote])
    expect(f.root.querySelector('[role="menu"]')).toBeNull()
  })

  it('closes on ownerWindow blur when no native overlay exists', async () => {
    const f = await mountMenu()
    f.menu.open(quote, 10, 20)
    await nextTick()
    expect(f.root.querySelector('[role="menu"]')).not.toBeNull()

    window.dispatchEvent(new Event('blur'))
    await nextTick()
    expect(f.root.querySelector('[role="menu"]')).toBeNull()
    expect(f.content.value.resourceQuotes).toBeUndefined()
  })
})
