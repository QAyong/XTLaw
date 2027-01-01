import { describe, expect, it } from 'vitest'
import { builtinSettings } from '../builtinSettings'
import { SettingsRegistry } from '../settingsRegistry'
import { searchSettings } from '../settingsSearch'

function createModules() {
  const registry = new SettingsRegistry()
  registry.register('settings', builtinSettings)
  return [...registry.modules]
}

describe('image generation settings search', () => {
  it('finds the shared default/selected model list by new, legacy and hint terms across locales', () => {
    const modules = createModules()
    const zhQueries = ['默认模型', '默认生图模型', '指定生图模型', '补充生图模型', '生图模型', '列表顺序', '其他服务商', '列表外']
    for (const query of zhQueries) {
      const hits = searchSettings(modules, 'zh-CN', query).filter(entry => entry.target === 'models.generateModel')
      expect(hits.length, query).toBeGreaterThan(0)
      expect(hits[0]?.fallbackTarget).toBe('models.generateMode')
    }

    expect(searchSettings(modules, 'zh-CN', '默认模型').find(entry => entry.target === 'models.generateModel')?.title).toBe('默认模型')

    const enQueries = ['default models', 'default model', 'image generation model', 'in list order', 'other providers']
    for (const query of enQueries) {
      const hits = searchSettings(modules, 'en-US', query).filter(entry => entry.target === 'models.generateModel')
      expect(hits.length, query).toBeGreaterThan(0)
    }
    expect(searchSettings(modules, 'en-US', 'default models').find(entry => entry.target === 'models.generateModel')?.title).toBe('Default models')

    expect(searchSettings(modules, 'en-US', '默认模型').some(entry => entry.target === 'models.generateModel')).toBe(true)
    expect(searchSettings(modules, 'zh-CN', 'Default models').some(entry => entry.target === 'models.generateModel')).toBe(true)
  })

  it('keeps understanding search entries unchanged and finds generation mode options', () => {
    const modules = createModules()
    const understandModels = searchSettings(modules, 'zh-CN', '补充模型').filter(entry => entry.target === 'models.understandModel')
    expect(understandModels.length).toBeGreaterThan(0)
    expect(understandModels[0]).toMatchObject({
      title: '补充模型',
      fallbackTarget: 'models.understandMode',
    })

    for (const query of ['按需', '指定模型', '当前模型', 'on-demand']) {
      expect(searchSettings(modules, 'zh-CN', query).some(entry => entry.target === 'models.generateMode'), query).toBe(true)
    }
    for (const query of ['按需', '指定模型']) {
      expect(searchSettings(modules, 'zh-CN', query).some(entry => entry.target === 'models.understandMode'), query).toBe(true)
    }

    for (const query of ['模型', '默认模型', '生图', '按需', 'image model']) {
      const results = searchSettings(modules, 'zh-CN', query)
      expect(new Set(results.map(entry => entry.id)).size).toBe(results.length)
    }
  })
})
