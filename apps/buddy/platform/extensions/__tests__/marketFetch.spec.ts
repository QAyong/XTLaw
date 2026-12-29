import { Buffer } from 'node:buffer'
import { generateKeyPairSync, sign } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { extensionCatalogSchema, extensionPacksSchema, EXTENSION_CATALOG_URL as index, EXTENSION_PACKS_URL as packs } from '../../../shared/extensions/extensionCatalog'
import { DEFAULT_DOWNLOAD_SETTINGS } from '../../../shared/network/downloadSettings'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const initial = JSON.stringify({ schemaVersion: 1, plugins: [] })
const updated = JSON.stringify({ schemaVersion: 1, plugins: [{ id: 'new' }] })
const shelf = JSON.stringify({ schemaVersion: 1, packs: [] })
const signature = (text: string) => sign(null, Buffer.from(text), privateKey)
const settings = DEFAULT_DOWNLOAD_SETTINGS
const [first, second] = settings.proxies.map(item => item.url)

vi.doMock('../marketTrust.json', () => ({
  default: {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    bootstrap: { 'index.json': signature(initial).toString('base64'), 'packs.json': signature(shelf).toString('base64') },
  },
}))

afterEach(() => vi.restoreAllMocks())

async function load(get: (url: string, init: { signal: AbortSignal }) => Promise<Response>, url = index, config = settings, signal = new AbortController().signal) {
  const { fetchMarketFile } = await import('../marketFetch')
  return fetchMarketFile(get, url, config, signal, json => url === packs ? extensionPacksSchema.parse(json) : extensionCatalogSchema.parse(json))
}

it('uses the first mirror without an extra request for both bootstrap files', async () => {
  const get = vi.fn(async (url: string) => new Response(url.endsWith('packs.json') ? shelf : initial))
  await expect(load(get)).resolves.toEqual(JSON.parse(initial))
  await expect(load(get, packs)).resolves.toEqual(JSON.parse(shelf))
  expect(get.mock.calls.map(([url]) => url)).toEqual([`${first}${index}`, `${first}${packs}`])
})

it('rejects altered content, then accepts a later release with a detached signature on the next mirror', async () => {
  const get = vi.fn(async (url: string) => {
    if (url.endsWith('.sig'))
      return new Response(new Uint8Array(signature(updated)))
    return new Response(url.startsWith(first!) ? updated.replace('new', 'altered') : updated)
  })
  await expect(load(get)).resolves.toEqual(JSON.parse(updated))
  expect(get.mock.calls.map(([url]) => url)).toEqual([`${first}${index}`, `${first}${index}.sig`, `${second}${index}`, `${second}${index}.sig`])
})

it('skips an error page, a signed schema mismatch and an HTTP failure before using the origin', async () => {
  const get = vi.fn(async (url: string) => {
    if (url === index)
      return new Response(updated)
    if (url.startsWith(first!))
      return new Response('<html>blocked</html>')
    if (url.startsWith(second!))
      return new Response(url.endsWith('.sig') ? new Uint8Array(signature(shelf)) : shelf)
    return new Response(null, { status: 503 })
  })
  await expect(load(get)).resolves.toEqual(JSON.parse(updated))
  expect(get.mock.calls.at(-1)?.[0]).toBe(index)
})

it('does not expose custom URLs to mirrors or use mirrors when disabled', async () => {
  const get = vi.fn(async (_url: string) => new Response(initial))
  const custom = `${index}?channel=test`
  await load(get, custom)
  await load(get, index, { ...settings, enabled: false })
  expect(get.mock.calls.map(args => args.at(0))).toEqual([custom, index])
})

it('never treats an origin redirect to another host as an authenticated catalog', async () => {
  const get = vi.fn(async () => Response.redirect('https://example.org/index.json'))
  await expect(load(get, index, { ...settings, enabled: false })).rejects.toThrow('EXTENSION_CATALOG_UNAVAILABLE')
  expect(get).toHaveBeenCalledTimes(1)
})

it('shares one timeout between a mirror and its signature and falls back on timeout', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  const expired = new AbortController()
  timeout.mockReturnValueOnce(expired.signal)
  const get = vi.fn(async (url: string, { signal }: { signal: AbortSignal }) => {
    if (url.endsWith('.sig')) {
      expired.abort()
      signal.throwIfAborted()
    }
    return new Response(url.startsWith(first!) ? updated : initial)
  })
  await expect(load(get)).resolves.toEqual(JSON.parse(initial))
  expect(get.mock.calls[0]?.[1].signal).toBe(get.mock.calls[1]?.[1].signal)
  expect(get.mock.calls[2]?.[0]).toBe(`${second}${index}`)
  expect(timeout.mock.calls[0]?.[0]).toBeLessThanOrEqual(5000)
})

it('aborts all remaining routes when disposed', async () => {
  const controller = new AbortController()
  const get = vi.fn(async () => {
    controller.abort()
    throw new Error('offline')
  })
  await expect(load(get, index, settings, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(get).toHaveBeenCalledTimes(1)
})
