import type { Api, Model } from '@earendil-works/pi-ai'
import type { ImageCandidate, ImageCatalog, ImagePolicy, ImagePreferences, ImageSupport, ImageTarget } from '../../../shared/images/imagePreferences'
import type { ProviderService } from '../providers/ProviderService'
import type { ImageGenerationDescription, ImageGenerationGateway, ImageGenerationInput, ImageGenerationResult, ImageGenerationRoute } from './ImageGenerationGateway'
import { createHash, randomUUID } from 'node:crypto'
import { imageOutputOptionsSchema, imagePolicyTargets, resolveImagePolicy } from '../../../shared/images/imagePreferences'
import { ImageGenerationError } from './ImageGenerationGateway'
import { nativeImageSupport, supportsImageRequest } from './imageGenerationSupport'
import { resolveProviderImageAdapter } from './providerImageAdapters'
import { ProviderImageService } from './ProviderImageService'

export { nativeImageSupport } from './imageGenerationSupport'

export interface ImageGenerationBackend {
  candidates: (signal?: AbortSignal) => Promise<ImageCandidate[]>
  generate: (target: ImageTarget, input: ImageGenerationInput) => Promise<ImageGenerationResult>
}

interface RoutedImageGatewayOptions {
  native: ImageGenerationGateway
  plugins?: ImageGenerationBackend
  providers: ProviderService
  preferences: () => Promise<ImagePreferences>
}

interface AutoImageCandidate {
  target: ImageTarget
  title: string
  owner: string
  support: ImageSupport
  isDefault: boolean
}

function imageTargetKey(target: ImageTarget): string {
  return target.kind === 'model'
    ? JSON.stringify(['model', target.providerId, target.modelId])
    : JSON.stringify(['plugin', target.extensionId, target.modelId])
}

function imageRouteId(target: ImageTarget): string {
  return `img-${createHash('sha256').update(imageTargetKey(target)).digest('hex').slice(0, 24)}`
}

function routeCapabilitySource(target: ImageTarget): ImageGenerationRoute['capabilitySource'] {
  return target.kind === 'plugin' ? 'backend_declaration' : 'adapter_constraints'
}

export class RoutedImageGateway implements ImageGenerationGateway {
  readonly options: RoutedImageGatewayOptions
  constructor(options: RoutedImageGatewayOptions) { this.options = options }

  supports(_model: Model<Api>): boolean { return true }

  async describe(input: Parameters<NonNullable<ImageGenerationGateway['describe']>>[0]): Promise<ImageGenerationDescription> {
    input.signal?.throwIfAborted()
    const catalog = await this.catalog()
    input.signal?.throwIfAborted()
    const preferences = input.preferences ?? catalog.preferences
    const current: ImageTarget = { kind: 'model', providerId: input.model.provider, modelId: input.model.id }
    const nativeSupported = this.options.native.supports(input.model)
    const generatePolicy = resolveImagePolicy(preferences, 'generate')
    const editPolicy = resolveImagePolicy(preferences, 'edit')
    const routes = (policy: ImagePolicy, operation: 'generate' | 'edit'): ImageGenerationRoute[] => {
      if (policy.mode === 'auto') {
        return this.#autoCandidates(catalog.candidates, imagePolicyTargets(policy), operation, current, input.model.name, nativeSupported)
          .map(candidate => ({
            target: candidate.target,
            title: candidate.title,
            owner: candidate.owner,
            support: candidate.support,
            capabilitySource: routeCapabilitySource(candidate.target),
            id: imageRouteId(candidate.target),
            isDefault: candidate.isDefault,
          }))
      }
      const targets = policy.mode === 'native' ? [current] : imagePolicyTargets(policy)
      const seen = new Set<string>()
      return targets.flatMap((target) => {
        const key = imageTargetKey(target)
        if (seen.has(key))
          return []
        seen.add(key)
        const candidate = catalog.candidates.find(candidate => imageTargetKey(candidate.target) === key)
        const isCurrent = target.kind === 'model' && target.providerId === current.providerId && target.modelId === current.modelId
        if (isCurrent && nativeSupported)
          return [{ target, title: input.model.name, support: nativeImageSupport, capabilitySource: 'adapter_constraints' as const }]
        if (!candidate?.available || !candidate.support.operations.includes(operation))
          return []
        return [{ target, title: candidate.title, support: candidate.support, capabilitySource: routeCapabilitySource(target) }]
      })
    }
    return { mode: generatePolicy.mode, editMode: editPolicy.mode, generate: routes(generatePolicy, 'generate'), edit: routes(editPolicy, 'edit') }
  }

  #autoCandidates(
    catalogCandidates: readonly ImageCandidate[],
    defaultTargets: readonly ImageTarget[],
    operation: 'generate' | 'edit',
    current: Extract<ImageTarget, { kind: 'model' }>,
    currentTitle: string,
    nativeSupported: boolean,
  ): AutoImageCandidate[] {
    const pool = new Map<string, Omit<AutoImageCandidate, 'isDefault'>>()
    for (const candidate of catalogCandidates) {
      const key = imageTargetKey(candidate.target)
      if (!candidate.available || !candidate.support.operations.includes(operation) || pool.has(key))
        continue
      pool.set(key, { target: candidate.target, title: candidate.title, owner: candidate.owner, support: candidate.support })
    }
    const currentKey = imageTargetKey(current)
    if (nativeSupported && !catalogCandidates.some(candidate => imageTargetKey(candidate.target) === currentKey))
      pool.set(currentKey, { target: current, title: currentTitle, owner: current.providerId, support: nativeImageSupport })

    const result: AutoImageCandidate[] = []
    for (const target of defaultTargets) {
      const key = imageTargetKey(target)
      const entry = pool.get(key)
      if (!entry)
        continue
      pool.delete(key)
      result.push({ ...entry, isDefault: true })
    }
    for (const entry of pool.values())
      result.push({ ...entry, isDefault: false })
    return result
  }

  async catalog(): Promise<ImageCatalog> {
    const [preferences, plugins, providers] = await Promise.all([this.options.preferences(), this.options.plugins?.candidates() ?? [], this.options.providers.listProviders()])
    const candidates: ImageCandidate[] = [...plugins]
    for (const model of await this.options.providers.listModels()) {
      const provider = providers.find(provider => provider.id === model.providerId)
      if (model.type === 'image-generation' && model.api === 'openai-images') {
        candidates.push({ target: { kind: 'model', providerId: model.providerId, modelId: model.id }, title: model.displayName, owner: provider?.displayName ?? model.providerId, available: Boolean(model.available && model.enabled && provider?.enabled && provider.status === 'available'), managementPage: true, support: resolveProviderImageAdapter(provider?.baseUrl).support })
        continue
      }
      try {
        const resolved = this.options.providers.executionModels.resolve({ providerId: model.providerId, modelId: model.id, contextWindow: null, maxTokens: null })
        if (this.options.native.supports(resolved))
          candidates.push({ target: { kind: 'model', providerId: model.providerId, modelId: model.id }, title: model.displayName, owner: provider?.displayName ?? model.providerId, available: Boolean(model.available && model.enabled && provider?.enabled && provider.status === 'available'), managementPage: true, support: nativeImageSupport })
      }
      catch { continue }
    }
    return { candidates, readingCandidates: [], preferences }
  }

  async generate(input: ImageGenerationInput): Promise<ImageGenerationResult> {
    input.signal.throwIfAborted()
    const operation = input.inputImages.length ? 'edit' : 'generate'
    const policy = resolveImagePolicy(input.preferences ?? await this.options.preferences(), operation)
    const output = imageOutputOptionsSchema.parse(input.output ?? {})
    const current: ImageTarget = { kind: 'model', providerId: input.model.provider, modelId: input.model.id }
    const modelRoute = input.modelRoute
    if (modelRoute !== undefined && policy.mode !== 'auto')
      throw new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { retryable: false })

    let targets: ImageTarget[]
    if (policy.mode === 'auto' && modelRoute !== undefined) {
      const catalog = await this.catalog()
      input.signal.throwIfAborted()
      const candidate = this.#autoCandidates(catalog.candidates, imagePolicyTargets(policy), operation, current, input.model.name, this.options.native.supports(input.model))
        .find(candidate => imageRouteId(candidate.target) === modelRoute)
      if (!candidate
        || !supportsImageRequest(candidate.support, operation, input.inputImages.length, output)
        || (candidate.target.kind === 'plugin' && input.inputImages.some(image => !['image/png', 'image/jpeg', 'image/webp'].includes(image.mimeType)))) {
        throw new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { retryable: false })
      }
      targets = [candidate.target]
    }
    else {
      targets = policy.mode === 'native' ? [current] : imagePolicyTargets(policy)
    }
    if (!targets.length)
      throw new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { retryable: true })
    const plugins = targets.some(target => target.kind === 'plugin') ? await this.options.plugins?.candidates(input.signal) ?? [] : []
    const requestId = input.requestId ?? randomUUID()
    const visited = new Set<string>()
    let failure: unknown
    for (const [index, target] of targets.entries()) {
      const key = imageTargetKey(target)
      if (visited.has(key))
        continue
      visited.add(key)
      input.signal.throwIfAborted()
      try {
        const plugin = target.kind === 'plugin' ? plugins.find(candidate => imageTargetKey(candidate.target) === key) : undefined
        const selected = target.kind === 'model' ? (await this.options.providers.listModels(target.providerId)).find(model => model.id === target.modelId) : undefined
        const provider = selected?.type === 'image-generation' && target.kind === 'model' ? (await this.options.providers.listProviders()).find(provider => provider.id === target.providerId) : undefined
        const support = target.kind === 'plugin' ? plugin?.support : selected?.type === 'image-generation' ? resolveProviderImageAdapter(provider?.baseUrl).support : nativeImageSupport
        this.#assertSupport(support, operation, input.inputImages.length, output)
        await input.onAttempt?.(target, index + 1)
        const onSubmitted = (backendRequestId: string) => input.onAttempt?.(target, index + 1, backendRequestId) ?? Promise.resolve()
        if (plugin && input.inputImages.some(image => !['image/png', 'image/jpeg', 'image/webp'].includes(image.mimeType)))
          throw new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { retryable: true })
        let result: ImageGenerationResult
        let title: string
        let owner: string
        if (plugin) {
          if (!plugin.available || !this.options.plugins)
            throw new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { retryable: true })
          title = plugin.title
          owner = plugin.owner
          await input.onSubmitting?.()
          input.signal.throwIfAborted()
          result = await this.options.plugins.generate(target, { ...input, requestId, output, onSubmitted })
        }
        else {
          if (target.kind !== 'model')
            throw new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { retryable: true })
          if (selected?.type === 'image-generation') {
            title = selected.displayName
            owner = target.providerId
            result = await new ProviderImageService(this.options.providers).generate(target.providerId, target.modelId, { ...input, requestId, output, onSubmitted })
          }
          else {
            let model: Model<Api>
            if (target.providerId === current.providerId && target.modelId === current.modelId) {
              model = input.model
            }
            else {
              try {
                model = await this.options.providers.executionModels.resolveAvailable({ providerId: target.providerId, modelId: target.modelId, contextWindow: null, maxTokens: null })
              }
              catch (cause) {
                throw new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { cause, retryable: true })
              }
            }
            if (!this.options.native.supports(model))
              throw new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { retryable: true })
            title = model.name
            owner = model.provider
            result = await this.options.native.generate({ ...input, model, requestId, output, onSubmitted })
          }
        }
        return { ...result, source: { target, requestId, attempt: index + 1, title, owner } }
      }
      catch (error) {
        input.signal.throwIfAborted()
        if (!(error instanceof ImageGenerationError) || !error.retryable || error.code === 'IMAGE_GENERATION_INCOMPLETE')
          throw error
        failure = error
      }
    }
    throw failure ?? new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED')
  }

  #assertSupport(support: ImageSupport | undefined, operation: 'generate' | 'edit', references: number, output: ReturnType<typeof imageOutputOptionsSchema.parse>) {
    if (!support || !supportsImageRequest(support, operation, references, output))
      throw new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { retryable: true })
  }
}
