import { afterEach, expect, it, vi } from 'vitest'
import { AVATAR_PROTOCOL } from '../../../shared/platform/desktopSchemes'
import { avatarSchemePrivileges, installAvatarProtocol } from '../avatarProtocol'

const protocol = vi.hoisted(() => ({
  handle: vi.fn<(scheme: string, handler: (request: Request) => Promise<Response>) => void>(),
  unhandle: vi.fn(),
}))
vi.mock('electron', () => ({ protocol }))

afterEach(() => vi.clearAllMocks())

it('serves binary avatar images through the desktop scheme and coalesces concurrent reads', async () => {
  const bytes = new Uint8Array([80, 78, 71])
  const request = vi.fn().mockResolvedValue({ mimeType: 'image/png', bytes })
  const dispose = installAvatarProtocol({ request })
  const [scheme, handle] = protocol.handle.mock.calls[0]!
  const hash = 'a'.repeat(64)
  const url = `xtlaw-avatar://image/${hash}`

  expect(avatarSchemePrivileges.scheme).toBe(AVATAR_PROTOCOL)
  expect(scheme).toBe('xtlaw-avatar')
  const responses = await Promise.all([handle(new Request(url)), handle(new Request(url))])
  expect(request).toHaveBeenCalledExactlyOnceWith('buddies.readAvatar', { id: `image:${hash}` })
  for (const response of responses) {
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
  }
  expect((await handle(new Request('xtlaw-avatar://image/invalid'))).status).toBe(400)
  expect((await handle(new Request(url, { method: 'POST' }))).status).toBe(405)
  dispose()
  expect(protocol.unhandle).toHaveBeenCalledWith(AVATAR_PROTOCOL)
})
