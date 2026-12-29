// @vitest-environment jsdom
import type { ChatFindRequest } from '../typing'
import { NMessageProvider } from 'naive-ui'
import { expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import DesktopChatFindBar from '../DesktopChatFindBar.vue'

it('finds within the current branch and navigates repeated occurrences without touching the draft', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const reveal = vi.fn()
  const close = vi.fn()
  const scope = { conversationId: 'task', branchId: 'branch', scope: 'active' as const }
  const request: ChatFindRequest = {
    scope,
    async search(input) {
      expect(input).toMatchObject({ ...scope, query: '合同', matchIndex: 0 })
      return {
        items: [{ kind: 'message', conversationId: 'task', branchId: 'branch', messageId: 'hit', title: null, spaceId: null, createdAt: '2026-12-29', matchCount: 2, role: 'user', snippet: '合同与合同' }],
        match: { start: 0, index: 0 },
        total: 2,
        nextCursor: null,
        indexing: false,
      }
    },
  }
  const app = createApp(() => h(NMessageProvider, null, { default: () => h(DesktopChatFindBar, { root, request, language: 'zh-CN', onReveal: reveal, onClose: close }) }))
  app.mount(root)
  try {
    const input = root.querySelector('input')!
    input.value = '合同'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(reveal).toHaveBeenCalledWith('hit', expect.objectContaining({ query: '合同', index: 0 })))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await nextTick()
    expect(reveal).toHaveBeenLastCalledWith('hit', expect.objectContaining({ index: 1 }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }))
    await nextTick()
    expect(reveal).toHaveBeenLastCalledWith('hit', expect.objectContaining({ index: 0 }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(close).toHaveBeenCalledOnce()
  }
  finally {
    app.unmount()
    root.remove()
  }
  expect(reveal.mock.calls[0]![1].signal.aborted).toBe(true)
})
