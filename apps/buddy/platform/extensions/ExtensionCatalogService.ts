import type { ExtensionCatalogEntry, ExtensionCatalogListing, ExtensionCatalogPack, ExtensionCatalogSnapshot } from '../../shared/extensions/extensionCatalog'
import type { DownloadSettings } from '../../shared/network/downloadSettings'
import type { BundledExtensionProvider } from './BundledExtensionCatalog'
import { Buffer } from 'node:buffer'
import { join } from 'node:path'
import { rcompare } from 'semver'
import { z } from 'zod'
import { EXTENSION_CATALOG_URL, extensionCatalogEntrySchema, extensionCatalogListingSchema, extensionCatalogSchema, extensionPackSchema, extensionPacksSchema, extensionPacksUrl } from '../../shared/extensions/extensionCatalog'
import { ExtensionCompatibilityError, extensionCompatibilityIssue } from '../../shared/extensions/extensionCompatibility'
import { downloadRoutes } from '../../shared/network/downloadMirrors'
import { downloadBytes, DownloadRouteError } from '../network/downloadBytes'
import { publicWebUrl } from '../network/publicWebTransport'
import { catalogEntrySource } from './BundledExtensionCatalog'
import { readExtensionJson, sha256, writeExtensionJson } from './extensionFiles'
import { fetchMarketFile } from './marketFetch'

const cacheSchema = z.object({ cachedAt: z.string(), catalog: extensionCatalogSchema }).strict()
const packsCacheSchema = z.object({ cachedAt: z.string(), packs: z.array(z.unknown()).max(200) }).strict()
// A pack that does not parse is dropped on its own; the first one wins when ids repeat.
function validPacks(raw: readonly unknown[]): ExtensionCatalogPack[] {
  const seen = new Set<string>()
  return raw.flatMap((item) => {
    const parsed = extensionPackSchema.safeParse(item)
    if (!parsed.success || seen.has(parsed.data.id))
      return []
    seen.add(parsed.data.id)
    return [parsed.data]
  })
}
// Product exclusions apply to both saved and refreshed catalogs, not just the UI.
const excludedCatalogIds = new Set(['lexora.water-reminder'])
function filterCatalog(catalog: z.infer<typeof extensionCatalogSchema>) {
  // Unparseable entries are kept so the snapshot can count them as invalid.
  return { ...catalog, plugins: catalog.plugins.filter((raw) => {
    const parsed = extensionCatalogListingSchema.safeParse(raw)
    return !parsed.success || (!excludedCatalogIds.has(parsed.data.manifest.id) && 'url' in parsed.data.artifact)
  }) }
}
export class ExtensionCatalogService {
  readonly #path: string
  readonly #packsPath: string
  readonly #version: string
  readonly #get: (url: string, init: { signal: AbortSignal }) => Promise<Response>
  readonly #catalogUrl: string | null
  readonly #bundled: BundledExtensionProvider | undefined
  readonly #getDownloadSettings: (() => DownloadSettings | undefined) | undefined
  #bundledEntries: ExtensionCatalogEntry[] = []
  #loadingBundles: Promise<void> | undefined
  #cache: z.infer<typeof cacheSchema> | null = null
  #packs: ExtensionCatalogPack[] = []
  #packsStale = false
  #loading: Promise<void> | null = null
  #refreshing: Promise<ExtensionCatalogSnapshot> | null = null
  readonly #abort = new AbortController()

  constructor(root: string, version: string, get: (url: string, init: { signal: AbortSignal }) => Promise<Response>, options: { bundled?: BundledExtensionProvider, catalogUrl?: string | null, getDownloadSettings?: () => DownloadSettings | undefined } = {}) {
    this.#path = join(root, 'catalog.json')
    this.#packsPath = join(root, 'packs.json')
    this.#version = version
    this.#get = get
    this.#bundled = options.bundled
    this.#getDownloadSettings = options.getDownloadSettings
    this.#catalogUrl = options.catalogUrl === undefined ? EXTENSION_CATALOG_URL : options.catalogUrl
  }

  source(entry: ExtensionCatalogEntry) {
    return catalogEntrySource(entry, this.#catalogUrl ?? EXTENSION_CATALOG_URL)
  }

  async list(refresh = false): Promise<ExtensionCatalogSnapshot> {
    await (this.#loadingBundles ??= (this.#bundled?.list() ?? Promise.resolve([])).then((entries) => {
      if (entries.some(entry => !('kind' in entry.artifact)))
        throw new Error('EXTENSION_BUNDLED_CATALOG_INVALID')
      this.#bundledEntries = entries
    }))
    if (this.#catalogUrl === null)
      return this.#snapshot(false, null)
    await (this.#loading ??= Promise.all([
      readExtensionJson(this.#path, 4 * 1024 * 1024).then((raw) => {
        const cached = cacheSchema.parse(raw)
        this.#cache = { ...cached, catalog: filterCatalog(cached.catalog) }
      }).catch(() => {}),
      readExtensionJson(this.#packsPath, 1024 * 1024).then((raw) => {
        this.#packs = validPacks(packsCacheSchema.parse(raw).packs)
      }).catch(() => {}),
    ]).then(() => {}))
    if (!refresh && this.#cache) {
      const age = Date.now() - Date.parse(this.#cache.cachedAt)
      return this.#snapshot(!Number.isFinite(age) || age >= 3600000, null)
    }
    return this.#refreshing ??= this.#refresh().finally(() => {
      this.#refreshing = null
    })
  }

  async download(id: string, version: string, signal: AbortSignal): Promise<{ entry: ExtensionCatalogEntry, bytes: Uint8Array }> {
    if (excludedCatalogIds.has(id))
      throw new Error('EXTENSION_CATALOG_ENTRY_UNAVAILABLE')
    const current = await this.list()
    if (current.stale && !current.error)
      await this.list(true)
    const owned = this.#bundledEntries.filter(item => item.manifest.id === id)
    let entry: ExtensionCatalogEntry
    let bytes: Uint8Array
    if (owned.length) {
      const bundled = owned.find(item => item.manifest.version === version)
      if (!bundled)
        throw new Error('EXTENSION_CATALOG_ENTRY_UNAVAILABLE')
      const issue = extensionCompatibilityIssue(bundled.manifest, this.#version)
      if (issue)
        throw new ExtensionCompatibilityError(bundled.manifest, issue)
      entry = bundled
      bytes = await this.#bundled!.read(entry, signal)
    }
    else {
      if (this.#snapshot(false, null).plugins.find(item => item.manifest.id === id)?.manifest.version !== version)
        throw new Error('EXTENSION_CATALOG_ENTRY_UNAVAILABLE')
      const raw = this.#cache?.catalog.plugins.find((item) => {
        const parsed = extensionCatalogListingSchema.safeParse(item)
        return parsed.success && parsed.data.manifest.id === id && parsed.data.manifest.version === version
      })
      if (!raw)
        throw new Error('EXTENSION_CATALOG_ENTRY_UNAVAILABLE')
      const listing = extensionCatalogListingSchema.parse(raw)
      const issue = extensionCompatibilityIssue(listing.manifest, this.#version)
      if (issue)
        throw new ExtensionCompatibilityError(listing.manifest, issue)
      const parsed = extensionCatalogEntrySchema.safeParse(raw)
      if (!parsed.success || !('url' in parsed.data.artifact))
        throw new Error('EXTENSION_MANIFEST_INVALID')
      entry = parsed.data
      // Integrity metadata comes from the origin or a publisher-signed catalog, independently of package mirrors.
      bytes = await this.#downloadVerified(entry, signal)
    }
    if (bytes.byteLength !== entry.artifact.size || sha256(bytes) !== entry.artifact.sha256)
      throw new Error('EXTENSION_DOWNLOAD_CHECKSUM_FAILED')
    return { entry, bytes }
  }

  dispose(): void {
    this.#abort.abort()
  }

  async #refresh(): Promise<ExtensionCatalogSnapshot> {
    try {
      if (!this.#catalogUrl)
        throw new Error('EXTENSION_CATALOG_UNAVAILABLE')
      const settings = this.#getDownloadSettings?.()
      const signal = AbortSignal.any([this.#abort.signal, AbortSignal.timeout(20_000)])
      const [catalog, packs] = await Promise.all([
        fetchMarketFile(this.#get, this.#catalogUrl, settings, signal, json => filterCatalog(extensionCatalogSchema.parse(json))),
        fetchMarketFile(this.#get, extensionPacksUrl(this.#catalogUrl), settings, signal, json => validPacks(extensionPacksSchema.parse(json).packs)).catch(() => null),
      ])
      this.#abort.signal.throwIfAborted()
      const next = { catalog, cachedAt: new Date().toISOString() }
      await writeExtensionJson(this.#path, next, () => this.#abort.signal.throwIfAborted())
      this.#cache = next
      this.#packsStale = true
      if (packs) {
        try {
          await writeExtensionJson(this.#packsPath, { cachedAt: next.cachedAt, packs }, () => this.#abort.signal.throwIfAborted())
          this.#packs = packs
          this.#packsStale = false
        }
        catch { /* Keep the previous optional shelf if saving it failed. */ }
      }
      return this.#snapshot(false, null)
    }
    catch {
      return this.#snapshot(true, 'EXTENSION_CATALOG_UNAVAILABLE')
    }
  }

  #snapshot(stale: boolean, error: string | null): ExtensionCatalogSnapshot {
    const selected = new Map<string, ExtensionCatalogListing>()
    let invalidEntries = 0
    // Bundled entries own their IDs; remote listings for the same plugin are ignored.
    const localIds = new Set(this.#bundledEntries.map(entry => entry.manifest.id))
    const remote = (this.#catalogUrl === null ? [] : this.#cache?.catalog.plugins ?? []).flatMap((raw) => {
      const parsed = extensionCatalogListingSchema.safeParse(raw)
      if (!parsed.success) {
        invalidEntries++
        return []
      }
      return localIds.has(parsed.data.manifest.id) ? [] : [{ raw, entry: parsed.data }]
    })
    const entries = [...remote, ...this.#bundledEntries.map(entry => ({ raw: entry as unknown, entry }))]
    for (const { raw, entry } of entries.sort((a, b) => rcompare(a.entry.manifest.version, b.entry.manifest.version))) {
      const incompatibility = extensionCompatibilityIssue(entry.manifest, this.#version) ?? (extensionCatalogEntrySchema.safeParse(raw).success ? null : { reason: 'manifest-invalid' as const, currentVersion: this.#version, requiredVersion: entry.manifest.engines.lexora, requiredApiVersion: entry.manifest.apiVersion })
      const compatible = !incompatibility
      const previous = selected.get(entry.manifest.id)
      if (!previous)
        selected.set(entry.manifest.id, { ...entry, compatible, incompatibility })
    }
    return { plugins: [...selected.values()], ...(this.#packsStale && { packsStale: true }), packs: this.#catalogUrl === null ? [] : this.#packs, invalidEntries, cachedAt: this.#catalogUrl === null ? null : this.#cache?.cachedAt ?? null, stale, error }
  }

  async #downloadVerified(entry: ExtensionCatalogEntry, signal: AbortSignal): Promise<Uint8Array> {
    if (!('url' in entry.artifact))
      throw new Error('EXTENSION_MANIFEST_INVALID')
    const { url, size, sha256: expected } = entry.artifact
    const checking = AbortSignal.any([signal, this.#abort.signal])
    let failure: unknown
    for (const route of downloadRoutes(url, this.#getDownloadSettings?.())) {
      checking.throwIfAborted()
      try {
        const chunks: Uint8Array[] = []
        let length = 0
        for await (const chunk of downloadBytes({
          url: route,
          get: this.#get,
          signal: checking,
          timeoutMs: route === url ? 30_000 : 15_000,
          validateUrl: (candidate) => {
            if (publicWebUrl(candidate).protocol !== 'https:')
              throw new Error('EXTENSION_DOWNLOAD_URL_DENIED')
          },
        })) {
          length += chunk.byteLength
          if (length > size)
            throw new DownloadRouteError('integrity')
          chunks.push(chunk)
        }
        const bytes = Buffer.concat(chunks, length)
        checking.throwIfAborted()
        if (length !== size || sha256(bytes) !== expected)
          throw new DownloadRouteError('integrity')
        return bytes
      }
      catch (error) {
        checking.throwIfAborted()
        if (!(error instanceof DownloadRouteError))
          throw error
        const code = error.kind === 'integrity' ? 'EXTENSION_DOWNLOAD_CHECKSUM_FAILED' : error.kind === 'url' ? 'EXTENSION_DOWNLOAD_URL_DENIED' : 'EXTENSION_DOWNLOAD_FAILED'
        failure = new Error(code, { cause: error })
      }
    }
    throw failure
  }
}
