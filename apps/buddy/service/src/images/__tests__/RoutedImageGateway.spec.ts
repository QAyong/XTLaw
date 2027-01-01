import type { Api, Model } from '@earendil-works/pi-ai'
import type { ImageCandidate, ImagePreferences, ImageSupport, ImageTarget } from '../../../../shared/images/imagePreferences'
import type { ProviderService } from '../../providers/ProviderService'
import type { ImageGenerationInput, ImageGenerationResult, ImageGenerationRoute } from '../ImageGenerationGateway'
import { Buffer } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'
import { ImageGenerationError } from '../ImageGenerationGateway'
import { nativeImageSupport } from '../imageGenerationSupport'
import { RoutedImageGateway } from '../RoutedImageGateway'

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const REFERENCE_IMAGE = { type: 'image' as const, data: PNG.toString('base64'), mimeType: 'image/png' }

const FLEXIBLE_SUPPORT: ImageSupport = {
  operations: ['generate', 'edit'],
  maxReferenceImages: 4,
  sizes: ['auto', '1024x1024', '1536x1024'],
  qualities: ['auto', 'low', 'medium', 'high'],
  backgrounds: ['auto', 'opaque', 'transparent'],
}

const GENERATE_ONLY_SUPPORT: ImageSupport = {
  operations: ['generate'],
  maxReferenceImages: 0,
  sizes: ['1024x1024'],
  qualities: ['high'],
  backgrounds: ['opaque'],
}

const currentModel = chatModel('chat-provider', 'current-chat', 'Current Native')

const pluginDefault = pluginTarget('ext-a', 'default-gen')
const pluginSecond = pluginTarget('ext-a', 'second-gen')
const pluginOutside = pluginTarget('ext-b', 'outside-gen')
const pluginGenerateOnly = pluginTarget('ext-b', 'gen-only')
const pluginUnavailable = pluginTarget('ext-b', 'unavailable-gen')
const nativeOtherTarget = modelTarget('chat-provider', 'native-image')
const openAiTarget = modelTarget('img-provider', 'openai-image')
const disabledModelTarget = modelTarget('img-provider', 'disabled-image')
const agnesTarget = modelTarget('agnes-provider', 'agnes-image')

function chatModel(providerId: string, id: string, name = id): Model<Api> {
  return {
    api: 'openai-completions',
    provider: providerId,
    id,
    name,
    baseUrl: 'https://example.test/v1',
    input: ['text'],
    reasoning: false,
    contextWindow: 8192,
    maxTokens: 1024,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }
}

function pluginTarget(extensionId: string, modelId: string): ImageTarget {
  return { kind: 'plugin', extensionId, modelId }
}

function modelTarget(providerId: string, modelId: string): ImageTarget {
  return { kind: 'model', providerId, modelId }
}

function sameTarget(a: ImageTarget, b: ImageTarget): boolean {
  if (a.kind === 'model' && b.kind === 'model')
    return a.providerId === b.providerId && a.modelId === b.modelId
  if (a.kind === 'plugin' && b.kind === 'plugin')
    return a.extensionId === b.extensionId && a.modelId === b.modelId
  return false
}

function routeFor(routes: ImageGenerationRoute[], target: ImageTarget): ImageGenerationRoute {
  const found = routes.find(route => sameTarget(route.target, target))
  if (!found)
    throw new Error(`Route not found for target ${JSON.stringify(target)}`)
  return found
}

function routeIdFor(routes: ImageGenerationRoute[], target: ImageTarget): string {
  const id = routeFor(routes, target).id
  if (!id)
    throw new Error(`Route id missing for target ${JSON.stringify(target)}`)
  return id
}

function hasRoute(routes: ImageGenerationRoute[], target: ImageTarget): boolean {
  return routes.some(route => sameTarget(route.target, target))
}

function pluginCandidate(target: ImageTarget, title: string, support: ImageSupport, available = true): ImageCandidate {
  return { target, title, owner: `Owner of ${title}`, available, managementPage: false, support }
}

interface FixtureOptions {
  preferences?: ImagePreferences
  nativeModelIds?: string[]
  omitCurrentFromModels?: boolean
  currentModelEnabled?: boolean
  pluginCandidates?: ImageCandidate[]
}

function createFixture(options: FixtureOptions = {}) {
  const nativeModelIds = options.nativeModelIds ?? ['current-chat', 'native-image']
  const pluginCandidates: ImageCandidate[] = options.pluginCandidates ?? [
    pluginCandidate(pluginDefault, 'Default Plugin', FLEXIBLE_SUPPORT),
    pluginCandidate(pluginSecond, 'Second Plugin', FLEXIBLE_SUPPORT),
    pluginCandidate(pluginOutside, 'Outside Plugin', FLEXIBLE_SUPPORT),
    pluginCandidate(pluginGenerateOnly, 'Generate Only Plugin', GENERATE_ONLY_SUPPORT),
    pluginCandidate(pluginUnavailable, 'Unavailable Plugin', FLEXIBLE_SUPPORT, false),
  ]
  const providerRecords = [
    { id: 'chat-provider', displayName: 'Chat Provider', enabled: true, status: 'available', baseUrl: 'https://chat.example/v1', requestHeaders: [] },
    { id: 'img-provider', displayName: 'Image Provider', enabled: true, status: 'available', baseUrl: 'https://images.example/v1', requestHeaders: [] },
    { id: 'agnes-provider', displayName: 'Agnes Provider', enabled: true, status: 'available', baseUrl: 'https://apihub.agnes-ai.com/v1', requestHeaders: [] },
  ]
  const modelRecords = [
    ...(!options.omitCurrentFromModels ? [{ id: 'current-chat', providerId: 'chat-provider', displayName: 'Current Native', enabled: options.currentModelEnabled ?? true, available: true, type: 'chat', api: 'openai-completions' }] : []),
    { id: 'native-image', providerId: 'chat-provider', displayName: 'Other Native', enabled: true, available: true, type: 'chat', api: 'openai-completions' },
    { id: 'openai-image', providerId: 'img-provider', displayName: 'OpenAI Image', enabled: true, available: true, type: 'image-generation', api: 'openai-images' },
    { id: 'disabled-image', providerId: 'img-provider', displayName: 'Disabled Image', enabled: false, available: true, type: 'image-generation', api: 'openai-images' },
    { id: 'agnes-image', providerId: 'agnes-provider', displayName: 'Agnes Image', enabled: true, available: true, type: 'image-generation', api: 'openai-images' },
  ]

  const resolveRuntimeModel = (providerId: string, modelId: string): Model<Api> => {
    const record = modelRecords.find(model => model.providerId === providerId && model.id === modelId)
    if (!record)
      throw new Error(`Unknown model ${providerId}/${modelId}`)
    return chatModel(record.providerId, record.id, record.displayName)
  }

  const providers = {
    listProviders: async () => providerRecords,
    listModels: async (providerId?: string) => providerId ? modelRecords.filter(model => model.providerId === providerId) : modelRecords,
    executionModels: {
      resolve: ({ providerId, modelId }: { providerId: string, modelId: string }) => resolveRuntimeModel(providerId, modelId),
      resolveAvailable: async ({ providerId, modelId }: { providerId: string, modelId: string }) => {
        const record = modelRecords.find(model => model.providerId === providerId && model.id === modelId)
        if (!record || !record.enabled || !record.available)
          throw new Error(`Model unavailable ${providerId}/${modelId}`)
        return resolveRuntimeModel(providerId, modelId)
      },
    },
  } as unknown as ProviderService

  const nativeGenerate = vi.fn(async (input: ImageGenerationInput): Promise<ImageGenerationResult> => ({
    images: [{ bytes: new Uint8Array(PNG), mimeType: 'image/png' }],
    responseId: `native-${input.model.id}`,
  }))
  const pluginGenerate = vi.fn(async (target: ImageTarget): Promise<ImageGenerationResult> => ({
    images: [{ bytes: new Uint8Array(PNG), mimeType: 'image/png' }],
    responseId: `plugin-${target.modelId}`,
  }))

  const native = {
    supports: (model: Model<Api>) => nativeModelIds.includes(model.id),
    generate: nativeGenerate,
  }
  const plugins = {
    candidates: async () => pluginCandidates,
    generate: pluginGenerate,
  }

  const gateway = new RoutedImageGateway({
    native,
    plugins,
    providers,
    preferences: async () => options.preferences ?? { generate: { mode: 'auto', target: pluginDefault, fallbacks: [pluginSecond] } },
  })

  const input = (overrides: Partial<ImageGenerationInput> = {}): ImageGenerationInput => ({
    prompt: 'draw a cat',
    inputImages: [],
    signal: new AbortController().signal,
    model: currentModel,
    ...overrides,
  })

  return { gateway, input, nativeGenerate, pluginGenerate, pluginCandidates, providerRecords, modelRecords }
}

describe('routedImageGateway auto describe', () => {
  it('lists all enabled available image candidates with default queue first, and reports mode and editMode', async () => {
    const preferences: ImagePreferences = {
      generate: { mode: 'auto', target: pluginDefault, fallbacks: [nativeOtherTarget] },
      edit: { mode: 'selected', target: pluginOutside, fallbacks: [] },
    }
    const { gateway } = createFixture({ preferences })
    const description = await gateway.describe({ model: currentModel })

    expect(description.mode).toBe('auto')
    expect(description.editMode).toBe('selected')

    expect(description.generate.slice(0, 2).map(route => route.target)).toEqual([pluginDefault, nativeOtherTarget])
    expect(description.generate[0]!.isDefault).toBe(true)
    expect(description.generate[1]!.isDefault).toBe(true)

    // Off-list candidates: native current, openai-images model, and other plugins.
    for (const target of [modelTarget('chat-provider', 'current-chat'), openAiTarget, pluginOutside, pluginGenerateOnly]) {
      const route = routeFor(description.generate, target)
      expect(route.isDefault).toBe(false)
      expect(typeof route.id).toBe('string')
      expect(route.id!.length).toBeGreaterThan(0)
    }
    expect(routeFor(description.generate, openAiTarget)).toMatchObject({ capabilitySource: 'adapter_constraints', owner: 'Image Provider' })
    expect(routeFor(description.generate, pluginOutside)).toMatchObject({ capabilitySource: 'backend_declaration', owner: 'Owner of Outside Plugin' })
    expect(routeFor(description.generate, modelTarget('chat-provider', 'current-chat'))).toMatchObject({ support: nativeImageSupport, owner: 'Chat Provider' })
    expect(routeFor(description.generate, pluginDefault).owner).toBe('Owner of Default Plugin')

    // Unavailable or disabled candidates are never listed.
    expect(hasRoute(description.generate, pluginUnavailable)).toBe(false)
    expect(hasRoute(description.generate, disabledModelTarget)).toBe(false)

    const ids = description.generate.map(route => route.id)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)

    // Only auto routes carry id/isDefault; edit overrides generate with selected mode.
    expect(description.edit).toHaveLength(1)
    expect(description.edit[0]!.target).toEqual(pluginOutside)
    expect(description.edit[0]!.id).toBeUndefined()
    expect(description.edit[0]!.isDefault).toBeUndefined()
  })

  it('keeps ids stable by target identity across ordering changes and distinct across kinds and providers', async () => {
    const sharedA = modelTarget('chat-provider', 'same-model')
    const sharedB = pluginTarget('chat-provider', 'same-model')
    const sharedC = modelTarget('img-provider', 'same-model')
    const fixture = createFixture({
      nativeModelIds: ['current-chat', 'same-model'],
      pluginCandidates: [
        pluginCandidate(sharedB, 'Shared Plugin', FLEXIBLE_SUPPORT),
        pluginCandidate(pluginDefault, 'Default Plugin', FLEXIBLE_SUPPORT),
      ],
      preferences: { generate: { mode: 'auto', target: sharedA, fallbacks: [sharedB, pluginDefault] } },
    })
    fixture.modelRecords.push(
      { id: 'same-model', providerId: 'chat-provider', displayName: 'Same Model A', enabled: true, available: true, type: 'chat', api: 'openai-completions' },
      { id: 'same-model', providerId: 'img-provider', displayName: 'Same Model C', enabled: true, available: true, type: 'chat', api: 'openai-completions' },
    )

    const first = await fixture.gateway.describe({ model: currentModel })
    const reordered = await fixture.gateway.describe({
      model: currentModel,
      preferences: { generate: { mode: 'auto', target: pluginDefault, fallbacks: [sharedB, sharedA] } },
    })

    expect(routeIdFor(first.generate, sharedA)).toBe(routeIdFor(reordered.generate, sharedA))
    expect(routeIdFor(first.generate, sharedB)).toBe(routeIdFor(reordered.generate, sharedB))
    expect(routeIdFor(first.generate, pluginDefault)).toBe(routeIdFor(reordered.generate, pluginDefault))
    expect(reordered.generate[0]!.target).toEqual(pluginDefault)

    const idA = routeIdFor(first.generate, sharedA)
    const idB = routeIdFor(first.generate, sharedB)
    const idC = routeIdFor(first.generate, sharedC)
    const idDefault = routeIdFor(first.generate, pluginDefault)
    expect(new Set([idA, idB, idC, idDefault]).size).toBe(4)
  })

  it('includes native current model even when missing from provider model list, but respects catalog unavailability', async () => {
    const missingCurrent = createFixture({
      omitCurrentFromModels: true,
      preferences: { generate: { mode: 'auto', target: null, fallbacks: [] } },
    })
    const describedMissing = await missingCurrent.gateway.describe({ model: currentModel })
    const currentTarget = modelTarget('chat-provider', 'current-chat')
    expect(routeFor(describedMissing.generate, currentTarget)).toMatchObject({ title: currentModel.name, owner: 'chat-provider', support: nativeImageSupport, isDefault: false })

    const disabledCurrent = createFixture({
      currentModelEnabled: false,
      preferences: { generate: { mode: 'auto', target: null, fallbacks: [] } },
    })
    const describedDisabled = await disabledCurrent.gateway.describe({ model: currentModel })
    expect(hasRoute(describedDisabled.generate, currentTarget)).toBe(false)

    const nonNativeCurrent = createFixture({
      nativeModelIds: [],
      omitCurrentFromModels: true,
      preferences: { generate: { mode: 'auto', target: null, fallbacks: [] } },
    })
    const describedNonNative = await nonNativeCurrent.gateway.describe({ model: currentModel })
    expect(hasRoute(describedNonNative.generate, currentTarget)).toBe(false)
  })

  it('filters auto routes by operation support and still lists all candidates when default queue is empty', async () => {
    const { gateway } = createFixture({
      preferences: {
        generate: { mode: 'auto', target: pluginGenerateOnly, fallbacks: [] },
        edit: { mode: 'auto', target: pluginGenerateOnly, fallbacks: [] },
      },
    })
    const description = await gateway.describe({ model: currentModel })
    expect(description.mode).toBe('auto')
    expect(description.editMode).toBe('auto')

    expect(description.generate[0]).toMatchObject({ target: pluginGenerateOnly, isDefault: true })
    expect(description.edit.some(route => route.isDefault)).toBe(false)
    expect(hasRoute(description.edit, pluginGenerateOnly)).toBe(false)
    expect(hasRoute(description.edit, pluginDefault)).toBe(true)
    expect(hasRoute(description.edit, pluginOutside)).toBe(true)
  })
})

describe('routedImageGateway auto generate without modelRoute', () => {
  it('uses imagePolicyTargets order and retryable fallback without inserting native current model', async () => {
    const preferences: ImagePreferences = {
      generate: { mode: 'auto', target: pluginDefault, fallbacks: [pluginSecond, nativeOtherTarget] },
    }
    const { gateway, input, nativeGenerate, pluginGenerate } = createFixture({ preferences })
    pluginGenerate.mockImplementation(async (target) => {
      if (sameTarget(target, pluginDefault))
        throw new ImageGenerationError('IMAGE_GENERATION_BUSY', { retryable: true })
      return { images: [{ bytes: new Uint8Array(PNG), mimeType: 'image/png' }], responseId: `ok-${target.modelId}` }
    })
    const onAttempt = vi.fn<NonNullable<ImageGenerationInput['onAttempt']>>(async () => {})

    const result = await gateway.generate(input({ onAttempt }))

    expect(result.source).toMatchObject({ target: pluginSecond, attempt: 2, title: 'Second Plugin' })
    expect(onAttempt.mock.calls.map(([target, attempt]) => [target, attempt])).toEqual([
      [pluginDefault, 1],
      [pluginSecond, 2],
    ])
    expect(nativeGenerate).not.toHaveBeenCalled()
  })

  it('succeeds on the first default target with attempt 1 and leaves current model untouched', async () => {
    const { gateway, input, nativeGenerate, pluginGenerate } = createFixture()
    const result = await gateway.generate(input())
    expect(result.source).toMatchObject({ target: pluginDefault, attempt: 1 })
    expect(pluginGenerate).toHaveBeenCalledTimes(1)
    expect(nativeGenerate).not.toHaveBeenCalled()
  })

  it('throws IMAGE_GENERATION_UNSUPPORTED when auto queue is empty and modelRoute is omitted', async () => {
    const preferences: ImagePreferences = { generate: { mode: 'auto', target: null, fallbacks: [] } }
    const { gateway, input, nativeGenerate, pluginGenerate } = createFixture({ preferences })
    const onAttempt = vi.fn<NonNullable<ImageGenerationInput['onAttempt']>>(async () => {})

    await expect(gateway.generate(input({ onAttempt }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED', outcome: 'failed' })
    await expect(gateway.generate(input({ modelRoute: undefined }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })

    expect(nativeGenerate).not.toHaveBeenCalled()
    expect(pluginGenerate).not.toHaveBeenCalled()
    expect(onAttempt).not.toHaveBeenCalled()
  })

  it('stops immediately on non-retryable failure in the auto default queue', async () => {
    const { gateway, input, nativeGenerate, pluginGenerate } = createFixture()
    pluginGenerate.mockRejectedValueOnce(new ImageGenerationError('IMAGE_GENERATION_UNSUPPORTED', { retryable: false }))

    await expect(gateway.generate(input())).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })
    expect(pluginGenerate).toHaveBeenCalledTimes(1)
    expect(sameTarget(pluginGenerate.mock.calls[0]![0], pluginDefault)).toBe(true)
    expect(nativeGenerate).not.toHaveBeenCalled()
  })
})

describe('routedImageGateway auto generate with explicit modelRoute', () => {
  it('runs exactly an off-list selected route and ignores the default queue', async () => {
    const { gateway, input, nativeGenerate, pluginGenerate } = createFixture()
    const description = await gateway.describe({ model: currentModel })
    const modelRoute = routeIdFor(description.generate, pluginOutside)
    const onAttempt = vi.fn<NonNullable<ImageGenerationInput['onAttempt']>>(async () => {})

    const result = await gateway.generate(input({ modelRoute, onAttempt }))

    expect(result.source).toMatchObject({ target: pluginOutside, attempt: 1 })
    expect(onAttempt.mock.calls.map(([target, attempt]) => [target, attempt])).toEqual([[pluginOutside, 1]])
    expect(pluginGenerate).toHaveBeenCalledTimes(1)
    expect(sameTarget(pluginGenerate.mock.calls[0]![0], pluginOutside)).toBe(true)
    expect(nativeGenerate).not.toHaveBeenCalled()
  })

  it('runs exactly a non-first default route without trying earlier defaults', async () => {
    const { gateway, input, pluginGenerate } = createFixture()
    const description = await gateway.describe({ model: currentModel })
    const modelRoute = routeIdFor(description.generate, pluginSecond)

    const result = await gateway.generate(input({ modelRoute }))
    expect(result.source).toMatchObject({ target: pluginSecond, attempt: 1 })
    expect(pluginGenerate).toHaveBeenCalledTimes(1)
    expect(sameTarget(pluginGenerate.mock.calls[0]![0], pluginSecond)).toBe(true)
  })

  it('can explicitly select an off-list native candidate and executes it natively', async () => {
    const { gateway, input, nativeGenerate, pluginGenerate } = createFixture()
    const description = await gateway.describe({ model: currentModel })
    const modelRoute = routeIdFor(description.generate, nativeOtherTarget)

    const result = await gateway.generate(input({ modelRoute }))
    expect(result.source).toMatchObject({ target: nativeOtherTarget, attempt: 1 })
    expect(nativeGenerate).toHaveBeenCalledTimes(1)
    expect(nativeGenerate.mock.calls[0]![0].model.id).toBe('native-image')
    expect(pluginGenerate).not.toHaveBeenCalled()
  })

  it('never switches to another candidate when explicit modelRoute fails with a retryable error', async () => {
    const { gateway, input, nativeGenerate, pluginGenerate } = createFixture()
    const description = await gateway.describe({ model: currentModel })
    const modelRoute = routeIdFor(description.generate, pluginOutside)
    pluginGenerate.mockRejectedValueOnce(new ImageGenerationError('IMAGE_GENERATION_BUSY', { retryable: true }))
    const onAttempt = vi.fn<NonNullable<ImageGenerationInput['onAttempt']>>(async () => {})

    await expect(gateway.generate(input({ modelRoute, onAttempt }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_BUSY' })
    expect(pluginGenerate).toHaveBeenCalledTimes(1)
    expect(sameTarget(pluginGenerate.mock.calls[0]![0], pluginOutside)).toBe(true)
    expect(nativeGenerate).not.toHaveBeenCalled()
    expect(onAttempt).toHaveBeenCalledTimes(1)
  })

  it('rejects unknown, unmatched or empty modelRoute ids without calling any backend', async () => {
    const { gateway, input, nativeGenerate, pluginGenerate } = createFixture()
    for (const modelRoute of ['img-does-not-exist', 'not-a-route-id', ''])
      await expect(gateway.generate(input({ modelRoute }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })

    expect(pluginGenerate).not.toHaveBeenCalled()
    expect(nativeGenerate).not.toHaveBeenCalled()
  })

  it('rejects explicit modelRoute when a previously listed candidate became unavailable', async () => {
    const pluginFixture = createFixture()
    const described = await pluginFixture.gateway.describe({ model: currentModel })
    const pluginRouteId = routeIdFor(described.generate, pluginOutside)
    const nativeRouteId = routeIdFor(described.generate, nativeOtherTarget)

    pluginFixture.pluginCandidates.find(candidate => sameTarget(candidate.target, pluginOutside))!.available = false
    await expect(pluginFixture.gateway.generate(pluginFixture.input({ modelRoute: pluginRouteId }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })
    expect(pluginFixture.pluginGenerate).not.toHaveBeenCalled()

    pluginFixture.modelRecords.find(model => model.id === 'native-image')!.enabled = false
    await expect(pluginFixture.gateway.generate(pluginFixture.input({ modelRoute: nativeRouteId }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })
    expect(pluginFixture.nativeGenerate).not.toHaveBeenCalled()
  })

  it('rejects explicit modelRoute to an openai-images candidate once its provider becomes unavailable', async () => {
    const fixture = createFixture()
    const description = await fixture.gateway.describe({ model: currentModel })
    const modelRoute = routeIdFor(description.generate, openAiTarget)

    fixture.providerRecords.find(provider => provider.id === 'img-provider')!.status = 'unavailable'
    await expect(fixture.gateway.generate(fixture.input({ modelRoute }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })
    expect(fixture.pluginGenerate).not.toHaveBeenCalled()
    expect(fixture.nativeGenerate).not.toHaveBeenCalled()
  })

  it('rejects unsupported output parameters for explicit modelRoute without submitting or falling back', async () => {
    const { gateway, input, pluginGenerate, nativeGenerate } = createFixture()
    const description = await gateway.describe({ model: currentModel })
    const generateOnlyId = routeIdFor(description.generate, pluginGenerateOnly)
    const agnesId = routeIdFor(description.generate, agnesTarget)

    await expect(gateway.generate(input({
      modelRoute: generateOnlyId,
      output: { size: '1024x1024', quality: 'low', background: 'opaque' },
    }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })

    await expect(gateway.generate(input({
      modelRoute: generateOnlyId,
      output: { size: '1536x1024', quality: 'high', background: 'opaque' },
    }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })

    await expect(gateway.generate(input({
      modelRoute: agnesId,
      output: { quality: 'high' },
    }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })

    expect(pluginGenerate).not.toHaveBeenCalled()
    expect(nativeGenerate).not.toHaveBeenCalled()

    // Same route succeeds once the parameters match its declared support.
    const ok = await gateway.generate(input({
      modelRoute: generateOnlyId,
      output: { size: '1024x1024', quality: 'high', background: 'opaque' },
    }))
    expect(ok.source).toMatchObject({ target: pluginGenerateOnly, attempt: 1 })
  })

  it('rejects explicit modelRoute that does not support edit even when the default fallback does', async () => {
    const preferences: ImagePreferences = {
      generate: { mode: 'auto', target: pluginDefault, fallbacks: [] },
      edit: { mode: 'auto', target: pluginDefault, fallbacks: [] },
    }
    const { gateway, input, pluginGenerate } = createFixture({ preferences })
    const description = await gateway.describe({ model: currentModel })
    const generateOnlyId = routeIdFor(description.generate, pluginGenerateOnly)

    await expect(gateway.generate(input({
      modelRoute: generateOnlyId,
      inputImages: [REFERENCE_IMAGE],
    }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })
    expect(pluginGenerate).not.toHaveBeenCalled()

    // Editing with an edit-capable explicit route works.
    const editRouteId = routeIdFor(description.edit, pluginOutside)
    const edited = await gateway.generate(input({ modelRoute: editRouteId, inputImages: [REFERENCE_IMAGE] }))
    expect(edited.source).toMatchObject({ target: pluginOutside, attempt: 1 })
  })

  it('still rejects explicit modelRoute for edit when edit policy is selected/native and generate is auto', async () => {
    const preferences: ImagePreferences = {
      generate: { mode: 'auto', target: pluginDefault, fallbacks: [] },
      edit: { mode: 'selected', target: pluginDefault, fallbacks: [] },
    }
    const { gateway, input, pluginGenerate } = createFixture({ preferences })
    const description = await gateway.describe({ model: currentModel })
    const id = routeIdFor(description.generate, pluginOutside)

    await expect(gateway.generate(input({ modelRoute: id, inputImages: [REFERENCE_IMAGE] }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })
    expect(pluginGenerate).not.toHaveBeenCalled()
  })
})

describe('routedImageGateway selected and native policies', () => {
  it('rejects explicit modelRoute in selected mode even if the id matches a selected target', async () => {
    const { gateway, input, pluginGenerate, nativeGenerate } = createFixture({
      preferences: { generate: { mode: 'selected', target: pluginDefault, fallbacks: [pluginSecond] } },
    })
    const autoDescription = await gateway.describe({
      model: currentModel,
      preferences: { generate: { mode: 'auto', target: pluginDefault, fallbacks: [pluginSecond] } },
    })
    const modelRoute = routeIdFor(autoDescription.generate, pluginDefault)

    await expect(gateway.generate(input({ modelRoute }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })
    expect(pluginGenerate).not.toHaveBeenCalled()
    expect(nativeGenerate).not.toHaveBeenCalled()
  })

  it('rejects explicit modelRoute in native mode even if the id matches current native model', async () => {
    const { gateway, input, nativeGenerate, pluginGenerate } = createFixture({
      preferences: { generate: { mode: 'native', target: null, fallbacks: [] } },
    })
    const autoDescription = await gateway.describe({
      model: currentModel,
      preferences: { generate: { mode: 'auto', target: null, fallbacks: [] } },
    })
    const modelRoute = routeIdFor(autoDescription.generate, modelTarget('chat-provider', 'current-chat'))

    await expect(gateway.generate(input({ modelRoute }))).rejects.toMatchObject({ code: 'IMAGE_GENERATION_UNSUPPORTED' })
    expect(nativeGenerate).not.toHaveBeenCalled()
    expect(pluginGenerate).not.toHaveBeenCalled()
  })

  it('keeps selected fallback order and native current-only routing without modelRoute', async () => {
    const selected = createFixture({
      preferences: { generate: { mode: 'selected', target: pluginDefault, fallbacks: [pluginSecond] } },
    })
    selected.pluginGenerate.mockRejectedValueOnce(new ImageGenerationError('IMAGE_GENERATION_BUSY', { retryable: true }))
    const selectedResult = await selected.gateway.generate(selected.input())
    expect(selectedResult.source).toMatchObject({ target: pluginSecond, attempt: 2 })
    expect(selected.nativeGenerate).not.toHaveBeenCalled()

    const selectedDescription = await selected.gateway.describe({ model: currentModel })
    expect(selectedDescription.mode).toBe('selected')
    expect(selectedDescription.editMode).toBe('selected')
    for (const route of [...selectedDescription.generate, ...selectedDescription.edit])
      expect(route.id).toBeUndefined()

    const nativeOnly = createFixture({
      preferences: { generate: { mode: 'native', target: pluginDefault, fallbacks: [pluginSecond] } },
    })
    const nativeResult = await nativeOnly.gateway.generate(nativeOnly.input())
    expect(nativeResult.source).toMatchObject({ target: modelTarget('chat-provider', 'current-chat'), attempt: 1 })
    expect(nativeOnly.nativeGenerate).toHaveBeenCalledTimes(1)
    expect(nativeOnly.pluginGenerate).not.toHaveBeenCalled()
  })
})
