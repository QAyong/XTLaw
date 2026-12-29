import type { DownloadSettings } from '../../shared/network/downloadSettings'
import { Buffer } from 'node:buffer'
import { createPublicKey, verify } from 'node:crypto'
import { EXTENSION_CATALOG_URL, EXTENSION_PACKS_URL } from '../../shared/extensions/extensionCatalog'
import { downloadRoutes } from '../../shared/network/downloadMirrors'
import { publicWebUrl, readResponseBytes } from '../network/publicWebTransport'
import trust from './marketTrust.json'

const key = createPublicKey({ key: Buffer.from(trust.publicKey, 'base64'), type: 'spki', format: 'der' })
type Get = (url: string, init: { signal: AbortSignal }) => Promise<Response>

async function fetchBytes(get: Get, url: string, limit: number, signal: AbortSignal, origin: string | null) {
  for (let redirects = 0; redirects < 5; redirects++) {
    signal.throwIfAborted()
    const parsed = publicWebUrl(url)
    if (parsed.protocol !== 'https:' || (origin && origin !== parsed.origin))
      throw new Error('EXTENSION_DOWNLOAD_URL_DENIED')
    const response = await get(parsed.href, { signal })
    if (response.ok)
      return readResponseBytes(response, limit, signal)
    await response.body?.cancel()
    const location = response.headers.get('location')
    if (!location || ![301, 302, 303, 307, 308].includes(response.status))
      break
    url = new URL(location, parsed).href
  }
  throw new Error('EXTENSION_DOWNLOAD_FAILED')
}

// Only the official public catalog may be forwarded to third parties. Never forward a custom URL or its query string.
export async function fetchMarketFile<T>(get: Get, url: string, settings: DownloadSettings | undefined, signal: AbortSignal, parse: (json: unknown) => T): Promise<T> {
  const official = url === EXTENSION_CATALOG_URL || url === EXTENSION_PACKS_URL
  const routes = official ? downloadRoutes(url, settings) : [url]
  const index = !url.endsWith('/packs.json')
  const limit = (index ? 2 : 1) * 1024 * 1024
  const bootstrap = Buffer.from(trust.bootstrap[index ? 'index.json' : 'packs.json'], 'base64')
  // Keep eight seconds of the shared twenty-second window for the origin even with many custom mirrors.
  const mirrorDeadline = performance.now() + 12_000
  for (const [i, route] of routes.entries()) {
    signal.throwIfAborted()
    const mirror = route !== url
    const remaining = mirrorDeadline - performance.now()
    if (mirror && remaining <= 0)
      continue
    const ms = mirror ? Math.min(5000, Math.ceil(remaining / (routes.length - i - 1))) : 8000
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(ms)])
    try {
      const bytes = await fetchBytes(get, route, limit, bounded, !mirror && official ? new URL(url).origin : null)
      // Reject HTML error pages before fetching a detached signature. Only verified JSON reaches the catalog parser.
      const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      // The initial release predates detached .sig files. Only its exact bytes pass the embedded signature.
      if (mirror && !verify(null, bytes, key, bootstrap)) {
        const signature = await fetchBytes(get, `${route}.sig`, 64, bounded, null)
        if (signature.length !== 64 || !verify(null, bytes, key, signature))
          continue
      }
      bounded.throwIfAborted()
      return parse(json)
    }
    catch {
      signal.throwIfAborted()
    }
  }
  throw new Error('EXTENSION_CATALOG_UNAVAILABLE')
}
