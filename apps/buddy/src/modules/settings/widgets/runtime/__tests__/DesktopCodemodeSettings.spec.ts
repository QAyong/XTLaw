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
    const row = root.querySelector('[data-testid="codemode-classifier-model-setting"]')!
    const select = row.querySelector('.mock-n-select')!
    expect(select.getAttribute('data-placeholder')).toBe('未启用（不开放）')
    expect(select.getAttribute('data-value')).toBe('')
    expect(select.getAttribute('data-disabled')).toBe('false')
    expect(optionLabels(row)).toEqual([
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

describe('codemode text model setting', () => {
  it('hides the text model when CodeMode is off and shows it directly under the decision model', async () => {
    const off = await mount({ codemode: 'off' })
    expect(off.root.querySelector('[data-testid="codemode-setting"]')).not.toBeNull()
    expect(off.root.querySelector('[data-testid="codemode-text-model-setting"]')).toBeNull()

    const on = await mount({ codemode: 'on' })
    const onRow = textRow(on.root)
    expect(onRow).not.toBeNull()
    expect(on.root.querySelector('[data-testid="codemode-classifier-model-setting"]')?.nextElementSibling).toBe(onRow)
    expect(onRow.querySelectorAll('.mock-n-select')).toHaveLength(1)
    expect(onRow.querySelector('a')).toBeNull()
    expect(onRow.textContent).not.toContain('前往模型设置')
    expect(onRow.textContent).not.toContain('模型设置')

    const only = await mount({ codemode: 'only' })
    expect(only.root.querySelector('[data-testid="codemode-text-model-setting"]')).not.toBeNull()
  })

  it('defaults to disabled and lists only enabled available chat models from enabled available providers', async () => {
    const { root } = await mount({
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
        provider({ id: 'closed', displayName: 'Closed', enabled: false }),
        provider({ id: 'locked', displayName: 'Locked', status: 'authentication_required' }),
        provider({ id: 'down', displayName: 'Down', status: 'unavailable' }),
      ], [
        model({ providerId: 'openrouter', modelId: 'openai/gpt-4.1', displayName: 'GPT-4.1', type: 'chat', capabilities: ['text', 'image'], sourceCapabilities: { image: true, reasoningOptions: ['off'] } }),
        model({ providerId: 'openrouter', modelId: 'mini', displayName: 'Mini', type: 'chat' }),
        model({ providerId: 'openrouter', modelId: 'paused', displayName: 'Paused', type: 'chat', enabled: false }),
        model({ providerId: 'openrouter', modelId: 'missing', displayName: 'Missing', type: 'chat', available: false }),
        model({ providerId: 'openrouter', modelId: 'jev', displayName: 'Jev', type: 'classifier' }),
        model({ providerId: 'closed', modelId: 'secret', displayName: 'Secret', type: 'chat' }),
        model({ providerId: 'locked', modelId: 'locked-chat', displayName: 'Locked Chat', type: 'chat' }),
        model({ providerId: 'down', modelId: 'down-chat', displayName: 'Down Chat', type: 'chat' }),
        model({ providerId: 'orphan', modelId: 'orphan-chat', displayName: 'Orphan', type: 'chat' }),
      ]),
    })
    const row = textRow(root)
    const select = row.querySelector('.mock-n-select')!
    expect(select.getAttribute('data-placeholder')).toBe('未启用（不开放）')
    expect(select.getAttribute('data-value')).toBe('')
    expect(select.getAttribute('data-disabled')).toBe('false')
    expect(optionLabels(row)).toEqual([
      'OpenRouter · GPT-4.1',
      'OpenRouter · Mini',
    ])
    expect(row.textContent).not.toContain('支持图片')
    expect(row.querySelector('[data-testid="codemode-text-empty"]')).toBeNull()
    expect(row.querySelector('[data-testid="codemode-text-unavailable"]')).toBeNull()
    expect(row.querySelector('a')).toBeNull()
  })

  it('saves a chat model whose model id contains a slash and clears back to null', async () => {
    const { root, updateSettings } = await mount({
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
      ], [
        model({ providerId: 'openrouter', modelId: 'openai/gpt-4.1', displayName: 'GPT-4.1', type: 'chat' }),
      ]),
    })
    option(textRow(root), 'OpenRouter · GPT-4.1').click()
    await nextTick()
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({
      runtime: { codemodeTextModel: { providerId: 'openrouter', modelId: 'openai/gpt-4.1' } },
    })

    updateSettings.mockClear()
    const selected = await mount({
      textModel: { providerId: 'openrouter', modelId: 'openai/gpt-4.1' },
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
      ], [
        model({ providerId: 'openrouter', modelId: 'openai/gpt-4.1', displayName: 'GPT-4.1', type: 'chat' }),
      ]),
    })
    const row = textRow(selected.root)
    expect(row.querySelector('.mock-n-select__option')?.getAttribute('data-selected')).toBe('true')
    expect(row.querySelectorAll('.mock-n-select')).toHaveLength(1)
    row.querySelector<HTMLButtonElement>('.mock-n-select__clear')?.click()
    await nextTick()
    expect(selected.updateSettings).toHaveBeenCalledExactlyOnceWith({
      runtime: { codemodeTextModel: null },
    })
  })

  it('keeps an unavailable selection visible, explains that text processing is off, and still allows clearing', async () => {
    const { root, updateSettings } = await mount({
      textModel: { providerId: 'openrouter', modelId: 'openai/gpt-4.1' },
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
      ], [
        model({ providerId: 'openrouter', modelId: 'openai/gpt-4.1', displayName: 'GPT-4.1', type: 'chat', available: false }),
        model({ providerId: 'openrouter', modelId: 'mini', displayName: 'Mini', type: 'chat' }),
      ]),
    })
    const row = textRow(root)
    const fallback = option(row, 'openrouter / openai/gpt-4.1')
    expect(fallback.getAttribute('data-disabled')).toBe('true')
    expect(fallback.getAttribute('data-selected')).toBe('true')
    expect(row.querySelector('[data-testid="codemode-text-unavailable"]')?.textContent).toContain('当前已选模型不可用，CodeMode 文本处理能力已停用，请重新选择或清空。')
    expect(optionLabels(row)).toContain('OpenRouter · Mini')
    fallback.click()
    await nextTick()
    expect(updateSettings).not.toHaveBeenCalled()
    option(row, 'OpenRouter · Mini').click()
    await nextTick()
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({
      runtime: { codemodeTextModel: { providerId: 'openrouter', modelId: 'mini' } },
    })
    updateSettings.mockClear()
    row.querySelector<HTMLButtonElement>('.mock-n-select__clear')?.click()
    await nextTick()
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ runtime: { codemodeTextModel: null } })
    expect(row.querySelector('a')).toBeNull()
    expect(row.textContent).not.toContain('前往模型设置')
    expect(row.textContent).not.toContain('模型设置')
    expect(row.querySelectorAll('.mock-n-select')).toHaveLength(1)
  })

  it('does not render a models settings link or a thinking selector, and stays quiet while the catalog is missing or loading', async () => {
    const ready = await mount({ providerSettings: catalog([], []) })
    const readyRow = textRow(ready.root)
    expect(readyRow.querySelector('a')).toBeNull()
    expect(readyRow.querySelectorAll('.mock-n-select')).toHaveLength(1)
    expect(readyRow.textContent).not.toContain('前往模型设置')
    expect(readyRow.textContent).not.toContain('Go to Models')
    expect(readyRow.textContent).not.toContain('模型设置')
    expect(ready.root.querySelector('[data-testid="codemode-text-empty"]')?.textContent).toContain('暂无可用的已启用聊天模型')

    const loading = await mount({
      textModel: { providerId: 'openrouter', modelId: 'gpt' },
      providerSettings: catalog([], [], true),
    })
    const loadingRow = textRow(loading.root)
    expect(loadingRow.querySelector('.mock-n-select')?.getAttribute('data-disabled')).toBe('true')
    expect(loadingRow.querySelector('[data-testid="codemode-text-unavailable"]')).toBeNull()
    expect(loadingRow.querySelector('[data-testid="codemode-text-empty"]')).toBeNull()

    const missing = await mount({ textModel: { providerId: 'openrouter', modelId: 'gpt' } })
    const missingRow = textRow(missing.root)
    expect(missingRow.querySelector('.mock-n-select')?.getAttribute('data-disabled')).toBe('true')
    expect(missingRow.querySelector('[data-testid="codemode-text-unavailable"]')).toBeNull()
    expect(missingRow.querySelector('a')).toBeNull()

    const failed = await mount({
      textModel: { providerId: 'openrouter', modelId: 'gpt' },
      providerSettings: catalog(
        [provider({ id: 'openrouter', displayName: 'OpenRouter' })],
        [model({ providerId: 'openrouter', modelId: 'gpt', displayName: 'GPT', type: 'chat' })],
        false,
        'Service unavailable',
      ),
    })
    const failedRow = textRow(failed.root)
    expect(failedRow.querySelector('.mock-n-select')?.getAttribute('data-disabled')).toBe('true')
    expect(failedRow.querySelector('[data-testid="codemode-text-unavailable"]')).toBeNull()
    expect(failedRow.querySelector('[data-testid="codemode-text-empty"]')).toBeNull()

    const unauthenticated = await mount({
      textModel: { providerId: 'openrouter', modelId: 'openai/gpt-4.1' },
      providerSettings: catalog(
        [provider({ id: 'openrouter', displayName: 'OpenRouter', status: 'authentication_required' })],
        [model({ providerId: 'openrouter', modelId: 'openai/gpt-4.1', displayName: 'GPT-4.1', type: 'chat' })],
      ),
    })
    const unauthenticatedRow = textRow(unauthenticated.root)
    expect(optionLabels(unauthenticatedRow)).toEqual(['openrouter / openai/gpt-4.1'])
    expect(unauthenticatedRow.querySelector('[data-testid="codemode-text-unavailable"]')?.textContent).toContain('不可用')
  })

  it('uses the English text-model copy', async () => {
    const { root } = await mount({
      language: 'en-US',
      providerSettings: catalog([
        provider({ id: 'openrouter', displayName: 'OpenRouter' }),
      ], [
        model({ providerId: 'openrouter', modelId: 'gpt', displayName: 'GPT', type: 'chat', sourceCapabilities: { image: true, reasoningOptions: ['off'] } }),
      ]),
    })
    const row = textRow(root)
    expect(row.querySelector('.mock-n-select')?.getAttribute('data-placeholder')).toBe('Disabled (not exposed)')
    expect(optionLabels(row)).toEqual(['OpenRouter · GPT'])
    expect(row.textContent).toContain('Text model (LLM)')
    expect(row.textContent).toContain('When configured, CodeMode scripts can call the selected chat model for single-shot text processing (thinking disabled by default). Left disabled, the capability is not exposed to CodeMode. Applies on the next run.')
    expect(row.textContent).not.toContain('Image')
    expect(row.querySelectorAll('.mock-n-select')).toHaveLength(1)
    expect(row.querySelector('a')).toBeNull()

    const empty = await mount({ language: 'en-US', providerSettings: catalog([], []) })
    expect(empty.root.querySelector('[data-testid="codemode-text-empty"]')?.textContent).toContain('No enabled chat models are available')

    const unavailable = await mount({
      language: 'en-US',
      textModel: { providerId: 'openrouter', modelId: 'gpt' },
      providerSettings: catalog(
        [provider({ id: 'openrouter', displayName: 'OpenRouter' })],
        [model({ providerId: 'openrouter', modelId: 'gpt', displayName: 'GPT', type: 'chat', available: false })],
      ),
    })
    expect(unavailable.root.querySelector('[data-testid="codemode-text-unavailable"]')?.textContent).toContain('The selected model is unavailable. CodeMode text processing is disabled until you choose another model or clear it.')
  })
})

async function mount(options: {
  codemode?: CodemodeMode
  classifier?: { providerId: string, modelId: string } | null
  textModel?: { providerId: string, modelId: string } | null
  providerSettings?: ModelProvidersStore
  language?: 'zh-CN' | 'en-US'
} = {}) {
  const updateSettings = vi.fn(async () => true)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup: () => () => h(DesktopCodemodeSettings, {
      config: runtimeConfig(options.codemode ?? 'on', options.classifier ?? null, options.textModel ?? null),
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

function textRow(root: ParentNode): HTMLElement {
  const row = root.querySelector<HTMLElement>('[data-testid="codemode-text-model-setting"]')
  if (!row)
    throw new Error('Missing text model setting')
  return row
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

function runtimeConfig(codemode: CodemodeMode, codemodeClassifierModel: { providerId: string, modelId: string } | null, codemodeTextModel: { providerId: string, modelId: string } | null = null): LexoraConfig {
  return {
    runtime: {
      cacheWarming: 'off',
      codemode,
      codemodeOverflow: 'wait',
      codemodeWorkerLimit: 8,
      codemodeClassifierModel,
      codemodeTextModel,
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
