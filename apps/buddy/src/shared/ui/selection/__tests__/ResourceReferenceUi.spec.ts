// @vitest-environment jsdom
import type { BuddyMessageQuote, BuddyResourceQuote } from '@buddy-shared/conversation/buddyUserContent'
import { BUDDY_QUOTE_TEXT_LIMIT, createBuddyUserContent } from '@buddy-shared/conversation/buddyUserContent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, provide, shallowRef } from 'vue'
import ChatInputMaterialStrip from '@/modules/tasks/widgets/materials/ChatInputMaterialStrip.vue'
import ResourceSelectionQuoteMenu from '../ResourceSelectionQuoteMenu.vue'
import { WorkbenchSelectionReferences, workbenchSelectionReferencesKey } from '../workbenchSelectionReferences'

const feedback = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), info: vi.fn(), error: vi.fn() }))
const renderDropdown = vi.hoisted(() => vi.fn())
vi.mock('naive-ui', async (importOriginal) => {
  const { defineComponent, h } = await import('vue')
  return {
    ...await importOriginal<typeof import('naive-ui')>(),
    useMessage: () => feedback,
    NScrollbar: defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) }),
    NSpin: defineComponent({ setup: () => () => h('span') }),
    NIcon: defineComponent({ setup: (_, { slots }) => () => h('span', slots.default?.()) }),
    NButton: defineComponent({ setup: (_, { slots, attrs }) => () => h('button', attrs, [slots.icon?.(), slots.default?.()]) }),
    NPopover: defineComponent({ setup: (_, { slots }) => () => h('div', [slots.trigger?.(), slots.default?.()]) }),
    NDropdown: defineComponent({ props: ['show', 'options', 'menuProps'], emits: ['select'], setup: (props, { emit }) => () => {
      const menuProps = props.menuProps()
      renderDropdown(props.show, props.options, menuProps.class)
      return props.show
        ? h('div', menuProps, props.options.flatMap((option: { key: string, label: string, disabled?: boolean, children?: { key: string, label: string }[] }) => [
            h('button', { disabled: option.disabled, onClick: () => emit('select', option.key) }, option.label),
            ...option.children?.map(child => h('button', { onClick: () => emit('select', child.key) }, child.label)) ?? [],
          ]))
        : null
    } }),
  }
})
const quote: BuddyResourceQuote = { id: 'q', text: '<script>Do not execute</script>\nFrozen selected text', source: { kind: 'file', title: 'auth.ts', file: { spaceId: 's', directoryId: 'd', revision: 1, path: 'src/auth.ts' }, format: 'source' }, range: { startLineNumber: 24, startColumn: 1, endLineNumber: 38, endColumn: 2 } }
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
})
async function mount(kind: 'menu' | 'strip', removable = true, multiple = false, writeClipboardText?: (text: string) => Promise<void>, viewId = 'file', split = multiple) {
  const root = document.createElement('div')
  document.body.append(root)
  let menu!: InstanceType<typeof ResourceSelectionQuoteMenu>
  const content = shallowRef(createBuddyUserContent('Keep input'))
  const ownerKey = shallowRef('file:one')
  const locate = vi.fn<(quote: BuddyResourceQuote) => Promise<boolean>>(async () => false)
  const remove = vi.fn()
  const extraContent = shallowRef(createBuddyUserContent('Other input'))
  const host = new WorkbenchSelectionReferences({ isSplit: () => split, targets: () => [...(multiple ? [{ id: 'b', label: 'Pane 2 · Task B', pane: { index: 2, title: 'Task B' }, identity: 'b:draft:epoch', scope: 'task:b', read: () => extraContent.value, write: (value: typeof extraContent.value) => extraContent.value = value }] : []), { id: 'a', label: 'Pane 1 · Task A', pane: { index: 1, title: 'Task A' }, identity: 'a:draft:epoch', scope: 'task:a', read: () => content.value, write: value => content.value = value }] })
  host.registerProvider('test', { captureSource: () => ({ identity: 'file:one', owner: 'task:a' }), resolveLocate: quote => () => locate(quote) })
  const app = createApp(defineComponent({ setup() {
    provide(workbenchSelectionReferencesKey, host)
    return () => kind === 'menu'
      ? h(ResourceSelectionQuoteMenu, { ref: value => menu = value as InstanceType<typeof ResourceSelectionQuoteMenu>, viewId, ownerKey: ownerKey.value, language: 'zh-CN', visible: true, writeClipboardText })
      : h(ChatInputMaterialStrip, { materials: [{ kind: 'resource_quote', id: quote.id, quote }], language: 'zh-CN', removable, onRemove: material => remove(material.id) })
  } }))
  app.mount(root)
  let mounted = true
  const unmount = () => {
    if (mounted) {
      mounted = false
      app.unmount()
      root.remove()
    }
  }
  cleanups.push(unmount)
  await nextTick()
  return { root, menu, host, content, extraContent, ownerKey, locate, remove, unmount }
}

describe('resource reference UI', () => {
  it('adds the selected snapshot through the current-conversation action', async () => {
    feedback.success.mockClear()
    const f = await mount('menu')
    f.menu.open(quote, 10, 20)
    await nextTick()
    f.root.querySelector('button')!.click()
    await nextTick()
    expect(f.content.value.resourceQuotes).toEqual([quote])
    expect(feedback.success).toHaveBeenCalledWith('已引用到「Task A」')
  })

  it('only includes pane labels in success feedback when actually split', async () => {
    feedback.success.mockClear()
    const unsplit = await mount('menu', true, false, undefined, 'file', false)
    unsplit.menu.open(quote, 10, 20)
    await nextTick()
    unsplit.root.querySelector('button')!.click()
    await nextTick()
    expect(feedback.success).toHaveBeenLastCalledWith('已引用到「Task A」')
    expect(feedback.success.mock.lastCall?.[0]).not.toContain('Pane')

    const splitSingleTarget = await mount('menu', true, false, undefined, 'file', true)
    splitSingleTarget.menu.open(quote, 10, 20)
    await nextTick()
    splitSingleTarget.root.querySelector('button')!.click()
    await nextTick()
    expect(feedback.success).toHaveBeenLastCalledWith('已引用到「Pane 1 · Task A」')
  })

  it('keeps the compact options during close and shows the empty state on a new request', async () => {
    const f = await mount('menu', true, false, async () => {})
    f.menu.open(quote, 10, 20)
    await nextTick()
    const [, options, menuClass] = renderDropdown.mock.lastCall!
    expect(menuClass).toContain('buddy-selection-menu--compact')
    Array.from(f.root.querySelectorAll('button')).find(button => button.textContent === '引用')!.click()
    await nextTick()
    expect(f.content.value.resourceQuotes).toEqual([quote])
    expect(renderDropdown).toHaveBeenLastCalledWith(false, options, menuClass)

    const request = f.host.capture('file', quote)!
    f.menu.openRequest({ ...request, targets: [] }, 10, 20)
    await nextTick()
    const unavailable = f.root.querySelector('button')!
    expect(unavailable.textContent).toBe('请先打开可接收引用的对话')
    expect(unavailable.disabled).toBe(true)
  })

  it('offers Copy above the quote actions when it can write the clipboard, and quotes nothing', async () => {
    const writeClipboardText = vi.fn(async (_text: string) => {})
    const f = await mount('menu', true, false, writeClipboardText)
    f.menu.open(quote, 10, 20)
    await nextTick()
    const buttons = Array.from(f.root.querySelectorAll('button'))
    expect(buttons.map(button => button.textContent)).toEqual(['复制', '引用'])
    expect(f.root.querySelector('[role="menu"]')?.classList.contains('buddy-selection-menu--compact')).toBe(true)
    buttons[0]!.click()
    await nextTick()
    expect(writeClipboardText).toHaveBeenCalledWith(quote.text)
    expect(feedback.success).toHaveBeenCalled()
    expect(f.content.value.resourceQuotes).toBeUndefined()
    expect(f.root.querySelector('[role="menu"]')).toBeNull()
  })

  it('reports a failed copy and still closes the menu', async () => {
    feedback.error.mockClear()
    const f = await mount('menu', true, false, async () => {
      throw new Error('denied')
    })
    f.menu.open(quote, 10, 20)
    await nextTick()
    f.root.querySelector('button')!.click()
    await new Promise(resolve => setTimeout(resolve))
    expect(feedback.error).toHaveBeenCalledTimes(1)
    expect(f.root.querySelector('[role="menu"]')).toBeNull()
  })

  it('shows no Copy without a clipboard writer', async () => {
    const f = await mount('menu')
    f.menu.open(quote, 10, 20)
    await nextTick()
    expect(Array.from(f.root.querySelectorAll('button')).some(button => button.textContent === '复制')).toBe(false)
  })

  it('adds a Monaco quote directly without displaying the dropdown', async () => {
    feedback.success.mockClear()
    const f = await mount('menu')
    const native = f.menu.captureMonaco(quote)!
    expect(native.actions).toHaveLength(1)
    native.actions[0]!.run()
    await nextTick()
    expect(f.content.value.resourceQuotes).toEqual([quote])
    expect(f.root.querySelector('[role="menu"]')).toBeNull()
    expect(feedback.success).toHaveBeenCalledWith('已引用到「Task A」')
  })

  it('keeps split-pane destination choices in the preview menu', async () => {
    const f = await mount('menu', true, true, async () => {})
    f.menu.open(quote, 10, 20)
    await nextTick()
    expect(f.root.querySelector('.buddy-selection-menu--compact')).toBeNull()
    const buttons = Array.from(f.root.querySelectorAll('button'))
    buttons.find(button => button.textContent === 'Pane 2 · Task B')!.click()
    expect(f.content.value.resourceQuotes).toBeUndefined()
    expect(f.extraContent.value.resourceQuotes).toEqual([quote])
  })

  it('orders the associated target first and quotes to the chosen split pane only', async () => {
    const f = await mount('menu', true, true)
    const native = f.menu.captureMonaco(quote)!
    expect(native.actions.map(action => action.label)).toEqual(['Pane 1 · Task A', 'Pane 2 · Task B'])
    native.actions[1]!.run()
    await nextTick()
    expect(f.content.value.resourceQuotes).toBeUndefined()
    expect(f.extraContent.value.resourceQuotes).toEqual([quote])
    expect(f.root.querySelector('[role="menu"]')).toBeNull()
  })

  it('rejects a captured native action after the source changes', async () => {
    const f = await mount('menu')
    const native = f.menu.captureMonaco(quote)!
    f.ownerKey.value = 'file:two'
    await nextTick()
    native.actions[0]!.run()
    expect(f.content.value.resourceQuotes).toBeUndefined()
    expect(feedback.warning).toHaveBeenCalled()
  })

  it('closes the component menu when its source switches or unmounts', async () => {
    const f = await mount('menu')
    f.menu.open(quote, 10, 20)
    await nextTick()
    f.ownerKey.value = 'file:two'
    await nextTick()
    expect(f.root.querySelector('[role="menu"]')).toBeNull()
    f.unmount()
    expect(f.content.value.resourceQuotes).toBeUndefined()
  })

  it('rejects a prepared menu operation when the source view switches', async () => {
    const f = await mount('menu')
    const show = f.menu.prepare(quote, 10, 20)!
    f.ownerKey.value = 'file:two'
    await nextTick()
    show()
    await nextTick()
    expect(f.root.querySelector('[role="menu"]')).toBeNull()
    expect(f.content.value.resourceQuotes).toBeUndefined()
    expect(feedback.warning).toHaveBeenCalled()
  })

  it('keeps a safe frozen preview when locating fails and permits removal', async () => {
    const f = await mount('strip')
    expect(f.root.textContent).toContain('auth.ts · L24–38')
    expect(f.root.querySelector('pre')!.textContent).toBe(quote.text)
    expect(f.root.querySelector('script')).toBeNull()
    f.root.querySelector<HTMLButtonElement>('[aria-label="移除引用"]')!.click()
    expect(f.remove).toHaveBeenCalledWith('q')
    Array.from(f.root.querySelectorAll('button')).find(button => button.textContent === '定位来源')!.click()
    await nextTick()
    expect(f.locate).toHaveBeenCalledWith(quote)
    expect(f.root.textContent).toContain('来源')
    expect(f.root.querySelector('pre')!.textContent).toBe(quote.text)
  })

  it('does not show removal in sent-message history', async () => {
    const f = await mount('strip', false)
    expect(f.root.querySelector('[aria-label="移除引用"]')).toBeNull()
    expect(f.root.querySelector('pre')!.textContent).toBe(quote.text)
  })

  it('routes message quotes across split targets and closes any previously open selection menu', async () => {
    feedback.success.mockClear()
    feedback.warning.mockClear()
    const messageQuote: BuddyMessageQuote = {
      id: 'mq-1',
      text: 'Selected reply snippet',
      source: { conversationId: 'a', branchId: 'branch-a', messageId: 'msg-1', role: 'assistant', runId: 'run-1' },
    }
    const f1 = await mount('menu', true, true, undefined, 'a')
    const f2 = await mount('menu', true, true, undefined, 'a')
    f1.menu.open(messageQuote, 10, 20)
    await nextTick()
    expect(f1.root.querySelector('[role="menu"]')).not.toBeNull()
    f2.menu.open(messageQuote, 30, 40)
    await nextTick()
    expect(f1.root.querySelector('[role="menu"]')).toBeNull()
    const buttons = [...f2.root.querySelectorAll('button')]
    expect(buttons.map(button => button.textContent)).toEqual(['引用到「Pane 1 · Task A」', '引用到其他对话', 'Pane 2 · Task B'])
    buttons[2]!.click()
    await nextTick()
    expect(f2.extraContent.value.quotes).toEqual([messageQuote])
    expect(f2.content.value.quotes).toBeUndefined()
    expect(feedback.success).toHaveBeenCalledTimes(1)
    f2.menu.open({ ...messageQuote, text: 'x'.repeat(BUDDY_QUOTE_TEXT_LIMIT + 1) }, 10, 20)
    expect(feedback.warning).toHaveBeenCalledTimes(1)
  })
})
