// @vitest-environment jsdom
import type { LexoraConfig } from '@buddy-electron/shared/desktopApi'
import type { LocalProvider, LocalRuntimeModelOption } from '@buddy-shared/providers/providerApi'
import type { CodemodeMode } from '@buddy-shared/runtime/runtimePreferences'
import type { ModelProvidersStore } from '@/modules/models/state/typing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopCodemodeSettings from '../DesktopCodemodeSettings.vue'

const feedback = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }))
vi.mock('naive-ui', async (importOriginal) => {
  const { defineComponent, h } = await import('vue')
  return {
    ...await importOriginal<typeof import('naive-ui')>(),
    useMessage: () => feedback,
    NSelect: defineComponent({
      name: 'NSelect',
      props: {
        options: { type: Array, default: () => [] },
        value: { type: [String, Number, null], default: null },
        disabled: Boolean,
        loading: Boolean,
        clearable: Boolean,
        placeholder: String,
      },
      emits: ['update:value'],
      setup(props, { emit, attrs }) {
        return () => h('div', {
          ...attrs,
          'class': 'mock-n-select',
          'data-disabled': props.disabled || props.loading ? 'true' : 'false',
          'data-placeholder': props.placeholder ?? '',
          'data-value': props.value == null ? '' : 'set',
        }, [
          props.clearable
            ? h('button', { type: 'button', class: 'mock-n-select__clear', onClick: () => emit('update:value', null) }, 'clear')
            : null,
          ...(props.options as { label: string, value: string, disabled?: boolean }[]).map(option => h('button', {
            'type': 'button',
            'class': 'mock-n-select__option',
            'disabled': Boolean(props.disabled || props.loading || option.disabled),
            'data-selected': option.value === props.value ? 'true' : 'false',
            'data-disabled': option.disabled ? 'true' : 'false',
            'onClick': () => {
              if (!props.disabled && !props.loading && !option.disabled)
                emit('update:value', option.value)
            },
          }, option.label)),
        ])
      },
    }),
  }
})

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  feedback.error.mockClear()
})

describe('codemode decision model setting', () => {
  it('hides the decision model when CodeMode is off and shows it for on and only', async () => {
    const off = await mount({ codemode: 'off' })
    expect(off.root.querySelector('[data-testid="codemode-setting"]')).not.toBeNull()
    expect(off.root.querySelector('[data-testid="codemode-classifier-model-setting"]')).toBeNull()

    const on = await mount({ codemode: 'on' })
    expect(on.root.querySelector('[data-testid="codemode-classifier-model-setting"]')).not.toBeNull()
    const only = await mount({ codemode: 'only' })
    expect(only.root.querySelector('[data-testid="codemode-classifier-model-setting"]')).not.toBeNull()
  })

  it('defaults to disabled and lists only enabled available classifier models from enabled providers', async () => {
    const { root } = await mount({
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
        provider({ id: 'closed', displayName: 'Closed', enabled: false }),
      ], [
        model({ providerId: 'openrouter', modelId: 'typesafe/jev-1.13', displayName: 'Jev 1.13', type: 'classifier', capabilities: ['text', 'image'], sourceCapabilities: { image: true, reasoningOptions: ['off'] } }),
        model({ providerId: 'openrouter', modelId: 'clef', displayName: 'Clef', type: 'classifier' }),
        model({ providerId: 'openrouter', modelId: 'paused', displayName: 'Paused', type: 'classifier', enabled: false }),
        model({ providerId: 'openrouter', modelId: 'missing', displayName: 'Missing', type: 'classifier', available: false }),
        model({ providerId: 'openrouter', modelId: 'chat', displayName: 'Chatty', type: 'chat' }),
        model({ providerId: 'closed', modelId: 'secret', displayName: 'Secret', type: 'classifier' }),
      ]),
    })
    const select = root.querySelector('.mock-n-select')!
    expect(select.getAttribute('data-placeholder')).toBe('未启用（不开放）')
    expect(select.getAttribute('data-value')).toBe('')
    expect(select.getAttribute('data-disabled')).toBe('false')
    expect(optionLabels(root)).toEqual([
      'OpenRouter · Jev 1.13 · 支持图片',
      'OpenRouter · Clef',
    ])
    expect(root.querySelector('[data-testid="codemode-classifier-empty"]')).toBeNull()
    expect(root.querySelector('[data-testid="codemode-classifier-unavailable"]')).toBeNull()
  })

  it('saves a classifier whose model id contains a slash and clears back to null', async () => {
    const { root, updateSettings } = await mount({
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
      ], [
        model({ providerId: 'openrouter', modelId: 'typesafe/jev-1.13', displayName: 'Jev 1.13', type: 'classifier' }),
      ]),
    })
    option(root, 'OpenRouter · Jev 1.13').click()
    await nextTick()
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({
      runtime: { codemodeClassifierModel: { providerId: 'openrouter', modelId: 'typesafe/jev-1.13' } },
    })

    updateSettings.mockClear()
    const selected = await mount({
      classifier: { providerId: 'openrouter', modelId: 'typesafe/jev-1.13' },
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
      ], [
        model({ providerId: 'openrouter', modelId: 'typesafe/jev-1.13', displayName: 'Jev 1.13', type: 'classifier' }),
      ]),
    })
    expect(selected.root.querySelector('.mock-n-select__option')?.getAttribute('data-selected')).toBe('true')
    selected.root.querySelector<HTMLButtonElement>('.mock-n-select__clear')?.click()
    await nextTick()
    expect(selected.updateSettings).toHaveBeenCalledExactlyOnceWith({
      runtime: { codemodeClassifierModel: null },
    })
  })

  it('keeps an unavailable selection visible, explains that classification is off, and still allows clearing', async () => {
    const { root, updateSettings } = await mount({
      classifier: { providerId: 'openrouter', modelId: 'typesafe/jev-1.13' },
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
      ], [
        model({ providerId: 'openrouter', modelId: 'typesafe/jev-1.13', displayName: 'Jev 1.13', type: 'classifier', available: false }),
        model({ providerId: 'openrouter', modelId: 'clef', displayName: 'Clef', type: 'classifier' }),
      ]),
    })
    const row = root.querySelector('[data-testid="codemode-classifier-model-setting"]')!
    const fallback = option(root, 'openrouter / typesafe/jev-1.13')
    expect(fallback.getAttribute('data-disabled')).toBe('true')
    expect(fallback.getAttribute('data-selected')).toBe('true')
    expect(row.querySelector('[data-testid="codemode-classifier-unavailable"]')?.textContent).toContain('当前已选模型不可用，CodeMode 决策能力已停用，请重新选择或清空。')
    expect(optionLabels(root)).toContain('OpenRouter · Clef')
    fallback.click()
    await nextTick()
    expect(updateSettings).not.toHaveBeenCalled()
    root.querySelector<HTMLButtonElement>('.mock-n-select__clear')?.click()
    await nextTick()
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ runtime: { codemodeClassifierModel: null } })
    expect(row.querySelector('a')).toBeNull()
    expect(row.textContent).not.toContain('前往模型设置')
    expect(row.textContent).not.toContain('模型设置')
  })

  it('does not render a models settings link and stays quiet while the catalog is missing or loading', async () => {
    const ready = await mount({ providerSettings: catalog([], []) })
    const readyRow = ready.root.querySelector('[data-testid="codemode-classifier-model-setting"]')!
    expect(readyRow.querySelector('a')).toBeNull()
    expect(readyRow.textContent).not.toContain('前往模型设置')
    expect(readyRow.textContent).not.toContain('Go to Models')
    expect(ready.root.querySelector('[data-testid="codemode-classifier-empty"]')?.textContent).toContain('暂无可用的已启用决策模型')

    const loading = await mount({
      classifier: { providerId: 'openrouter', modelId: 'jev' },
      providerSettings: catalog([], [], true),
    })
    expect(loading.root.querySelector('.mock-n-select')?.getAttribute('data-disabled')).toBe('true')
    expect(loading.root.querySelector('[data-testid="codemode-classifier-unavailable"]')).toBeNull()
    expect(loading.root.querySelector('[data-testid="codemode-classifier-empty"]')).toBeNull()

    const missing = await mount({ classifier: { providerId: 'openrouter', modelId: 'jev' } })
    expect(missing.root.querySelector('.mock-n-select')?.getAttribute('data-disabled')).toBe('true')
    expect(missing.root.querySelector('[data-testid="codemode-classifier-unavailable"]')).toBeNull()
    expect(missing.root.querySelector('a')).toBeNull()

    const failed = await mount({
      classifier: { providerId: 'openrouter', modelId: 'jev' },
      providerSettings: catalog(
        [provider({ id: 'openrouter', displayName: 'OpenRouter' })],
        [model({ providerId: 'openrouter', modelId: 'jev', displayName: 'Jev', type: 'classifier' })],
        false,
        'Service unavailable',
      ),
    })
    expect(failed.root.querySelector('.mock-n-select')?.getAttribute('data-disabled')).toBe('true')
    expect(failed.root.querySelector('[data-testid="codemode-classifier-unavailable"]')).toBeNull()
    expect(failed.root.querySelector('[data-testid="codemode-classifier-empty"]')).toBeNull()

    const unauthenticated = await mount({
      classifier: { providerId: 'openrouter', modelId: 'jev' },
      providerSettings: catalog(
        [provider({ id: 'openrouter', displayName: 'OpenRouter', status: 'authentication_required' })],
        [model({ providerId: 'openrouter', modelId: 'jev', displayName: 'Jev', type: 'classifier' })],
      ),
    })
    expect(optionLabels(unauthenticated.root)).toEqual(['openrouter / jev'])
    expect(unauthenticated.root.querySelector('[data-testid="codemode-classifier-unavailable"]')?.textContent).toContain('不可用')
  })

  it('uses the English decision-model copy', async () => {
    const { root } = await mount({
      language: 'en-US',
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
      ], [
        model({ providerId: 'openrouter', modelId: 'jev', displayName: 'Jev', type: 'classifier', sourceCapabilities: { image: true, reasoningOptions: ['off'] } }),
      ]),
    })
    expect(root.querySelector('.mock-n-select')?.getAttribute('data-placeholder')).toBe('Disabled (not exposed)')
    expect(optionLabels(root)).toEqual(['OpenRouter · Jev · Image'])
    expect(root.textContent).toContain('Decision model')
  })
})

async function mount(options: {
  codemode?: CodemodeMode
  classifier?: { providerId: string, modelId: string } | null
  providerSettings?: ModelProvidersStore
  language?: 'zh-CN' | 'en-US'
} = {}) {
  const updateSettings = vi.fn(async () => true)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup: () => () => h(DesktopCodemodeSettings, {
      config: runtimeConfig(options.codemode ?? 'on', options.classifier ?? null),
      error: null,
      language: options.language ?? 'zh-CN',
      updateSettings,
      ...(options.providerSettings ? { providerSettings: options.providerSettings } : {}),
    }),
  })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
  })
  await nextTick()
  return { root, updateSettings }
}

function optionLabels(root: ParentNode): string[] {
  return [...root.querySelectorAll('.mock-n-select__option')].map(option => option.textContent ?? '')
}

function option(root: ParentNode, label: string): HTMLButtonElement {
  const match = [...root.querySelectorAll<HTMLButtonElement>('.mock-n-select__option')].find(option => option.textContent === label)
  if (!match)
    throw new Error(`Missing option ${label}`)
  return match
}

function runtimeConfig(codemode: CodemodeMode, codemodeClassifierModel: { providerId: string, modelId: string } | null): LexoraConfig {
  return {
    runtime: {
      cacheWarming: 'off',
      codemode,
      codemodeOverflow: 'wait',
      codemodeWorkerLimit: 8,
      codemodeClassifierModel,
      modelRetryLimit: 3,
    },
  } as LexoraConfig
}

function catalog(providers: LocalProvider[], models: LocalRuntimeModelOption[], loading = false, error: string | null = null): ModelProvidersStore {
  return {
    providers: shallowRef(providers),
    registeredModels: shallowRef(models),
    isLoadingModelCatalog: shallowRef(loading),
    modelProviderError: shallowRef(error),
  } as unknown as ModelProvidersStore
}

function provider(overrides: Partial<LocalProvider> & Pick<LocalProvider, 'id' | 'displayName'>): LocalProvider {
  return {
    activeRunCount: 0,
    added: true,
    api: null,
    authTypes: ['api_key'],
    authentication: 'api_key',
    baseUrl: null,
    builtinProviderId: overrides.id,
    canSyncModels: true,
    custom: false,
    description: null,
    enabled: true,
    enabledModelCount: 1,
    modelCount: 1,
    requestHeaders: [],
    setupComplete: true,
    status: 'available',
    storedCredentialType: 'api_key',
    supportsClassifierModels: true,
    syncUnavailableReason: null,
    ...overrides,
  }
}

function model(overrides: Partial<LocalRuntimeModelOption> & Pick<LocalRuntimeModelOption, 'providerId' | 'modelId' | 'displayName' | 'type'>): LocalRuntimeModelOption {
  const nonChat = overrides.type !== 'chat'
  return {
    api: 'openai-completions',
    available: true,
    capabilities: ['text'],
    capabilityOverrides: null,
    catalog: { source: null, selection: null, candidates: [] },
    catalogMatch: 'not_applicable',
    contextWindow: nonChat ? null : 4096,
    enabled: true,
    fileInputMimeTypes: [],
    hasParameterOverride: false,
    lastSeenAt: null,
    maxTokens: nonChat ? null : 1024,
    metadataKnown: true,
    overrideContextWindow: null,
    overrideMaxTokens: null,
    reasoningOptions: [],
    serviceTiers: [],
    source: 'builtin',
    sourceCapabilities: { image: false, reasoningOptions: ['off'] },
    sourceContextWindow: nonChat ? null : 4096,
    sourceMaxTokens: nonChat ? null : 1024,
    sourceParametersUpdated: false,
    sourceType: overrides.type,
    typeOverride: null,
    ...overrides,
  }
}
