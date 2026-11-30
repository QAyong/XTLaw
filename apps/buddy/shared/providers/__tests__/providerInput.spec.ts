import { describe, expect, it } from 'vitest'
import { customProviderModelSchema, DEFAULT_CUSTOM_MODEL_MAX_TOKENS, defaultCustomModelMaxTokens } from '../providerInput'

describe('custom model token defaults', () => {
  it('narrows an omitted output limit to a smaller context and keeps an explicit value', () => {
    expect(defaultCustomModelMaxTokens(8_000)).toBe(8_000)
    expect(defaultCustomModelMaxTokens(128_000)).toBe(DEFAULT_CUSTOM_MODEL_MAX_TOKENS)
    expect(defaultCustomModelMaxTokens(null)).toBe(DEFAULT_CUSTOM_MODEL_MAX_TOKENS)

    expect(customProviderModelSchema.parse({ id: 'small', contextWindow: 8_000 })).toMatchObject({
      type: 'chat',
      contextWindow: 8_000,
      maxTokens: 8_000,
    })
    expect(customProviderModelSchema.parse({ id: 'explicit', contextWindow: 8_000, maxTokens: 2_048 })).toMatchObject({
      contextWindow: 8_000,
      maxTokens: 2_048,
    })
    expect(customProviderModelSchema.parse({ id: 'default' })).toMatchObject({
      contextWindow: 128_000,
      maxTokens: DEFAULT_CUSTOM_MODEL_MAX_TOKENS,
    })
  })

  it('does not invent chat token defaults for classifier models', () => {
    expect(customProviderModelSchema.parse({
      id: 'jev',
      input: ['text', 'image'],
      reasoning: false,
      type: 'classifier',
    })).toMatchObject({
      type: 'classifier',
      contextWindow: null,
      maxTokens: null,
      input: ['text', 'image'],
    })
  })
})
