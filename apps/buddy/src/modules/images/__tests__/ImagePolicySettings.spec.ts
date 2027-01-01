// @vitest-environment jsdom
import type { ImageCandidate, ImagePolicy, ImageReadingCandidate, ImageTarget } from '@buddy-shared/images/imagePreferences'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { translateBuddy } from '@/i18n/buddyI18n'
import ImagePolicySettings from '../ImagePolicySettings.vue'

const cleanups: Array<() => void> = []
afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()))

function imageCandidate(modelId: string, title: string): ImageCandidate {
  return {
    target: { kind: 'model', providerId: 'fixture', modelId },
    title,
    owner: 'Fixture',
    managementPage: true,
    available: true,
    support: {
      operations: ['generate', 'edit'],
      maxReferenceImages: 2,
      sizes: ['auto'],
      qualities: ['auto'],
      backgrounds: ['auto'],
    },
  }
}

function readingCandidate(modelId: string, title: string): ImageReadingCandidate {
  return {
    target: { kind: 'model', providerId: 'fixture', modelId },
    title,
    owner: 'Fixture',
    managementPage: true,
    available: true,
    support: { operations: ['understand', 'document'] },
  }
}

const alpha = imageCandidate('alpha', 'Alpha')
const beta = imageCandidate('beta', 'Beta')
const gamma = imageCandidate('gamma', 'Gamma')
const alphaTarget: ImageTarget = alpha.target
const betaTarget: ImageTarget = beta.target
const gammaTarget: ImageTarget = gamma.target

function mountPolicy(initial: ImagePolicy, options: { operation: 'understand' | 'generate', language?: BuddyLocale, candidates?: (ImageCandidate | ImageReadingCandidate)[] }) {
  const language = options.language ?? 'zh-CN'
  const candidates = options.candidates ?? (options.operation === 'generate' ? [alpha, beta, gamma] : [readingCandidate('alpha', 'Alpha'), readingCandidate('beta', 'Beta')])
  const policy = ref<ImagePolicy>(structuredClone(initial))
  const emitted: ImagePolicy[] = []
  const root = document.createElement('div')
  root.className = 'buddy-app'
  document.body.append(root)
  const app = createApp({
    setup: () => () => h(ImagePolicySettings, {
      policy: policy.value,
      operation: options.operation,
      candidates,
      language,
      disabled: false,
      onChange: (next: ImagePolicy) => {
        emitted.push(next)
        policy.value = next
      },
    }),
  })
  app.mount(root)
  cleanups.push(() => {
    app.unmount()
    root.remove()
    document.querySelectorAll('.desktop-model-picker').forEach(element => element.parentElement?.remove())
  })

  const modeRow = () => root.querySelector<HTMLElement>(`[data-settings-target="models.${options.operation}Mode"]`)!
  const modelRow = () => root.querySelector<HTMLElement>(`[data-settings-target="models.${options.operation}Model"]`)
  const tabs = () => [...modeRow().querySelectorAll<HTMLElement>('.desktop-segmented-control .n-tabs-tab[data-name]')]
  const trigger = () => modelRow()?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')

  return {
    root,
    policy,
    emitted,
    modelRow,
    trigger,
    tabLabels: () => tabs().map(tab => tab.textContent?.trim()),
    async clickMode(label: string) {
      const tab = tabs().find(item => item.textContent?.trim() === label)
      expect(tab, `mode tab ${label}`).toBeDefined()
      tab!.click()
      await nextTick()
      await nextTick()
    },
    label: () => modelRow()?.querySelector('strong')?.textContent,
    description: () => modelRow()?.querySelector('small[id$="-description"]')?.textContent,
    error: () => modelRow()?.querySelector('[role="alert"]')?.textContent,
    async openSelect() {
      trigger()!.click()
      await nextTick()
    },
    choice(title: string) {
      return [...root.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')].find(button => button.textContent?.includes(title))
    },
    action(label: string) {
      return [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.getAttribute('aria-label') === label)
    },
    moveUp(name: string) {
      return translateBuddy(language, 'desktop.models.selection.moveUp', { name })
    },
    clearLabel: () => translateBuddy(language, 'desktop.models.selection.clear'),
  }
}

describe('image policy settings for generation', () => {
  it('shares one ordered multi-select list between auto and selected without resetting on switches', async () => {
    const ui = mountPolicy({ mode: 'selected', target: alphaTarget, fallbacks: [betaTarget, gammaTarget] }, { operation: 'generate' })
    expect(ui.tabLabels()).toEqual(['按需', '指定模型', '当前模型'])
    expect(ui.label()).toBe('模型')
    expect(ui.description()).toBe('按列表顺序生图。仅在允许重试的错误发生时尝试下一个模型。')
    expect(ui.trigger()?.textContent).toContain('Alpha')
    expect(ui.trigger()?.textContent).toContain('+2')
    expect(ui.error()).toBeUndefined()

    await ui.clickMode('按需')
    expect(ui.policy.value).toEqual({ mode: 'auto', target: alphaTarget, fallbacks: [betaTarget, gammaTarget] })
    expect(ui.label()).toBe('默认模型')
    expect(ui.description()).toContain('默认按列表顺序尝试，成功后即停止')
    expect(ui.description()).toContain('在对话中指定模型')
    expect(ui.description()).toContain('列表外')
    expect(ui.description()).toContain('其他服务商')
    expect(ui.error()).toBeUndefined()

    await ui.openSelect()
    ui.action(ui.moveUp('Beta'))!.click()
    await nextTick()
    expect(ui.policy.value).toEqual({ mode: 'auto', target: betaTarget, fallbacks: [alphaTarget, gammaTarget] })

    await ui.clickMode('指定模型')
    expect(ui.policy.value).toEqual({ mode: 'selected', target: betaTarget, fallbacks: [alphaTarget, gammaTarget] })
    expect(ui.emitted.at(-1)).toEqual({ mode: 'selected', target: betaTarget, fallbacks: [alphaTarget, gammaTarget] })
    expect(ui.label()).toBe('模型')
    expect(ui.description()).toBe('按列表顺序生图。仅在允许重试的错误发生时尝试下一个模型。')
    expect(ui.trigger()?.textContent).toContain('Beta')
  })

  it('normalizes legacy auto policies with only fallbacks when switching modes', async () => {
    const ui = mountPolicy({ mode: 'auto', target: null, fallbacks: [betaTarget, alphaTarget] }, { operation: 'generate' })
    expect(ui.label()).toBe('默认模型')
    expect(ui.trigger()?.textContent).toContain('Beta')
    expect(ui.trigger()?.textContent).toContain('+1')

    await ui.clickMode('指定模型')
    expect(ui.policy.value).toEqual({ mode: 'selected', target: betaTarget, fallbacks: [alphaTarget] })
    expect(ui.emitted.at(-1)).toEqual({ mode: 'selected', target: betaTarget, fallbacks: [alphaTarget] })
    expect(ui.error()).toBeUndefined()
  })

  it('allows an empty auto list with a concise hint and keeps native round-trips non-destructive', async () => {
    const ui = mountPolicy({ mode: 'auto', target: null, fallbacks: [] }, { operation: 'generate' })
    expect(ui.label()).toBe('默认模型')
    expect(ui.description()).toBe('未设置默认模型时，AI 会从所有可用的生图模型中选择。你也可以在对话中指定模型。')
    expect(ui.error()).toBeUndefined()
    expect(ui.trigger()?.textContent).toContain('可选')

    await ui.clickMode('指定模型')
    expect(ui.policy.value).toEqual({ mode: 'selected', target: null, fallbacks: [] })
    expect(ui.label()).toBe('模型')
    expect(ui.error()).toBe('请选择模型')
    const describedBy = ui.trigger()?.getAttribute('aria-describedby') ?? ''
    expect(describedBy.split(/\s+/).length).toBe(2)

    await ui.openSelect()
    ui.choice('Alpha')!.click()
    await nextTick()
    expect(ui.policy.value).toEqual({ mode: 'selected', target: alphaTarget, fallbacks: [] })
    expect(ui.error()).toBeUndefined()

    await ui.clickMode('当前模型')
    expect(ui.modelRow()).toBeNull()
    await ui.clickMode('按需')
    expect(ui.policy.value).toEqual({ mode: 'auto', target: alphaTarget, fallbacks: [] })
    expect(ui.label()).toBe('默认模型')
    expect(ui.description()).toContain('默认按列表顺序尝试')
    expect(ui.error()).toBeUndefined()
  })

  it('supports clearing to empty auto and renders English labels and hints', async () => {
    const ui = mountPolicy({ mode: 'auto', target: alphaTarget, fallbacks: [betaTarget] }, { operation: 'generate', language: 'en-US' })
    expect(ui.tabLabels()).toEqual(['Auto', 'Selected', 'Current model'])
    expect(ui.label()).toBe('Default models')
    expect(ui.description()).toContain('in list order')
    expect(ui.description()).toContain('other providers')

    ui.action(ui.clearLabel())!.click()
    await nextTick()
    expect(ui.policy.value).toEqual({ mode: 'auto', target: null, fallbacks: [] })
    expect(ui.description()).toBe('With no defaults set, AI chooses from all available image models. You can also specify a model in chat.')
    expect(ui.error()).toBeUndefined()

    await ui.clickMode('Selected')
    expect(ui.error()).toBe('Choose a model')
  })
})

describe('image policy settings for understanding (unchanged)', () => {
  it('keeps supplementary model labels, placeholders and mode-switch payloads as before', async () => {
    const ui = mountPolicy({ mode: 'auto', target: null, fallbacks: [alphaTarget] }, { operation: 'understand' })
    expect(ui.tabLabels()).toEqual(['按需', '指定模型', '当前模型'])
    expect(ui.label()).toBe('补充模型')
    expect(ui.description()).toBeUndefined()
    expect(ui.trigger()?.getAttribute('aria-describedby')).toBeNull()
    expect(ui.trigger()?.textContent).toContain('Alpha')

    await ui.clickMode('指定模型')
    expect(ui.emitted.at(-1)).toEqual({ mode: 'selected', target: null, fallbacks: [alphaTarget] })
    expect(ui.label()).toBe('模型')
    expect(ui.description()).toBeUndefined()

    await ui.clickMode('按需')
    expect(ui.emitted.at(-1)).toEqual({ mode: 'auto', target: null, fallbacks: [alphaTarget] })
    expect(ui.label()).toBe('补充模型')
    expect(ui.description()).toBeUndefined()
  })
})
