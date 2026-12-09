import { z } from 'zod'

/**
 * Right-sized model per task ("no flamethrower to light a candle").
 * Change a default only with evidence from `npm run eval`. Exact IDs only — no date suffixes.
 */

export const MODEL_IDS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'] as const
export const ModelIdSchema = z.enum(MODEL_IDS)
export type ModelId = z.infer<typeof ModelIdSchema>

export const EffortSchema = z.enum(['low', 'medium', 'high'])
export type Effort = z.infer<typeof EffortSchema>

export const MODEL_LABELS: Record<ModelId, string> = {
  'claude-haiku-5-5': 'Haiku 5.5 (fast, cheapest)',
  'claude-sonnet-5-5': 'Sonnet 5.5 (balanced)',
  'claude-opus-5-5': 'Opus 5.5 (most capable)',
}

export const TASK_NAMES = ['foodParse'] as const
export const TaskNameSchema = z.enum(TASK_NAMES)
export type TaskName = z.infer<typeof TaskNameSchema>

export const TaskRouteSchema = z.object({ model: ModelIdSchema, effort: EffortSchema })
export type TaskRoute = z.infer<typeof TaskRouteSchema>

export const DEFAULT_ROUTING: Record<TaskName, TaskRoute> = {
  // Accuracy matters: portion sizes, cooking fats, choosing the right USDA match. Photos too.
  foodParse: { model: 'claude-sonnet-5-5', effort: 'low' },
}

export const TASK_LABELS: Record<TaskName, string> = {
  foodParse: 'Reading meals (text and photos)',
}

export type ModelOverrides = Partial<Record<TaskName, TaskRoute>>

export function resolveRoute(task: TaskName, overrides: ModelOverrides = {}): TaskRoute {
  return overrides[task] ?? DEFAULT_ROUTING[task]
}
