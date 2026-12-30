import { describe, expect, it } from 'vitest'
import {
  formatLocalChatPublicError,
  isLocalChatErrorCode,
  parseLocalChatPublicError,
  readLocalChatErrorCode,
} from '../localChatError'

const WSL_CODES = [
  'WSL_UNAVAILABLE',
  'WSL_START_TIMEOUT',
  'WSL_DIRECTORY_UNAVAILABLE',
] as const

describe('localChatError WSL codes', () => {
  it.each(WSL_CODES)('recognizes and round-trips %s through public error formatting', (code) => {
    expect(isLocalChatErrorCode(code)).toBe(true)
    expect(formatLocalChatPublicError({ code, retryable: false })).toBe(`LEXORA_LOCAL_CHAT_ERROR:${code}:0`)
    expect(formatLocalChatPublicError({ code, retryable: true })).toBe(`LEXORA_LOCAL_CHAT_ERROR:${code}:1`)
    const wrapped = `Error invoking remote method 'lexora:buddy:chat:startTurn': Error: ${formatLocalChatPublicError({ code, retryable: false })}`
    expect(parseLocalChatPublicError(wrapped)).toEqual({ code, retryable: false })
  })

  it.each(WSL_CODES)('reads %s from error code, RPC data and cause chains', (code) => {
    expect(readLocalChatErrorCode(Object.assign(new Error('wsl failed'), { code }))).toBe(code)
    expect(readLocalChatErrorCode({ data: { code } })).toBe(code)
    expect(readLocalChatErrorCode(new Error('rpc failed', { cause: { code } }))).toBe(code)
  })

  it('rejects unregistered WSL-prefixed codes', () => {
    expect(isLocalChatErrorCode('WSL_INTERNAL')).toBe(false)
    expect(readLocalChatErrorCode({ code: 'WSL_INTERNAL' })).toBeNull()
    expect(parseLocalChatPublicError('LEXORA_LOCAL_CHAT_ERROR:WSL_INTERNAL:0')).toBeNull()
  })
})

describe('localChatError space archive codes', () => {
  const SPACE_ARCHIVE_CODES = ['SPACE_ARCHIVED', 'SPACE_HAS_ENABLED_AUTOMATIONS'] as const

  it.each(SPACE_ARCHIVE_CODES)('recognizes and round-trips %s through public error formatting', (code) => {
    expect(isLocalChatErrorCode(code)).toBe(true)
    expect(formatLocalChatPublicError({ code, retryable: false })).toBe(`LEXORA_LOCAL_CHAT_ERROR:${code}:0`)
    const wrapped = `Error invoking remote method 'lexora:buddy:spaces:archive': Error: ${formatLocalChatPublicError({ code, retryable: false })}`
    expect(parseLocalChatPublicError(wrapped)).toEqual({ code, retryable: false })
  })

  it.each(SPACE_ARCHIVE_CODES)('reads %s from direct code, JSON-RPC error data and cause chains', (code) => {
    expect(readLocalChatErrorCode({ code })).toBe(code)
    expect(readLocalChatErrorCode({ code: -32_000, data: { code, retryable: false } })).toBe(code)
    expect(readLocalChatErrorCode(new Error('rpc failed', { cause: { data: { code } } }))).toBe(code)
  })
})
