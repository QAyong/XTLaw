import type { LocalChatIpcContext } from '../registrar'
import { describe, expect, it, vi } from 'vitest'
import { buddiesRpc, legacyBuddyProfileRpc } from '../../../../shared/buddies/buddyApi'
import { LOCAL_CHAT_IPC_CHANNELS } from '../../../shared/localChatApi'
import { registerBuddiesIpc } from '../buddies'

const decodable = new Set<string>()
vi.mock('electron', () => ({
  nativeImage: {
    createFromDataURL: (value: string) => ({
      isEmpty: () => !decodable.has(value),
      resize: () => ({ toDataURL: () => 'data:image/png;base64,UkVTSVpFRA==' }),
    }),
  },
}))
vi.mock('../../platform/systemProfile', () => ({ getSystemUserProfile: vi.fn() }))

function fixture(avatar: string) {
  const handlers = new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
  const request = vi.fn(async (contract: { method: string }, _input: unknown) => contract === buddiesRpc.list ? { buddies: [] } : {})
  const recordDiagnostic = vi.fn()
  const migrateAgentProfile = vi.fn(async (migrate: (profile: { name: string, avatar: string }) => Promise<void>) => {
    await migrate({ name: '小律', avatar })
  })
  registerBuddiesIpc({
    handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<unknown>) => handlers.set(channel, handler),
    request,
    options: { configStore: { migrateAgentProfile }, recordDiagnostic },
  } as unknown as LocalChatIpcContext)
  const invoke = (channel: string, input?: unknown) => handlers.get(channel)!({}, input)
  return { list: () => invoke(LOCAL_CHAT_IPC_CHANNELS.buddiesList), invoke, request, recordDiagnostic }
}

it.each([
  [LOCAL_CHAT_IPC_CHANNELS.buddiesCreate, buddiesRpc.create, { name: '头像测试' }],
  [LOCAL_CHAT_IPC_CHANNELS.buddiesUpdate, buddiesRpc.update, { buddyId: 'actor', expectedRevision: 1 }],
] as const)('packs renderer avatars as binary for %s', async (channel, contract, input) => {
  const f = fixture('')
  const avatar = 'data:image/png;base64,UE5H'

  await f.invoke(channel, { ...input, avatar, customAvatars: [avatar] })

  expect(f.request.mock.lastCall?.[0]).toBe(contract)
  const packed = contract.input.parse(f.request.mock.lastCall?.[1])
  expect(packed.avatar).toMatch(/^image:[a-f0-9]{64}$/)
  expect(packed.customAvatars).toEqual([packed.avatar])
  expect(packed.uploads).toEqual([{ mimeType: 'image/png', size: 3 }])
  expect(packed.bytes).toBeInstanceOf(Uint8Array)
  expect([...packed.bytes!]).toEqual([80, 78, 71])
})

describe('registerBuddiesIpc legacy identity migration', () => {
  it('keeps the legacy name and falls back to the default avatar when Electron cannot decode the image', async () => {
    const f = fixture('data:image/webp;base64,V0VCUA==')

    await expect(f.list()).resolves.toEqual({ buddies: [] })

    expect(f.request).toHaveBeenNthCalledWith(1, legacyBuddyProfileRpc, { name: '小律', avatar: null })
    expect(f.request).toHaveBeenNthCalledWith(2, buddiesRpc.list, {})
    expect(f.recordDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ event: 'buddy.legacy_avatar.dropped', errorCode: 'LEGACY_AGENT_AVATAR_INVALID' }))
  })

  it('converts a decodable legacy avatar without reporting a fallback', async () => {
    decodable.add('data:image/png;base64,UE5H')
    const f = fixture('data:image/png;base64,UE5H')

    await f.list()

    expect(f.request).toHaveBeenNthCalledWith(1, legacyBuddyProfileRpc, { name: '小律', avatar: 'data:image/png;base64,UkVTSVpFRA==' })
    expect(f.recordDiagnostic).not.toHaveBeenCalled()
  })
})
