import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BuddyAgentRunError } from '../../../runs/runError'
import { sessionDirectoryVerifier } from '../verifySessionDirectory'

const mocks = vi.hoisted(() => ({ ready: vi.fn(), realpath: vi.fn(), stat: vi.fn(), report: vi.fn() }))
vi.mock('node:os', async original => ({ ...await original<typeof import('node:os')>(), platform: () => 'win32' }))
vi.mock('node:fs/promises', async original => ({ ...await original<typeof import('node:fs/promises')>(), realpath: mocks.realpath, stat: mocks.stat }))
vi.mock('../../../wsl/ensureWslReady', () => ({ ensureWslReady: mocks.ready }))

const root = String.raw`\\wsl.localhost\Ubuntu-24.04\home\private`
const binding = { root, canonicalRoot: root }
const verify = sessionDirectoryVerifier(false, mocks.report)

beforeEach(() => {
  vi.resetAllMocks()
  mocks.realpath.mockImplementation(async path => path)
  mocks.stat.mockResolvedValue({ isDirectory: () => true })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('session directory verification', () => {
  it('leaves ordinary Windows and network paths alone', async () => {
    for (const path of ['C:/work', '//server/work'])
      await verify({ root: path, canonicalRoot: path })
    expect(mocks.ready).not.toHaveBeenCalled()
    expect(mocks.stat).toHaveBeenCalledTimes(2)
  })

  it('wakes once, retries a transient failure and never logs the path', async () => {
    mocks.realpath.mockRejectedValueOnce({ code: 'EIO' })
    await expect(verify(binding)).resolves.toBe(binding)
    expect(mocks.ready).toHaveBeenCalledExactlyOnceWith('Ubuntu-24.04', 'wake')
    expect(mocks.report).toHaveBeenLastCalledWith(expect.objectContaining({ event: 'wsl.directory.ready', attempt: 2 }))
    expect(JSON.stringify(mocks.report.mock.calls)).not.toContain('private')
  })

  it('does not touch a stopped distribution while previewing', async () => {
    mocks.ready.mockRejectedValueOnce(new BuddyAgentRunError('WSL_UNAVAILABLE'))
    await expect(sessionDirectoryVerifier(true, mocks.report)(binding)).rejects.toMatchObject({ code: 'WSL_UNAVAILABLE' })
    expect(mocks.ready).toHaveBeenCalledExactlyOnceWith('Ubuntu-24.04', 'probe')
    expect(mocks.realpath).not.toHaveBeenCalled()
  })

  it('preserves authorization failures and does not follow a changed target', async () => {
    mocks.realpath.mockResolvedValueOnce('C:/other')
    await expect(verify(binding)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    expect(mocks.stat).not.toHaveBeenCalled()
    mocks.stat.mockResolvedValueOnce({ isDirectory: () => false })
    await expect(verify(binding)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
  })

  it.each([['ENOENT', 3], ['EACCES', 1]] as const)('bounds %s failures', async (code, attempts) => {
    mocks.stat.mockRejectedValue({ code })
    await expect(verify(binding)).rejects.toMatchObject({ code: 'WSL_DIRECTORY_UNAVAILABLE' })
    expect(mocks.stat).toHaveBeenCalledTimes(attempts)
  })

  it('includes wake time in the deadline and never retries a hanging UNC lookup', async () => {
    vi.useFakeTimers()
    mocks.ready.mockImplementation(() => new Promise(resolve => setTimeout(resolve, 9000)))
    mocks.realpath.mockImplementation(() => new Promise(() => {}))
    const check = expect(verify(binding)).rejects.toMatchObject({ code: 'WSL_DIRECTORY_UNAVAILABLE' })
    await vi.advanceTimersByTimeAsync(15_000)
    await check
    expect(mocks.realpath).toHaveBeenCalledTimes(1)
  })
})
