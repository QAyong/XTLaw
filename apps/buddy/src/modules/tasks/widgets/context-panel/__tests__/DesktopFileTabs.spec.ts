// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopFileTabs from '../DesktopFileTabs.vue'

vi.mock('@/platform/desktop/contentWindowOverlays', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    ContentWindowTooltip: defineComponent({ inheritAttrs: false, setup: (_, { slots }) => () => slots.trigger?.() }),
    ContentWindowDropdown: defineComponent({
      props: ['x', 'y', 'show', 'options'],
      emits: ['select'],
      setup: (props, { emit }) => () => h('div', { 'data-menu': String(props.show), 'data-position': [props.x, props.y].join(',') }, props.options.filter((item: { show?: boolean }) => item.show !== false).map((item: { key: string, label?: string }) => h('button', { 'data-action': item.key, 'onClick': () => emit('select', item.key) }, item.label))),
    }),
  }
})

it('cycles files, distinguishes duplicate names and targets the right-clicked document without selecting it', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const documents = ['a/report.md', 'b/report.md', 'note.txt']
  const active = shallowRef(documents[0]!)
  const onClose = vi.fn()
  const onCopy = vi.fn()
  const onOpenInTab = vi.fn()
  const app = createApp({ render: () => h(DesktopFileTabs, {
    documents,
    active: active.value,
    dirty: new Set(['b/report.md']),
    language: 'zh-CN',
    onSelect: path => active.value = path,
    onClose,
    onCopy,
    onOpenInTab,
  }) })
  try {
    app.mount(root)
    const tabs = root.querySelectorAll<HTMLElement>('[data-file-tab]')
    expect(tabs).toHaveLength(3)
    expect(tabs[1]!.querySelector('[data-document-dirty]')).not.toBeNull()
    expect(tabs[1]!.querySelector('[role=tab]')?.getAttribute('aria-label')).toBe('b/report.md')
    tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }))
    await nextTick()
    expect(active.value).toBe('note.txt')
    tabs[0]!.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }))
    expect(onClose).toHaveBeenLastCalledWith(['a/report.md'])
    const action = async (key: string) => {
      tabs[1]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 175, clientY: 94 }))
      await nextTick()
      root.querySelector<HTMLButtonElement>(`[data-action="${key}"]`)!.click()
      await nextTick()
    }
    await action('copy')
    expect(onCopy).toHaveBeenCalledWith('b/report.md')
    expect(root.querySelector('[data-menu="false"]')?.getAttribute('data-position')).toBe('175,94')
    await action('openInTab')
    expect(onOpenInTab).toHaveBeenCalledWith('b/report.md')
    await action('others')
    expect(onClose).toHaveBeenLastCalledWith(['a/report.md', 'note.txt'])
    await action('all')
    expect(onClose).toHaveBeenLastCalledWith(documents)
    expect(active.value).toBe('note.txt')
  }
  finally {
    app.unmount()
    root.remove()
  }
})

it('marks the preview tab italic, pins it on double-click or keep-open, and keeps single-click selection only', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const documents = ['a.md', 'b.md']
  const previewPath = shallowRef<string | undefined>('b.md')
  const language = shallowRef<'zh-CN' | 'en-US'>('zh-CN')
  const onSelect = vi.fn()
  const onKeep = vi.fn()
  const app = createApp({ render: () => h(DesktopFileTabs, {
    documents,
    active: 'a.md',
    previewPath: previewPath.value,
    language: language.value,
    onSelect,
    onKeep,
  }) })
  const openMenu = async (index: number) => {
    root.querySelectorAll<HTMLElement>('[data-file-tab]')[index]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
    await nextTick()
  }
  try {
    app.mount(root)
    const tabs = () => root.querySelectorAll<HTMLElement>('[data-file-tab]')
    expect(tabs()[0]!.classList.contains('is-preview')).toBe(false)
    expect(tabs()[1]!.classList.contains('is-preview')).toBe(true)

    await openMenu(0)
    expect(root.querySelector('[data-action="keep"]')).toBeNull()

    await openMenu(1)
    const keepItem = root.querySelector<HTMLButtonElement>('[data-action="keep"]')
    expect(keepItem?.textContent).toBe('保持打开')
    keepItem!.click()
    await nextTick()
    expect(onKeep).toHaveBeenLastCalledWith('b.md')
    expect(onKeep).toHaveBeenCalledTimes(1)
    expect(root.querySelector('[data-menu="false"]')).not.toBeNull()

    language.value = 'en-US'
    await openMenu(1)
    expect(root.querySelector('[data-action="keep"]')?.textContent).toBe('Keep Open')
    root.querySelector<HTMLButtonElement>('[data-action="close"]')!.click()
    await nextTick()

    tabs()[1]!.querySelector<HTMLButtonElement>('[role="tab"]')!.click()
    await nextTick()
    expect(onSelect).toHaveBeenLastCalledWith('b.md')
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onKeep).toHaveBeenCalledTimes(1)

    tabs()[0]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(onKeep).toHaveBeenCalledTimes(1)

    onSelect.mockClear()
    tabs()[1]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(onKeep).toHaveBeenLastCalledWith('b.md')
    expect(onKeep).toHaveBeenCalledTimes(2)
    expect(onSelect).not.toHaveBeenCalled()

    previewPath.value = 'a.md'
    await nextTick()
    expect(tabs()[0]!.classList.contains('is-preview')).toBe(true)
    expect(tabs()[1]!.classList.contains('is-preview')).toBe(false)

    previewPath.value = undefined
    await nextTick()
    expect(tabs()[0]!.classList.contains('is-preview')).toBe(false)
    await openMenu(0)
    expect(root.querySelector('[data-action="keep"]')).toBeNull()
  }
  finally {
    app.unmount()
    root.remove()
  }
})
