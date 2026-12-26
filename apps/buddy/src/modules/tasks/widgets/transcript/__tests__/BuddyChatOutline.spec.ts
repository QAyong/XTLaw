// @vitest-environment jsdom
import type { ChatOutlineItem } from '../../../model/transcript/chatOutline'
import { Bot20Regular } from '@vicons/fluent'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, render } from 'vue'
import BuddyChatOutline from '../BuddyChatOutline.vue'

const virtualListProps = vi.fn()

vi.mock('naive-ui', async (original) => {
  const actual = await original<typeof import('naive-ui')>()
  const { defineComponent, h } = await import('vue')
  return {
    ...actual,
    NVirtualList: defineComponent({
      props: ['items', 'scrollbarProps', 'visibleItemsProps'],
      setup(props, { slots, expose }) {
        expose({ scrollTo: vi.fn() })
        return () => {
          virtualListProps(props.scrollbarProps)
          return h('div', { class: 'n-scrollbar' }, [
            h('div', { class: 'v-vl' }, [
              h('ol', props.visibleItemsProps, props.items.map((item: ChatOutlineItem, index: number) => slots.default?.({ item, index }))),
            ]),
            h('div', { class: 'n-scrollbar-rail n-scrollbar-rail--vertical', style: props.scrollbarProps?.verticalRailStyle }, [
              h('div', { class: 'n-scrollbar-rail__scrollbar' }),
            ]),
          ])
        }
      },
    }),
  }
})

const items: ChatOutlineItem[] = [
  { messageId: 'u1', text: '用户的第一条问题', sender: { kind: 'user', deviceId: null, source: 'desktop' } },
  { messageId: 'a1', text: 'AI 的输出回答', sender: { kind: 'assistant', actorId: 'one', name: '晓晓' } },
]

let mounted: { app: ReturnType<typeof createApp>, root: HTMLElement } | undefined

afterEach(() => {
  mounted?.app.unmount()
  mounted?.root.remove()
  mounted = undefined
  virtualListProps.mockClear()
})

async function mountOutline(language: 'zh-CN' | 'en-US' = 'zh-CN', activeMessageId = 'u1', onSelect = vi.fn(), entries = items) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(BuddyChatOutline, {
    activeMessageId,
    onSelect,
    isLoading: false,
    items: entries,
    language,
    position: 'top-right',
  })
  app.mount(root)
  mounted = { app, root }
  root.querySelector<HTMLElement>('.buddy-chat-outline')!.focus()
  await nextTick()
  return root
}

it('distinguishes user input and AI output with distinct icons and clear labels instead of a bare index', async () => {
  const root = await mountOutline('zh-CN')
  const rows = root.querySelectorAll<HTMLElement>('.buddy-chat-outline__item')
  expect(rows).toHaveLength(2)

  const inputButton = rows[0]!.querySelector<HTMLElement>('.buddy-chat-outline__item-button')!
  const outputButton = rows[1]!.querySelector<HTMLElement>('.buddy-chat-outline__item-button')!
  const inputIcon = inputButton.querySelector<HTMLElement>('.buddy-chat-outline__role-icon')!
  const outputIcon = outputButton.querySelector<HTMLElement>('.buddy-chat-outline__role-icon')!

  expect(inputIcon.getAttribute('title')).toBe('用户输入')
  expect(outputIcon.getAttribute('title')).toBe('AI 输出')
  expect(inputIcon.innerHTML).not.toBe('')
  expect(inputIcon.innerHTML).not.toBe(outputIcon.innerHTML)
  const robot = document.createElement('div')
  render(h(Bot20Regular), robot)
  expect(outputIcon.querySelector('svg')?.innerHTML).toBe(robot.querySelector('svg')!.innerHTML)
  render(null, robot)
  expect(inputButton.querySelector('.buddy-chat-outline__summary')?.textContent).toBe('用户的第一条问题')
  expect(outputButton.querySelector('.buddy-chat-outline__summary')?.textContent).toBe('AI 的输出回答')
  expect(outputButton.getAttribute('aria-label')).toContain('晓晓')
  expect(inputButton.getAttribute('aria-label')).toContain('用户输入')

  const rail = root.querySelector<HTMLElement>('.n-scrollbar-rail--vertical')!
  expect(rail.style.right).toBe('0px')
  expect(rail.style.width).toBe('6px')
  expect(virtualListProps).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'none' }))
})

it('selects answers independently and keeps their current indicator when sampling long outlines', async () => {
  const onSelect = vi.fn()
  const entries = Array.from({ length: 122 }, (_, i) => ({ ...items[i % 2]!, messageId: String(i) }))
  const root = await mountOutline('zh-CN', '1', onSelect, entries)
  const buttons = root.querySelectorAll<HTMLButtonElement>('.buddy-chat-outline__item-button')
  expect(buttons[0]!.hasAttribute('aria-current')).toBe(false)
  expect(buttons[1]!.getAttribute('aria-current')).toBe('location')
  expect(buttons[1]!.querySelector('.buddy-chat-outline__number')?.textContent).toBe('2')
  const indicators = root.querySelectorAll<HTMLButtonElement>('.buddy-chat-outline__indicator-button')
  expect(indicators).toHaveLength(48)
  expect(indicators[1]!.getAttribute('aria-current')).toBe('location')
  buttons[1]!.click()
  expect(onSelect).toHaveBeenCalledWith('1')
  indicators[0]!.click()
  expect(onSelect).toHaveBeenLastCalledWith('0')
  indicators[47]!.click()
  expect(onSelect).toHaveBeenLastCalledWith('121')
})

it('uses English role labels in English locale', async () => {
  const root = await mountOutline('en-US')
  const icons = root.querySelectorAll<HTMLElement>('.buddy-chat-outline__role-icon')
  expect(icons[0]!.getAttribute('title')).toBe('User input')
  expect(icons[1]!.getAttribute('title')).toBe('AI output')
})
