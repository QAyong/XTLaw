import { formatLocalChatPublicError } from '@buddy-shared/runtime/localChatError'

import { describe, expect, it } from 'vitest'
import { translateBuddy } from '@/i18n/buddyI18n'
import { resolveLocalChatErrorMessage } from '../localChatError'

describe('desktopChatError', () => {
  it.each([
    ['EVENT_LOG_CORRUPTED', 'desktop.error.taskRecoveryRequired'],
    ['MUTATION_RESOURCE_UNSAFE', 'desktop.error.taskMoveSessionNotClosed'],
    ['FILE_RECOVERY_REQUIRED', 'desktop.error.fileRecoveryRequired'],
  ] as const)('shows a localized scoped failure for %s instead of internal recovery details', (code, key) => {
    const error = new Error(`${formatLocalChatPublicError({ code, retryable: false })}:private-recovery-details`)
    for (const language of ['zh-CN', 'en-US'] as const) {
      const message = resolveLocalChatErrorMessage(error, language)
      expect(message).toBe(translateBuddy(language, key))
      expect(message).not.toContain(code)
      expect(message).not.toContain('private-recovery-details')
    }
  })

  it.each(['zh-CN', 'en-US'] as const)('maps an Electron error to %s without exposing provider diagnostics', (language) => {
    const secret = 'private-provider-diagnostic'
    const error = new Error(`Error invoking remote method 'lexora:buddy:providers:login': Error: ${formatLocalChatPublicError({
      code: 'AUTHENTICATION_REQUIRED',
      retryable: true,
    })}:${secret}`)

    const message = resolveLocalChatErrorMessage(error, language)

    expect(message).toBe(translateBuddy(language, 'desktop.error.authenticationRequired'))
    expect(message).not.toContain(secret)
  })

  it.each([
    ['SPACE_ARCHIVED', 'desktop.error.spaceArchived', '空间已归档，请先恢复空间后再操作'],
    ['SPACE_HAS_ENABLED_AUTOMATIONS', 'desktop.error.spaceHasEnabledAutomations', '空间仍有已启用的自动化，请先停用后再归档'],
  ] as const)('maps %s to its localized space archive prompt in zh-CN and en-US without internal details', (code, key, zhCN) => {
    for (const retryable of [false, true]) {
      const error = new Error(`Error invoking remote method 'lexora:buddy:spaces:archive': Error: ${formatLocalChatPublicError({ code, retryable })}:private-space-diagnostic`)
      for (const language of ['zh-CN', 'en-US'] as const) {
        const message = resolveLocalChatErrorMessage(error, language)
        expect(message).toBe(translateBuddy(language, key))
        expect(message).not.toBe(translateBuddy(language, 'desktop.chat.unknownError'))
        expect(message).not.toContain(code)
        expect(message).not.toContain('private-space-diagnostic')
      }
      expect(resolveLocalChatErrorMessage(error, 'zh-CN')).toBe(zhCN)
      expect(resolveLocalChatErrorMessage(error, 'en-US')).toMatch(/space/i)
    }
  })

  it.each([
    ['WSL_UNAVAILABLE', 'desktop.error.wslUnavailable', 'WSL 发行版不可用，请检查发行版是否已安装。'],
    ['WSL_START_TIMEOUT', 'desktop.error.wslStartTimeout', 'WSL 启动超时，请稍后重试。'],
    ['WSL_DIRECTORY_UNAVAILABLE', 'desktop.error.wslDirectoryUnavailable', '无法访问 WSL 目录，请检查路径和权限。'],
  ] as const)('maps %s to its localized WSL prompt without exposing internal diagnostics', (code, key, zhCN) => {
    for (const retryable of [false, true]) {
      const error = new Error(`Error invoking remote method 'lexora:buddy:chat:startTurn': Error: ${formatLocalChatPublicError({ code, retryable })}:private-wsl-diagnostic`)
      for (const language of ['zh-CN', 'en-US'] as const) {
        const message = resolveLocalChatErrorMessage(error, language)
        expect(message).toBe(translateBuddy(language, key))
        expect(message).not.toBe(translateBuddy(language, 'desktop.chat.unknownError'))
        expect(message).not.toContain(code)
        expect(message).not.toContain('private-wsl-diagnostic')
      }
      expect(resolveLocalChatErrorMessage(error, 'zh-CN')).toBe(zhCN)
    }
  })
})
