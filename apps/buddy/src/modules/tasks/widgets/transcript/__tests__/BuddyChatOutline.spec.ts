// @vitest-environment jsdom
import type { ChatOutlineItem } from '../../../model/transcript/chatOutline'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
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

const items = [
  {
    attachmentOnly: false,
    kind: 'input',
    messageId: 'u1',
    text: '用户的第一条问题',
    sender: { kind: 'user' },
    answers: [],
  },
  {
    attachmentOnly: false,
    kind: 'output',
    messageId: 'a1',
    text: 'AI 的输出回答',
    sender: { kind: 'assistant', name: 'AI' },
    answers: [{ id: 'ans1', text: '补充回答', sender: { kind: 'assistant', name: 'AI' } }],
  },
] as unknown as ChatOutlineItem[]

let mounted: { app: ReturnType<typeof createApp>, root: HTMLElement } | undefined

afterEach(() => {
  mounted?.app.unmount()
  mounted?.root.remove()
  mounted = undefined
  virtualListProps.mockClear()
})

async function mountOutline(language: 'zh-CN' | 'en-US' = 'zh-CN') {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(BuddyChatOutline, {
    activeMessageId: 'u1',
    isLoading: false,
    items,
    language,
    position: 'right',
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
  expect(inputButton.textContent?.trim()).toBe('用户的第一条问题')
  expect(inputButton.getAttribute('aria-label')).toContain('用户输入')

  const rail = root.querySelector<HTMLElement>('.n-scrollbar-rail--vertical')!
  expect(rail.style.right).toBe('0px')
  expect(rail.style.width).toBe('6px')
  expect(virtualListProps).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'none' }))
})

it('uses English role labels in English locale', async () => {
  const root = await mountOutline('en-US')
  const icons = root.querySelectorAll<HTMLElement>('.buddy-chat-outline__role-icon')
  expect(icons[0]!.getAttribute('title')).toBe('User input')
  expect(icons[1]!.getAttribute('title')).toBe('AI output')
})
