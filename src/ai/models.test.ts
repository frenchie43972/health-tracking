import { describe, expect, it } from 'vitest'
import { DEFAULT_ROUTING, MODEL_IDS, TASK_NAMES, resolveRoute } from './models'

describe('model routing', () => {
  it('has a default route for every task, using only known model IDs', () => {
    for (const t of TASK_NAMES) {
      expect(MODEL_IDS).toContain(DEFAULT_ROUTING[t].model)
    }
  })

  it('never routes to a date-suffixed model ID', () => {
    for (const id of MODEL_IDS) expect(id).not.toMatch(/\d{8}$/)
  })

  it('applies per-task overrides', () => {
    expect(resolveRoute('workoutParse').model).toBe('claude-haiku-5-5')
    expect(
      resolveRoute('workoutParse', {
        workoutParse: { model: 'claude-sonnet-5-5', effort: 'medium' },
      }),
    ).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium' })
  })
})
