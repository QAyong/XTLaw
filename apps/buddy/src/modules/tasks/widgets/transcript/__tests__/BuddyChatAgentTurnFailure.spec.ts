// @vitest-environment jsdom
import type { ChatAgentTurn } from '../../../model/transcript/chatAgentTurn'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { translateBuddy } from '@/i18n/buddyI18n'
import { resolveChatAgentTurnFailurePresentation } from '../../../model/transcript/chatAgentTurnDisclosure'
import BuddyChatAgentTurn from '../BuddyChatAgentTurn.vue'

vi.mock('../BuddyChatActionToolbar.vue', () => ({ default: { render: () => null } }))

const cleanups: Array<() => void> = []
afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()))

function failedTurn(overrides: Partial<ChatAgentTurn> = {}): ChatAgentTurn {
  return {
    branchId: 'branch',
    runId: 'run',
    completedAt: '2026-09-09T00:00:01Z',
    failureCode: 'DIRECTORY_NOT_AUTHORIZED',
    failureMessage: null,
    finalMessageId: null,
    nodes: [],
    processMessageIds: [],
    progress: null,
    reasoningLevel: null,
    startedAt: '2026-09-09T00:00:00Z',
    status: 'failed',
    triggeringMessageId: 'question',
    usage: null,
    ...overrides,
  }
}

function mountFailure(language: BuddyLocale, overrides: Partial<ChatAgentTurn> = {}) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(BuddyChatAgentTurn, { language, showIdentity: false, showOutcome: true, turn: failedTurn(overrides) }),
  })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  return root
}

describe('chat agent turn failure presentation', () => {
  it('maps DIRECTORY_NOT_AUTHORIZED to the existing localized directory prompt without exposing the code', () => {
    expect(resolveChatAgentTurnFailurePresentation('DIRECTORY_NOT_AUTHORIZED', null)).toEqual({
      detail: null,
      message: null,
      messageKey: 'desktop.error.directoryNotAuthorized',
    })
    expect(resolveChatAgentTurnFailurePresentation('DIRECTORY_NOT_AUTHORIZED', 'DIRECTORY_NOT_AUTHORIZED')).toEqual({
      detail: null,
      message: null,
      messageKey: 'desktop.error.directoryNotAuthorized',
    })
    expect(translateBuddy('zh-CN', 'desktop.error.directoryNotAuthorized')).toBe('请先授权这个目录')
    expect(translateBuddy('en-US', 'desktop.error.directoryNotAuthorized')).toBe('Authorize this directory first')
  })

  it('keeps fallback behavior for codes without a local mapping', () => {
    expect(resolveChatAgentTurnFailurePresentation('MODEL_STORAGE_NO_SPACE', 'No space left on device')).toEqual({
      detail: null,
      message: 'No space left on device',
      messageKey: 'desktop.chat.runFailed',
    })
  })

  it.each([
    ['zh-CN', '请先授权这个目录', '本次运行失败'],
    ['en-US', 'Authorize this directory first', 'This run failed'],
  ] as const)('renders the localized directory authorization failure in %s', (language, expected, genericFallback) => {
    for (const failureMessage of [null, 'DIRECTORY_NOT_AUTHORIZED', '   ']) {
      const root = mountFailure(language, { failureMessage })
      const result = root.querySelector<HTMLParagraphElement>('.buddy-chat-agent-turn__result')
      expect(result?.classList.contains('is-failure')).toBe(true)
      expect(result?.textContent?.trim()).toBe(expected)
      expect(root.textContent).not.toContain('DIRECTORY_NOT_AUTHORIZED')
      expect(root.textContent).not.toContain(genericFallback)
      expect(root.querySelector('.buddy-chat-agent-turn__failure-detail')).toBeNull()
    }
  })

  it('renders a localized directory prompt with separate detail when failureMessage carries extra context', () => {
    const root = mountFailure('zh-CN', { failureMessage: 'Workspace folder grant was revoked' })
    expect(root.querySelector('.buddy-chat-agent-turn__result')?.textContent?.trim()).toBe('请先授权这个目录')
    expect(root.querySelector('.buddy-chat-agent-turn__failure-detail')?.textContent).toContain('Workspace folder grant was revoked')
  })

  it.each([
    ['WSL_UNAVAILABLE', 'desktop.error.wslUnavailable', 'WSL 发行版不可用，请检查发行版是否已安装。', 'The WSL distribution is unavailable. Check that it is installed.'],
    ['WSL_START_TIMEOUT', 'desktop.error.wslStartTimeout', 'WSL 启动超时，请稍后重试。', 'WSL startup timed out. Try again shortly.'],
    ['WSL_DIRECTORY_UNAVAILABLE', 'desktop.error.wslDirectoryUnavailable', '无法访问 WSL 目录，请检查路径和权限。', 'Cannot access the WSL directory. Check the path and permissions.'],
  ] as const)('maps and renders localized WSL prompt for %s in both languages without exposing the code', (code, messageKey, zhCN, enUS) => {
    expect(resolveChatAgentTurnFailurePresentation(code, null)).toEqual({
      detail: null,
      message: null,
      messageKey,
    })
    expect(resolveChatAgentTurnFailurePresentation(code, code)).toEqual({
      detail: null,
      message: null,
      messageKey,
    })
    expect(translateBuddy('zh-CN', messageKey)).toBe(zhCN)
    expect(translateBuddy('en-US', messageKey)).toBe(enUS)

    for (const [language, expected, genericFallback] of [
      ['zh-CN', zhCN, '本次运行失败'],
      ['en-US', enUS, 'This run failed'],
    ] as const) {
      for (const failureMessage of [null, code, '   ']) {
        const root = mountFailure(language, { failureCode: code, failureMessage })
        const result = root.querySelector<HTMLParagraphElement>('.buddy-chat-agent-turn__result')
        expect(result?.classList.contains('is-failure')).toBe(true)
        expect(result?.textContent?.trim()).toBe(expected)
        expect(root.textContent).not.toContain(code)
        expect(root.textContent).not.toContain(genericFallback)
        expect(root.querySelector('.buddy-chat-agent-turn__failure-detail')).toBeNull()
      }
    }
  })
})
