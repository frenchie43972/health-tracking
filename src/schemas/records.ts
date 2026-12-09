import { z } from 'zod'

/**
 * Workout activities. Workout logging was removed (the app is food-only now), but the table and
 * schema stay so older data and backups still load.
 */
const ACTIVITIES = [
  'resistance',
  'circuit',
  'calisthenics',
  'running',
  'walking',
  'hiking',
  'cycling',
  'cycling_stationary',
  'rowing',
  'elliptical',
  'stair_climber',
  'swimming',
  'yoga',
  'other',
] as const

/**
 * Zod schemas are the source of truth for every stored record.
 * All quantities are stored in metric (kg, cm, g, mg, m) and converted for display.
 * Timestamps are epoch milliseconds (indexable in IndexedDB).
 */

const id = z.string().min(1)
const timestamp = z.number().int().nonnegative()
const nonNeg = z.number().nonnegative()

export const SexSchema = z.enum(['male', 'female'])
export const ActivityLevelSchema = z.enum([
  'sedentary',
  'light',
  'moderate',
  'active',
  'very_active',
])
export const UnitSystemSchema = z.enum(['imperial', 'metric'])

export const GoalsSchema = z.object({
  dailyKcal: nonNeg.max(10000).optional(),
  dailyProteinG: nonNeg.max(1000).optional(),
  workoutsPerWeek: z.number().int().min(0).max(21).optional(),
  targetWeightKg: z.number().min(20).max(400).optional(),
  /** Planned weight change per week (negative = loss). Bounded to a conservative range. */
  weeklyChangeKg: z.number().min(-1).max(0.5).optional(),
})

export const ProfileSchema = z.object({
  id: z.literal('me'),
  heightCm: z.number().min(50).max(272).optional(),
  birthYear: z.number().int().min(1900).max(2100).optional(),
  sex: SexSchema.optional(),
  activityLevel: ActivityLevelSchema.default('moderate'),
  unitSystem: UnitSystemSchema.default('imperial'),
  goals: GoalsSchema.default({}),
  updatedAt: timestamp,
})

export const WeighInSchema = z.object({
  id,
  timestamp,
  kg: z.number().min(20).max(400),
  source: z.enum(['manual', 'import']),
})

export const ConfidenceSchema = z.enum(['high', 'medium', 'low'])

export const NutrientSourceSchema = z.enum(['usda', 'llm-estimate', 'saved', 'manual'])

export const FoodItemSchema = z.object({
  name: z.string().min(1),
  quantity: nonNeg,
  unit: z.string().min(1),
  grams: nonNeg.max(5000),
  kcal: nonNeg.max(10000),
  proteinG: nonNeg.max(1000),
  carbsG: nonNeg.max(1000),
  fatG: nonNeg.max(1000),
  fiberG: nonNeg.max(500),
  sodiumMg: nonNeg.max(50000),
  source: NutrientSourceSchema,
  fdcId: z.number().int().positive().optional(),
  /** USDA description of the matched entry, shown so the match can be checked. */
  fdcDescription: z.string().optional(),
  confidence: ConfidenceSchema,
  assumptions: z.array(z.string()).default([]),
})

export const MealSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack'])

export const FoodEntrySchema = z.object({
  id,
  timestamp,
  meal: MealSchema,
  rawText: z.string(),
  items: z.array(FoodItemSchema),
  modelId: z.string().optional(),
  promptVersion: z.string().optional(),
  /** "photo": parsed from a meal photo (not stored); rawText is then the optional caption. */
  inputKind: z.enum(['text', 'photo']).optional(),
})

/** What to call an entry in lists: the typed text, or for photos the items found. */
export function foodEntryLabel(e: Pick<FoodEntry, 'rawText' | 'items' | 'inputKind'>): string {
  if (e.inputKind !== 'photo') return e.rawText
  const names = e.items.map((i) => i.name.split(',')[0]).join(', ') || 'Meal photo'
  return `📷 ${names}${e.rawText ? ` (${e.rawText})` : ''}`
}

export const SetSchema = z.object({
  reps: z.number().int().nonnegative().max(1000).optional(),
  loadKg: nonNeg.max(1000).optional(),
  durationSec: nonNeg.max(86400).optional(),
  distanceM: nonNeg.max(1_000_000).optional(),
})

export const ExerciseSchema = z.object({
  name: z.string().min(1),
  muscleGroups: z.array(z.string()).default([]),
  sets: z.array(SetSchema).default([]),
})

export const WorkoutSchema = z.object({
  id,
  timestamp,
  rawText: z.string(),
  kind: z.enum(['resistance', 'cardio', 'other']),
  durationMin: nonNeg.max(1440),
  exercises: z.array(ExerciseSchema).default([]),
  intensity: z.enum(['light', 'moderate', 'vigorous']),
  /** Compendium of Physical Activities MET value used for the estimate. */
  met: z.number().min(1).max(25),
  /** Active kcal (net of resting energy), low and high end of the estimate. */
  kcalLow: nonNeg.max(30000),
  kcalHigh: nonNeg.max(30000),
  modelId: z.string().optional(),
  promptVersion: z.string().optional(),
  // Added with M2 (optional, no index change, so no Dexie migration needed):
  activity: z.enum(ACTIVITIES).optional(),
  label: z.string().optional(),
  distanceM: nonNeg.max(1_000_000).optional(),
  /** Whether durationMin was stated by the person (false = estimated). */
  durationStated: z.boolean().optional(),
  /** Compendium entry behind `met`. */
  metRef: z.string().optional(),
  /** Body weight used for the estimate. */
  weightKg: z.number().min(20).max(400).optional(),
  assumptions: z.array(z.string()).default([]),
})

export const SavedFoodSchema = z.object({
  id,
  name: z.string().min(1),
  items: z.array(FoodItemSchema).min(1),
  createdAt: timestamp,
})

export const ImportRecordSchema = z.object({
  id,
  fileName: z.string(),
  kind: z.enum(['apple-health', 'garmin-csv', 'fitbit-csv', 'json-backup']),
  importedAt: timestamp,
  counts: z.record(z.string(), z.number().int().nonnegative()),
  /** Ids of the records this import added, so it can be undone (M6; optional, no migration). */
  ids: z
    .object({ weighIns: z.array(id).default([]), workouts: z.array(id).default([]) })
    .optional(),
})

/** AI weekly summary, stored with the aggregates it was written from (auditable, re-generable). */
export const WeeklySummaryRecordSchema = z.object({
  id,
  /** Local Monday 00:00 of the summarized week. */
  weekStart: timestamp,
  createdAt: timestamp,
  headline: z.string().min(1).max(300),
  wins: z.array(z.string().max(300)).max(3),
  watchouts: z.array(z.string().max(300)).max(3),
  suggestions: z.array(z.string().max(300)).max(3),
  /** The exact input sent to the model. */
  input: z.unknown(),
  modelId: z.string().optional(),
  promptVersion: z.string().optional(),
})

/** Cached USDA FoodData Central responses (not exported; it's a cache). */
export const FdcCacheSchema = z.object({
  key: z.string().min(1),
  data: z.unknown(),
  fetchedAt: timestamp,
})

export type Profile = z.infer<typeof ProfileSchema>
export type Goals = z.infer<typeof GoalsSchema>
export type WeighIn = z.infer<typeof WeighInSchema>
export type FoodItem = z.infer<typeof FoodItemSchema>
export type FoodEntry = z.infer<typeof FoodEntrySchema>
export type Meal = z.infer<typeof MealSchema>
export type Workout = z.infer<typeof WorkoutSchema>
export type SavedFood = z.infer<typeof SavedFoodSchema>
export type ImportRecord = z.infer<typeof ImportRecordSchema>
export type FdcCache = z.infer<typeof FdcCacheSchema>
export type WeeklySummaryRecord = z.infer<typeof WeeklySummaryRecordSchema>
export type Sex = z.infer<typeof SexSchema>
export type ActivityLevel = z.infer<typeof ActivityLevelSchema>
export type UnitSystem = z.infer<typeof UnitSystemSchema>
