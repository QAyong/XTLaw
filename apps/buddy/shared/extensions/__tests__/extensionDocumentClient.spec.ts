import type { JsonValue } from '../../workbench/workbenchState'
import { Buffer } from 'node:buffer'
import { runInThisContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createExtensionDocumentClient } from '../extensionDocumentClient'

const CHUNK_BYTES = 128 * 1024
const VERSION = 'a'.repeat(64)
const OTHER_VERSION = 'b'.repeat(64)
const DOC_ID = '00000000-0000-4000-8000-000000000001'

interface ReadParams {
  id: string
  offset: number
  length: number
  recovery: boolean
  contentVersion?: string
}

type DecoderMode = 'set' | 'from' | 'fallback'

afterEach(() => {
  vi.restoreAllMocks()
})

function binaryBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  for (let index = 0; index < length; index++)
    bytes[index] = (index * 31 + (index >>> 8) * 17) & 0xFF
  return bytes
}

function base64Of(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

function readPart(bytes: Uint8Array, params: ReadParams, contentVersion = VERSION) {
  const end = Math.min(bytes.length, params.offset + params.length)
  const slice = params.offset >= bytes.length ? new Uint8Array(0) : bytes.subarray(params.offset, end)
  return {
    base64: base64Of(slice),
    size: bytes.length,
    eof: params.offset + slice.length >= bytes.length,
    contentVersion,
  }
}

function createSource(bytes: Uint8Array, contentVersion = VERSION) {
  const calls: ReadParams[] = []
  const request = vi.fn(async (method: string, params?: JsonValue) => {
    if (method !== 'documents.readBytes')
      throw new Error(`Unexpected method ${method}`)
    const input = params as unknown as ReadParams
    calls.push(input)
    if (input.contentVersion && input.contentVersion !== contentVersion)
      throw new Error('FILE_CONFLICT')
    return readPart(bytes, input, contentVersion)
  })
  return { calls, request }
}

async function withDecoders<T>(mode: DecoderMode, run: () => Promise<T>): Promise<T> {
  const setDescriptor = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'setFromBase64')
  const fromDescriptor = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64')
  try {
    if (mode !== 'set')
      Reflect.defineProperty(Uint8Array.prototype, 'setFromBase64', { configurable: true, writable: true, value: undefined })
    if (mode === 'fallback')
      Reflect.defineProperty(Uint8Array, 'fromBase64', { configurable: true, writable: true, value: undefined })
    return await run()
  }
  finally {
    if (setDescriptor)
      Reflect.defineProperty(Uint8Array.prototype, 'setFromBase64', setDescriptor)
    if (fromDescriptor)
      Reflect.defineProperty(Uint8Array, 'fromBase64', fromDescriptor)
  }
}

describe('createExtensionDocumentClient.read', () => {
  it('reads multi-chunk working copies with protocol limits, recovery flag and pinned contentVersion', async () => {
    const bytes = binaryBytes(3 * CHUNK_BYTES + 12345)
    const { calls, request } = createSource(bytes)
    const documents = createExtensionDocumentClient(request)

    const result = await documents.read({ id: DOC_ID })
    expect(result).toBeInstanceOf(Uint8Array)
    expect(result.byteLength).toBe(bytes.length)
    expect(Buffer.from(result).equals(Buffer.from(bytes))).toBe(true)
    expect(calls.map(call => call.offset)).toEqual([0, CHUNK_BYTES, 2 * CHUNK_BYTES, 3 * CHUNK_BYTES])
    expect(calls.every(call => call.length === CHUNK_BYTES)).toBe(true)
    expect(calls.every(call => call.recovery === true)).toBe(true)
    expect('contentVersion' in calls[0]!).toBe(false)
    for (const call of calls.slice(1))
      expect(call.contentVersion).toBe(VERSION)

    await documents.read({ id: DOC_ID }, { recovery: false })
    expect(calls[4]!.recovery).toBe(false)
  })

  it('prefers setFromBase64 and decodes each chunk straight into one preallocated buffer', async () => {
    const bytes = binaryBytes(2 * CHUNK_BYTES + 77)
    const { request } = createSource(bytes)
    const writes: Array<{ buffer: ArrayBufferLike, byteOffset: number }> = []
    const nativeSet = Uint8Array.prototype.setFromBase64
    vi.spyOn(Uint8Array.prototype, 'setFromBase64').mockImplementation(function (this: Uint8Array, base64: string) {
      writes.push({ buffer: this.buffer, byteOffset: this.byteOffset })
      return nativeSet.call(this, base64)
    })
    const atobSpy = vi.spyOn(globalThis, 'atob')
    const fromArraySpy = vi.spyOn(Uint8Array, 'from')
    const fromBase64Spy = vi.spyOn(Uint8Array, 'fromBase64')

    const result = await createExtensionDocumentClient(request).read({ id: DOC_ID })
    expect(Buffer.from(result).equals(Buffer.from(bytes))).toBe(true)
    expect(result.buffer.byteLength).toBe(bytes.length)
    expect(result.byteOffset).toBe(0)
    expect(writes.map(write => write.byteOffset)).toEqual([0, CHUNK_BYTES, 2 * CHUNK_BYTES])
    for (const write of writes)
      expect(write.buffer).toBe(result.buffer)
    expect(fromBase64Spy).not.toHaveBeenCalled()
    expect(atobSpy).not.toHaveBeenCalled()
    expect(fromArraySpy).not.toHaveBeenCalled()
  })

  it('uses native Uint8Array.fromBase64 when setFromBase64 is unavailable', async () => {
    const bytes = binaryBytes(2 * CHUNK_BYTES + 321)
    const { request } = createSource(bytes)
    await withDecoders('from', async () => {
      const atobSpy = vi.spyOn(globalThis, 'atob')
      const fromBase64Spy = vi.spyOn(Uint8Array, 'fromBase64')
      const result = await createExtensionDocumentClient(request).read({ id: DOC_ID })
      expect(fromBase64Spy).toHaveBeenCalledTimes(3)
      expect(Buffer.from(result).equals(Buffer.from(bytes))).toBe(true)
      expect(result.buffer.byteLength).toBe(bytes.length)
      expect(atobSpy).not.toHaveBeenCalled()
    })
  })

  it('uses a direct preallocated atob loop on legacy environments without Uint8Array.from callbacks or part arrays', async () => {
    const bytes = binaryBytes(2 * CHUNK_BYTES + 999)
    const { request } = createSource(bytes)
    await withDecoders('fallback', async () => {
      const fromSpy = vi.spyOn(Uint8Array, 'from')
      const result = await createExtensionDocumentClient(request).read({ id: DOC_ID })
      expect(result).toBeInstanceOf(Uint8Array)
      expect(Buffer.from(result).equals(Buffer.from(bytes))).toBe(true)
      expect(result.buffer.byteLength).toBe(bytes.length)
      expect(fromSpy).not.toHaveBeenCalled()
    })
  })

  it('reads an empty working copy in a single request', async () => {
    const { calls, request } = createSource(new Uint8Array(0))
    const result = await createExtensionDocumentClient(request).read({ id: DOC_ID })
    expect(result.byteLength).toBe(0)
    expect(calls).toHaveLength(1)
  })

  it('stays self-contained when injected via Function.prototype.toString across all decoder modes', async () => {
    const standaloneFactory = runInThisContext(`(${createExtensionDocumentClient.toString()})`) as typeof createExtensionDocumentClient
    const bytes = binaryBytes(2 * CHUNK_BYTES + 54321)
    for (const mode of ['set', 'from', 'fallback'] as const) {
      await withDecoders(mode, async () => {
        const { calls, request } = createSource(bytes)
        const client = standaloneFactory(request)
        expect(Object.isFrozen(client)).toBe(true)
        const result = await client.read({ id: DOC_ID }, { recovery: false })
        expect(Buffer.from(result).equals(Buffer.from(bytes))).toBe(true)
        expect(calls).toHaveLength(3)
      })
    }
  })

  it('rejects a response whose contentVersion differs from the pinned version even if the host does not throw', async () => {
    const bytes = binaryBytes(CHUNK_BYTES + 10)
    const calls: ReadParams[] = []
    const request = async (_method: string, params?: JsonValue) => {
      const input = params as unknown as ReadParams
      calls.push(input)
      return readPart(bytes, input, calls.length === 1 ? VERSION : OTHER_VERSION)
    }
    await expect(createExtensionDocumentClient(request).read({ id: DOC_ID })).rejects.toThrow('FILE_CONFLICT')
    expect(calls).toHaveLength(2)
    expect(calls[1]!.contentVersion).toBe(VERSION)
  })

  it('propagates host version conflicts without issuing further reads', async () => {
    const bytes = binaryBytes(3 * CHUNK_BYTES)
    const calls: number[] = []
    const request = async (_method: string, params?: JsonValue) => {
      const input = params as unknown as ReadParams
      calls.push(input.offset)
      if (input.offset > 0)
        throw new Error('FILE_CONFLICT')
      return readPart(bytes, input)
    }
    await expect(createExtensionDocumentClient(request).read({ id: DOC_ID })).rejects.toThrow('FILE_CONFLICT')
    expect(calls).toEqual([0, CHUNK_BYTES])
  })

  it.each([
    { label: 'above the 256 MiB cap', size: 256 * 1024 * 1024 + 1 },
    { label: 'negative', size: -1 },
    { label: 'fractional', size: 12.5 },
    { label: 'NaN', size: Number.NaN },
  ])('rejects an invalid declared size ($label) before allocating or decoding', async ({ size }) => {
    const setSpy = vi.spyOn(Uint8Array.prototype, 'setFromBase64')
    const fromSpy = vi.spyOn(Uint8Array, 'fromBase64')
    const atobSpy = vi.spyOn(globalThis, 'atob')
    const request = async () => ({ base64: '', size, eof: false, contentVersion: VERSION })
    await expect(createExtensionDocumentClient(request).read({ id: DOC_ID })).rejects.toThrow('EXTENSION_DOCUMENT_SIZE_LIMIT')
    expect(setSpy).not.toHaveBeenCalled()
    expect(fromSpy).not.toHaveBeenCalled()
    expect(atobSpy).not.toHaveBeenCalled()
  })

  const integrityCases: Array<{
    label: string
    error: string
    make: (bytes: Uint8Array) => (method: string, params?: JsonValue) => Promise<{ base64: string, size: number, eof: boolean, contentVersion: string }>
  }> = [
    {
      label: 'size changes between chunks',
      error: 'EXTENSION_DOCUMENT_SIZE_LIMIT',
      make: bytes => async (_method, params) => {
        const input = params as unknown as ReadParams
        const part = readPart(bytes, input)
        return input.offset === 0 ? part : { ...part, size: bytes.length + 1 }
      },
    },
    {
      label: 'eof arrives before declared size',
      error: 'EXTENSION_DOCUMENT_SIZE_LIMIT',
      make: bytes => async (_method, params) => {
        const input = params as unknown as ReadParams
        const slice = bytes.subarray(0, Math.min(bytes.length, input.length))
        return { base64: base64Of(slice), size: bytes.length, eof: true, contentVersion: VERSION }
      },
    },
    {
      label: 'chunk exceeds declared size',
      error: 'EXTENSION_DOCUMENT_SIZE_LIMIT',
      make: () => async () => ({ base64: base64Of(binaryBytes(4096)), size: 100, eof: true, contentVersion: VERSION }),
    },
    {
      label: 'non-eof empty chunk stalls progress',
      error: 'EXTENSION_DOCUMENT_SIZE_LIMIT',
      make: () => async () => ({ base64: '', size: 100, eof: false, contentVersion: VERSION }),
    },
    {
      label: 'chunk exceeds protocol chunk limit',
      error: 'EXTENSION_DOCUMENT_SIZE_LIMIT',
      make: () => async () => ({ base64: base64Of(binaryBytes(CHUNK_BYTES + 3)), size: CHUNK_BYTES * 4, eof: false, contentVersion: VERSION }),
    },
    {
      label: 'oversized base64 string',
      error: 'EXTENSION_DOCUMENT_SIZE_LIMIT',
      make: () => async () => ({ base64: 'A'.repeat(Math.ceil(CHUNK_BYTES / 3) * 4 + 4), size: CHUNK_BYTES * 4, eof: false, contentVersion: VERSION }),
    },
    {
      label: 'missing contentVersion',
      error: 'FILE_CONFLICT',
      make: () => async (_method, params) => ({ ...readPart(binaryBytes(16), params as unknown as ReadParams), contentVersion: '' }),
    },
  ]

  it.each(integrityCases)('rejects size or integrity violation ($label)', async ({ error, make }) => {
    const bytes = binaryBytes(CHUNK_BYTES * 3)
    await expect(createExtensionDocumentClient(make(bytes)).read({ id: DOC_ID })).rejects.toThrow(error)
  })

  it('rejects malformed base64 on native and fallback decoder paths alike', async () => {
    for (const mode of ['set', 'from', 'fallback'] as const) {
      await withDecoders(mode, async () => {
        for (const base64 of ['!!!!', 'YQ==AAAA', 'YQ=']) {
          const request = async () => ({ base64, size: 3, eof: true, contentVersion: VERSION })
          await expect(createExtensionDocumentClient(request).read({ id: DOC_ID })).rejects.toBeDefined()
        }
      })
    }
  })

  it('honors cancellation before the first request and after an in-flight request resolves', async () => {
    const bytes = binaryBytes(4 * CHUNK_BYTES)
    const reason = new Error('stop reading')

    const preAborted = new AbortController()
    preAborted.abort(reason)
    const beforeSource = createSource(bytes)
    await expect(createExtensionDocumentClient(beforeSource.request).read({ id: DOC_ID }, { signal: preAborted.signal })).rejects.toBe(reason)
    expect(beforeSource.calls).toHaveLength(0)

    const duringController = new AbortController()
    const duringCalls: number[] = []
    const duringRequest = async (_method: string, params?: JsonValue) => {
      const input = params as unknown as ReadParams
      duringCalls.push(input.offset)
      duringController.abort(reason)
      return readPart(bytes, input)
    }
    await expect(createExtensionDocumentClient(duringRequest).read({ id: DOC_ID }, { signal: duringController.signal })).rejects.toBe(reason)
    expect(duringCalls).toEqual([0])
  })

  it('honors cancellation between chunks before issuing the next read', async () => {
    const bytes = binaryBytes(3 * CHUNK_BYTES)
    const reason = new Error('stop between chunks')
    const controller = new AbortController()
    const nativeSet = Uint8Array.prototype.setFromBase64
    vi.spyOn(Uint8Array.prototype, 'setFromBase64').mockImplementation(function (this: Uint8Array, base64: string) {
      const result = nativeSet.call(this, base64)
      controller.abort(reason)
      return result
    })
    const { calls, request } = createSource(bytes)
    await expect(createExtensionDocumentClient(request).read({ id: DOC_ID }, { signal: controller.signal })).rejects.toBe(reason)
    expect(calls).toHaveLength(1)
  })
})
