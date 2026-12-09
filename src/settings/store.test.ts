import { beforeEach, describe, expect, it } from 'vitest'
import { __reloadSettings, getSettings, updateSettings } from './store'

beforeEach(() => {
  localStorage.clear()
  __reloadSettings()
})

describe('settings store', () => {
  it('persists to localStorage and reloads', () => {
    updateSettings({
      anthropicApiKey: 'test-key',
      modelOverrides: { foodParse: { model: 'claude-opus-5-5', effort: 'low' } },
    })
    __reloadSettings()
    expect(getSettings().anthropicApiKey).toBe('test-key')
    expect(getSettings().modelOverrides.foodParse?.model).toBe('claude-opus-5-5')
  })

  it('treats blank keys as cleared', () => {
    updateSettings({ anthropicApiKey: 'x' })
    updateSettings({ anthropicApiKey: '   ' })
    expect(getSettings().anthropicApiKey).toBeUndefined()
  })

  it('keeps API keys when a stored override references a removed task or model', () => {
    localStorage.setItem(
      'ht.settings.v1',
      JSON.stringify({
        anthropicApiKey: 'k',
        modelOverrides: {
          // tasks removed when the app went food-only
          chat: { model: 'claude-sonnet-5-5', effort: 'medium' },
          workoutParse: { model: 'claude-retired-model', effort: 'low' },
          foodParse: { model: 'claude-opus-5-5', effort: 'low' },
        },
      }),
    )
    __reloadSettings()
    expect(getSettings().anthropicApiKey).toBe('k')
    expect(getSettings().modelOverrides).toEqual({
      foodParse: { model: 'claude-opus-5-5', effort: 'low' },
    })
  })

  it('trims keys on save', () => {
    updateSettings({ anthropicApiKey: '  k  ' })
    expect(getSettings().anthropicApiKey).toBe('k')
  })

  it('falls back to defaults on corrupt storage', () => {
    localStorage.setItem('ht.settings.v1', '{not json')
    __reloadSettings()
    expect(getSettings()).toEqual({ modelOverrides: {} })
  })
})
