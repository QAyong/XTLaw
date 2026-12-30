import type { JsonValue } from '../workbench/workbenchState'
import type { ExtensionDocument, ExtensionDocumentWrite } from './extensionDocuments'

type Request = (method: string, params?: JsonValue) => Promise<unknown>
interface Bytes { data: Blob | Uint8Array | ArrayBuffer, signal?: AbortSignal }

export function createExtensionDocumentClient(request: Request) {
  // Keep helpers and constants inside this function: hosts may inject the client via createExtensionDocumentClient.toString().
  const maxDocumentBytes = 256 * 1024 * 1024
  const readChunkBytes = 128 * 1024
  const maxChunkBase64Length = Math.ceil(readChunkBytes / 3) * 4
  const write = async (input: Omit<ExtensionDocumentWrite, 'size' | 'operationId'>, options: Bytes): Promise<ExtensionDocument | null> => {
    const blob = options.data instanceof Blob ? options.data : new Blob([options.data as Uint8Array<ArrayBuffer> | ArrayBuffer])
    options.signal?.throwIfAborted()
    const id = await request('documents.beginWrite', { ...input, size: blob.size, operationId: crypto.randomUUID() }) as string | null
    if (!id)
      return null
    const cancel = () => {
      void request('documents.cancelWrite', { id }).catch(() => {})
    }
    options.signal?.addEventListener('abort', cancel, { once: true })
    try {
      for (let offset = 0; offset < blob.size; offset += 96 * 1024) {
        options.signal?.throwIfAborted()
        const bytes = new Uint8Array(await blob.slice(offset, offset + 96 * 1024).arrayBuffer())
        await request('documents.writeChunk', { id, offset, base64: btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')) })
      }
      options.signal?.throwIfAborted()
      return await request('documents.commitWrite', { id }) as ExtensionDocument
    }
    catch (error) {
      await request('documents.cancelWrite', { id }).catch(() => {})
      throw error
    }
    finally {
      options.signal?.removeEventListener('abort', cancel)
    }
  }
  return Object.freeze({
    pick: (options: { filters?: { name: string, extensions: string[] }[] } = {}) => request('documents.pick', options),
    open: (resource: { id: string }) => request('documents.open', { resourceId: resource.id }),
    resume: (document: { id: string }) => request('documents.resume', { id: document.id }),
    list: () => request('documents.list'),
    read: async (document: { id: string }, options: { recovery?: boolean, signal?: AbortSignal } = {}) => {
      const nativeFromBase64 = (Uint8Array as unknown as { fromBase64?: (base64: string) => Uint8Array }).fromBase64
      const nativeSetFromBase64 = (Uint8Array.prototype as { setFromBase64?: (this: Uint8Array, base64: string) => { read: number, written: number } }).setFromBase64
      const fromBase64 = typeof nativeFromBase64 === 'function' ? nativeFromBase64.bind(Uint8Array) : undefined
      const setFromBase64 = typeof nativeSetFromBase64 === 'function' ? nativeSetFromBase64 : undefined
      let result = new Uint8Array(0)
      let expectedSize = -1
      let offset = 0
      let contentVersion: string | undefined
      for (;;) {
        options.signal?.throwIfAborted()
        const part = await request('documents.readBytes', { id: document.id, offset, length: readChunkBytes, recovery: options.recovery ?? true, ...(contentVersion ? { contentVersion } : {}) }) as { base64: string, size: number, eof: boolean, contentVersion: string } | null
        options.signal?.throwIfAborted()
        if (!part || typeof part.base64 !== 'string' || typeof part.eof !== 'boolean' || !Number.isSafeInteger(part.size) || part.size < 0 || part.size > maxDocumentBytes || part.base64.length > maxChunkBase64Length)
          throw new Error('EXTENSION_DOCUMENT_SIZE_LIMIT')
        if (typeof part.contentVersion !== 'string' || !part.contentVersion || (contentVersion !== undefined && part.contentVersion !== contentVersion))
          throw new Error('FILE_CONFLICT')
        if (expectedSize < 0) {
          expectedSize = part.size
          result = new Uint8Array(expectedSize)
        }
        else if (part.size !== expectedSize) {
          throw new Error('EXTENSION_DOCUMENT_SIZE_LIMIT')
        }
        contentVersion = part.contentVersion
        const capacity = expectedSize - offset
        const base64Length = part.base64.length
        const expectedBytes = Math.floor(base64Length * 3 / 4) - (part.base64.endsWith('==') ? 2 : part.base64.endsWith('=') ? 1 : 0)
        if (expectedBytes < 0 || expectedBytes > capacity || expectedBytes > readChunkBytes || (part.eof ? offset + expectedBytes !== expectedSize : expectedBytes === 0))
          throw new Error('EXTENSION_DOCUMENT_SIZE_LIMIT')
        let written = 0
        if (setFromBase64) {
          const decoded = setFromBase64.call(result.subarray(offset, expectedSize), part.base64)
          written = decoded.written
          if (decoded.read !== base64Length)
            throw new Error('EXTENSION_DOCUMENT_SIZE_LIMIT')
        }
        else if (fromBase64) {
          const bytes = fromBase64(part.base64)
          written = bytes.byteLength
          if (written === expectedBytes)
            result.set(bytes, offset)
        }
        else {
          const binary = atob(part.base64)
          written = binary.length
          if (written === expectedBytes) {
            for (let index = 0; index < written; index++)
              result[offset + index] = binary.charCodeAt(index)
          }
        }
        if (written !== expectedBytes)
          throw new Error('EXTENSION_DOCUMENT_SIZE_LIMIT')
        offset += written
        if (part.eof)
          break
      }
      options.signal?.throwIfAborted()
      return result
    },
    create: (options: Bytes & { name: string }) => write({ mode: 'create', name: options.name, version: null }, options),
    save: (document: ExtensionDocument, options: Bytes) => write({ mode: 'save', id: document.id, version: document.version, revision: document.revision }, options),
    saveAs: (options: Bytes & { name: string }) => write({ mode: 'saveAs', name: options.name, version: null }, options),
    backup: (document: ExtensionDocument, options: Bytes) => write({ mode: 'draft', id: document.id, version: document.version, revision: document.revision }, options),
    status: (document: { id: string }) => request('documents.status', { id: document.id }),
    discardRecovery: (document: { id: string }) => request('documents.discardRecovery', { id: document.id }),
    close: (document: { id: string }) => request('documents.close', { id: document.id }),
    forget: (document: { id: string }) => request('documents.forget', { id: document.id }),
    reveal: (document: { id: string }) => request('documents.reveal', { id: document.id }),
  })
}
