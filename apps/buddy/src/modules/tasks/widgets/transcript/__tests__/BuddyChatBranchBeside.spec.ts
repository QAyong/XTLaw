// @vitest-environment jsdom
import type { ChatMessageActions } from '../../../model/transcript/chatMessageActions'
import type { ChatMessageBranchNavigator } from '../../../model/transcript/chatMessageBranches'
import { NMessageProvider } from 'naive-ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import BuddyChatActionToolbar from '../BuddyChatActionToolbar.vue'
import { useProvideChatContent } from '../chatContentContext'

const cleanups: Array<() => void> = []
afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()))

const actions: ChatMessageActions = {
  disabled: false,
  showCopy: false,
  showEdit: false,
  showFollowup: false,
  showRegenerate: false,
  showTime: false,
}
const navigator: ChatMessageBranchNavigator = {
  activeBranchId: 'current',
  count: 3,
  index: 2,
  nextBranchId: 'next',
  previousBranchId: 'previous',
}

function mount(activateBranch = vi.fn()) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup() {
      useProvideChatContent({ openWebLink: () => {}, canPreviewFile: () => false, previewFile: () => {}, writeClipboardText: async () => {} })
      return () => h(NMessageProvider, null, {
        default: () => h(BuddyChatActionToolbar, {
          actions,
          branchNavigator: navigator,
          copyText: '',
          createdAt: '2026-12-04T00:00:00.000Z',
          language: 'zh-CN',
          role: 'assistant',
          targetKey: 'message-1',
          onActivateBranch: activateBranch,
        }),
      })
    },
  })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  return root
}

describe('branch toolbar side-by-side control', () => {
  it('keeps the primary click in place and exposes a focusable control that opens beside', async () => {
    const activateBranch = vi.fn()
    const root = mount(activateBranch)
    await nextTick()
    const previous = root.querySelector<HTMLButtonElement>('[aria-label="上一条分支"]')
    const beside = [...root.querySelectorAll<HTMLButtonElement>('[aria-label="在右侧打开"]')]
    expect(previous).not.toBeNull()
    expect(beside).toHaveLength(2)
    previous!.click()
    beside[1]!.focus()
    expect(document.activeElement).toBe(beside[1])
    beside[1]!.click()
    expect(activateBranch.mock.calls[0]).toEqual(['previous'])
    expect(activateBranch.mock.calls[1]).toEqual(['next', true])
  })
})
