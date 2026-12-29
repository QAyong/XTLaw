import type { SpawnWsl } from '../wslProcess'
import { Buffer } from 'node:buffer'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BuddyAgentRunError } from '../../runs/runError'
import { ensureWslReady } from '../ensureWslReady'

const spawnWslMock = vi.hoisted(() => vi.fn())

vi.mock('../wslProcess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../wslProcess')>()
  return { ...actual, spawnWsl: spawnWslMock }
})

const distribution = 'Ubuntu-24.04'

function createFakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    stdout: PassThrough
    stderr: PassThrough
    kill: ReturnType<typeof vi.fn<(signal?: string) => boolean>>
  }
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = vi.fn<(signal?: string) => boolean>(() => true)
  return child
}

type FakeChild = ReturnType<typeof createFakeChild>

let spawned: FakeChild[]

beforeEach(() => {
  spawned = []
  spawnWslMock.mockReset()
  spawnWslMock.mockImplementation(((_executable: string, _args: string[]) => {
    const child = createFakeChild()
    spawned.push(child)
    return child as unknown as ReturnType<SpawnWsl>
  }) as SpawnWsl)
})

afterEach(() => {
  vi.useRealTimers()
})

function utf16(text: string): Buffer {
  return Buffer.from(text, 'utf16le')
}

function closeChild(child: FakeChild, code: number, stdout?: Buffer | string, stderr?: Buffer | string) {
  if (stdout !== undefined)
    child.stdout.write(stdout)
  if (stderr !== undefined)
    child.stderr.write(stderr)
  child.emit('close', code)
}

async function expectFailure(pending: Promise<void>, code: 'WSL_START_TIMEOUT' | 'WSL_UNAVAILABLE') {
  let caught: unknown
  try {
    await pending
  }
  catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(BuddyAgentRunError)
  expect((caught as BuddyAgentRunError).code).toBe(code)
}

describe('ensureWslReady wake', () => {
  it('runs wsl.exe --distribution <name> --exec /bin/true without a shell string and resolves on silent exit 0', async () => {
    const pending = ensureWslReady(distribution, 'wake')
    expect(spawned).toHaveLength(1)
    const [executable, args] = spawnWslMock.mock.calls[0] as [string, string[]]
    expect(executable).toMatch(/wsl\.exe$/i)
    expect(args).toEqual(['--distribution', distribution, '--exec', '/bin/true'])

    closeChild(spawned[0]!, 0)
    await expect(pending).resolves.toBeUndefined()
  })

  it('allows non-fatal wsl: warnings on stderr with exit code 0', async () => {
    const pending = ensureWslReady(distribution, 'wake')
    closeChild(spawned[0]!, 0, undefined, utf16('wsl: 检测到 localhost 代理配置，但未将其镜像到 WSL。\r\n'))
    await expect(pending).resolves.toBeUndefined()
  })

  it('passes shell metacharacters as one argv element without invoking a shell', async () => {
    const tricky = 'Ubuntu; $(touch /tmp/pwn) & echo "x"'
    const pending = ensureWslReady(tricky, 'wake')
    expect(spawnWslMock.mock.calls[0]?.[1]).toEqual(['--distribution', tricky, '--exec', '/bin/true'])
    closeChild(spawned[0]!, 0)
    await expect(pending).resolves.toBeUndefined()
  })

  it.each(['--exec', '-d', '--shutdown', '', '   ', ' Ubuntu-24.04', 'Ubuntu-24.04 ', 'Ubuntu\0x', 'Ubuntu\n--exec', 'a'.repeat(256)])(
    'rejects invalid or option-like distribution %j before spawning',
    async (invalid) => {
      await expectFailure(ensureWslReady(invalid, 'wake'), 'WSL_UNAVAILABLE')
      expect(spawned).toHaveLength(0)
    },
  )

  it('rejects a non-zero exit code (including Windows 0xFFFFFFFF) as WSL_UNAVAILABLE', async () => {
    const first = ensureWslReady(distribution, 'wake')
    const firstFailure = expectFailure(first, 'WSL_UNAVAILABLE')
    closeChild(spawned[0]!, 4294967295, utf16('There is no distribution with the supplied name.\r\n'))
    await firstFailure

    const second = ensureWslReady(distribution, 'wake')
    const secondFailure = expectFailure(second, 'WSL_UNAVAILABLE')
    closeChild(spawned[1]!, 1, undefined, 'boom')
    await secondFailure
  })

  it('catches false success: exit 0 with UTF-16LE error on stdout, including Chinese-only text without NUL', async () => {
    const cases = [
      utf16('There is no distribution with the supplied name.\r\n'),
      utf16('不存在具有所提供名称的分发。\r\n'),
      utf16('分发不存在'),
      Buffer.from('不存在具有所提供名称的分发。\r\nError code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND\r\n'),
    ]
    for (const output of cases) {
      const pending = ensureWslReady(distribution, 'wake')
      const failure = expectFailure(pending, 'WSL_UNAVAILABLE')
      closeChild(spawned.at(-1)!, 0, output)
      await failure
    }
    expect(spawnWslMock).toHaveBeenCalledTimes(cases.length)
  })

  it('catches false success: exit 0 with a relay error or UTF-16 fatal error on stderr', async () => {
    const relayUtf16 = utf16('<3>WSL (1086755 - Relay) ERROR: CreateProcessCommon:875: failed\r\n')
    const first = ensureWslReady(distribution, 'wake')
    const firstFailure = expectFailure(first, 'WSL_UNAVAILABLE')
    closeChild(spawned[0]!, 0, undefined, relayUtf16)
    await firstFailure

    const second = ensureWslReady(distribution, 'wake')
    const secondFailure = expectFailure(second, 'WSL_UNAVAILABLE')
    closeChild(spawned[1]!, 0, undefined, utf16('不存在具有所提供名称的分发。\r\n'))
    await secondFailure
  })

  it('maps spawn exceptions and child error events to WSL_UNAVAILABLE and clears in-flight state', async () => {
    spawnWslMock.mockImplementationOnce(() => {
      throw Object.assign(new Error('spawn wsl.exe ENOENT'), { code: 'ENOENT' })
    })
    await expectFailure(ensureWslReady(distribution, 'wake'), 'WSL_UNAVAILABLE')

    const pending = ensureWslReady(distribution, 'wake')
    const failure = expectFailure(pending, 'WSL_UNAVAILABLE')
    spawned[0]!.emit('error', Object.assign(new Error('spawn wsl.exe ENOENT'), { code: 'ENOENT' }))
    spawned[0]!.emit('close', -2)
    await failure

    const retry = ensureWslReady(distribution, 'wake')
    expect(spawned).toHaveLength(2)
    closeChild(spawned[1]!, 0)
    await expect(retry).resolves.toBeUndefined()
  })

  it('kills a hung wake process at 10s with WSL_START_TIMEOUT and ignores its late close', async () => {
    vi.useFakeTimers()
    const pending = ensureWslReady(distribution, 'wake')
    const failure = expectFailure(pending, 'WSL_START_TIMEOUT')
    let settled = false
    void pending.then(() => {
      settled = true
    }, () => {
      settled = true
    })
    const child = spawned[0]!

    await vi.advanceTimersByTimeAsync(9_999)
    expect(settled).toBe(false)
    expect(child.kill).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await failure
    expect(child.kill).toHaveBeenCalledTimes(1)
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
    expect(settled).toBe(true)

    // A late close after timeout must not turn the result into a success or leave state stuck.
    closeChild(child, 0)
    const retry = ensureWslReady(distribution, 'wake')
    expect(spawned).toHaveLength(2)
    closeChild(spawned[1]!, 0)
    await expect(retry).resolves.toBeUndefined()
  })

  it('still rejects with WSL_START_TIMEOUT when kill throws on timeout', async () => {
    vi.useFakeTimers()
    const pending = ensureWslReady(distribution, 'wake')
    const failure = expectFailure(pending, 'WSL_START_TIMEOUT')
    spawned[0]!.kill.mockImplementation(() => {
      throw new Error('already gone')
    })
    await vi.advanceTimersByTimeAsync(10_000)
    await failure
  })

  it('stops and rejects runaway output instead of buffering without bound', async () => {
    const pending = ensureWslReady(distribution, 'wake')
    const failure = expectFailure(pending, 'WSL_UNAVAILABLE')
    const child = spawned[0]!
    child.stdout.write(Buffer.alloc(70 * 1024, 0x61))
    await failure
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
  })
})

describe('ensureWslReady probe', () => {
  it('lists running distributions without starting one and matches exact names from UTF-16LE in odd-sized chunks', async () => {
    const pending = ensureWslReady(distribution, 'probe')
    expect(spawnWslMock.mock.calls[0]?.[1]).toEqual(['--list', '--running', '--quiet'])

    const bytes = utf16('Debian\r\nUbuntu-24.04\r\ndocker-desktop\r\n')
    const child = spawned[0]!
    for (let offset = 0; offset < bytes.length; offset += 3)
      child.stdout.write(bytes.subarray(offset, offset + 3))
    child.emit('close', 0)
    await expect(pending).resolves.toBeUndefined()
  })

  it('supports UTF-16LE with BOM and pure-CJK UTF-16LE names that contain no NUL bytes', async () => {
    const withBom = ensureWslReady(distribution, 'probe')
    closeChild(spawned[0]!, 0, Buffer.concat([Buffer.from([0xFF, 0xFE]), utf16(`${distribution}\r\n`)]))
    await expect(withBom).resolves.toBeUndefined()

    const cjkName = '发行版'
    const cjkPending = ensureWslReady(cjkName, 'probe')
    closeChild(spawned[1]!, 0, utf16(`${cjkName}\r\n`))
    await expect(cjkPending).resolves.toBeUndefined()
  })

  it('does not substring-match a prefix of another distribution name', async () => {
    const pending = ensureWslReady('Ubuntu', 'probe')
    const failure = expectFailure(pending, 'WSL_UNAVAILABLE')
    closeChild(spawned[0]!, 0, utf16(`${distribution}\r\n`))
    await failure
  })

  it('rejects WSL_UNAVAILABLE when the distribution is stopped, without waking it', async () => {
    const pending = ensureWslReady(distribution, 'probe')
    const failure = expectFailure(pending, 'WSL_UNAVAILABLE')
    closeChild(spawned[0]!, 0, utf16('Debian\r\n'))
    await failure
    expect(spawnWslMock).toHaveBeenCalledTimes(1)
    expect(spawnWslMock.mock.calls[0]?.[1]).toEqual(['--list', '--running', '--quiet'])
  })

  it('treats exit 0 relay errors and false-success error text in the list output as WSL_UNAVAILABLE', async () => {
    const first = ensureWslReady(distribution, 'probe')
    const firstFailure = expectFailure(first, 'WSL_UNAVAILABLE')
    closeChild(spawned[0]!, 0, utf16(`${distribution}\r\n`), utf16('<3>WSL (42 - Relay) ERROR: service unavailable\r\n'))
    await firstFailure

    const second = ensureWslReady(distribution, 'probe')
    const secondFailure = expectFailure(second, 'WSL_UNAVAILABLE')
    closeChild(spawned[1]!, 0, utf16('Error code: Wsl/Service/WSL_E_SERVICE_DISABLED\r\n'))
    await secondFailure
  })

  it('times out probe after 2s, kills wsl.exe and rejects WSL_UNAVAILABLE', async () => {
    vi.useFakeTimers()
    const pending = ensureWslReady(distribution, 'probe')
    const failure = expectFailure(pending, 'WSL_UNAVAILABLE')
    let settled = false
    void pending.then(() => {
      settled = true
    }, () => {
      settled = true
    })
    const child = spawned[0]!

    await vi.advanceTimersByTimeAsync(1_999)
    expect(settled).toBe(false)
    expect(child.kill).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await failure
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')

    const retry = ensureWslReady(distribution, 'probe')
    expect(spawned).toHaveLength(2)
    closeChild(spawned[1]!, 0, utf16(`${distribution}\r\n`))
    await expect(retry).resolves.toBeUndefined()
  })
})

describe('ensureWslReady concurrency and validation', () => {
  it('coalesces concurrent wake calls for the same distribution and starts fresh afterwards', async () => {
    const first = ensureWslReady(distribution, 'wake')
    const second = ensureWslReady(distribution, 'wake')
    const third = ensureWslReady(distribution, 'wake')
    expect(first).toBe(second)
    expect(second).toBe(third)
    expect(spawned).toHaveLength(1)

    closeChild(spawned[0]!, 0)
    await expect(Promise.all([first, second, third])).resolves.toEqual([undefined, undefined, undefined])

    const after = ensureWslReady(distribution, 'wake')
    expect(after).not.toBe(first)
    expect(spawned).toHaveLength(2)
    closeChild(spawned[1]!, 0)
    await expect(after).resolves.toBeUndefined()
  })

  it('coalesces failed requests for all waiters and clears the entry for retry', async () => {
    const first = ensureWslReady(distribution, 'wake')
    const second = ensureWslReady(distribution, 'wake')
    const one = expectFailure(first, 'WSL_UNAVAILABLE')
    const two = expectFailure(second, 'WSL_UNAVAILABLE')
    closeChild(spawned[0]!, 1)
    await Promise.all([one, two])

    const retry = ensureWslReady(distribution, 'wake')
    expect(spawned).toHaveLength(2)
    closeChild(spawned[1]!, 0)
    await expect(retry).resolves.toBeUndefined()
  })

  it('keeps concurrent calls for different distributions separate', async () => {
    const ubuntu = ensureWslReady('Ubuntu-24.04', 'wake')
    const debian = ensureWslReady('Debian', 'wake')
    expect(spawned).toHaveLength(2)
    expect(spawnWslMock.mock.calls.map(call => (call[1] as string[])[1])).toEqual(['Ubuntu-24.04', 'Debian'])

    closeChild(spawned[1]!, 0)
    closeChild(spawned[0]!, 0)
    await expect(Promise.all([ubuntu, debian])).resolves.toEqual([undefined, undefined])
  })

  it('coalesces concurrent probes for the same distribution', async () => {
    const first = ensureWslReady(distribution, 'probe')
    const second = ensureWslReady(distribution, 'probe')
    expect(first).toBe(second)
    expect(spawned).toHaveLength(1)
    closeChild(spawned[0]!, 0, utf16(`${distribution}\r\n`))
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined])
  })

  it('does not let an in-flight failing probe block or fail a wake for the same distribution', async () => {
    const probe = ensureWslReady(distribution, 'probe')
    const wake = ensureWslReady(distribution, 'wake')
    expect(spawned).toHaveLength(2)
    expect(spawnWslMock.mock.calls[0]?.[1]).toEqual(['--list', '--running', '--quiet'])
    expect(spawnWslMock.mock.calls[1]?.[1]).toEqual(['--distribution', distribution, '--exec', '/bin/true'])

    const probeFailure = expectFailure(probe, 'WSL_UNAVAILABLE')
    closeChild(spawned[0]!, 0, utf16('Debian\r\n'))
    await probeFailure

    closeChild(spawned[1]!, 0)
    await expect(wake).resolves.toBeUndefined()
  })

  it('does not let a probe piggyback on an in-flight wake without checking the running list', async () => {
    const wake = ensureWslReady(distribution, 'wake')
    const probe = ensureWslReady(distribution, 'probe')
    expect(spawned).toHaveLength(2)
    expect(spawnWslMock.mock.calls[1]?.[1]).toEqual(['--list', '--running', '--quiet'])

    const probeFailure = expectFailure(probe, 'WSL_UNAVAILABLE')
    closeChild(spawned[1]!, 0, utf16('Debian\r\n'))
    await probeFailure

    closeChild(spawned[0]!, 0)
    await expect(wake).resolves.toBeUndefined()
  })

  it('rejects an unknown mode at runtime without spawning', async () => {
    await expectFailure(ensureWslReady(distribution, 'invalid' as 'wake'), 'WSL_UNAVAILABLE')
    expect(spawned).toHaveLength(0)
  })
})
