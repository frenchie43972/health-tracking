import { parseWith, type AiDeps } from '../ai/parse'
import {
  WORKOUT_PROMPT_VERSION,
  WORKOUT_SYSTEM,
  WorkoutParseSchema,
  workoutUser,
  type WorkoutParse,
} from '../ai/prompts/workout'
import {
  activityKind,
  activityLabel,
  estimateBurn,
  estimateLiftingMinutes,
  type Activity,
  type BurnEstimate,
  type Intensity,
} from '../calc/met'
import { distanceToKm, lbToKg } from '../calc/units'
import { WorkoutSchema, type UnitSystem, type Workout } from '../schemas/records'

type Exercise = Workout['exercises'][number]
type Segment = WorkoutParse['segments'][number]

/** One parsed activity, editable in the preview before the burn is computed and saved. */
export interface WorkoutDraft {
  label: string
  activity: Activity
  intensity: Intensity
  durationMin: number
  durationStated: boolean
  /** How code arrived at the duration (dropped if the person edits the minutes). */
  durationNote?: string
  distanceKm?: number
  exercises: Exercise[]
  assumptions: string[]
}

export interface AnalyzeWorkoutResult {
  drafts: WorkoutDraft[]
  note: string | null
  modelId: string
  promptVersion: string
}

const MAX_MIN = 1440
const clamp = (x: number | null | undefined, max: number) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(0, x)) : 0

/** text → segments (Claude) → drafts with units converted and durations filled in by code. */
export async function analyzeWorkout(
  text: string,
  opts: { ai: AiDeps; signal?: AbortSignal; unitSystem?: UnitSystem },
): Promise<AnalyzeWorkoutResult> {
  const r = await parseWith(opts.ai, {
    system: WORKOUT_SYSTEM,
    user: workoutUser(text),
    schema: WorkoutParseSchema,
    signal: opts.signal,
  })
  return {
    drafts: toDrafts(r.data, opts.unitSystem ?? 'imperial'),
    note: r.data.note,
    modelId: r.model,
    promptVersion: WORKOUT_PROMPT_VERSION,
  }
}

/** All segments → drafts, then a stated session total is reconciled across them. */
export function toDrafts(parse: WorkoutParse, unitSystem: UnitSystem = 'imperial'): WorkoutDraft[] {
  // A unit written anywhere applies to unitless loads; otherwise the person's unit setting.
  const groups = parse.segments.flatMap((s) => s.exercises.flatMap((e) => e.setGroups))
  const written = groups.find((g) => g.loadUnit != null)?.loadUnit
  const defaultUnit = written ?? (unitSystem === 'metric' ? 'kg' : 'lb')
  const assumedUnit = groups.some((g) => g.load != null && g.loadUnit == null)
  const drafts = parse.segments.map((s) => toDraft(s, defaultUnit))
  if (assumedUnit && drafts[0])
    drafts[0].assumptions.push(`Loads without a unit read as ${defaultUnit}`)
  return reconcileSession(drafts, parse.sessionDurationMin)
}

export function toDraft(seg: Segment, defaultUnit: 'lb' | 'kg' = 'lb'): WorkoutDraft {
  const assumptions = [...seg.assumptions]
  const exercises: Exercise[] = seg.exercises.map((e) => ({
    name: e.name.trim() || 'Exercise',
    muscleGroups: [...e.muscleGroups],
    sets: e.setGroups.flatMap((g) =>
      Array.from({ length: Math.min(50, Math.max(0, Math.round(g.sets))) }, () => {
        const unit = g.loadUnit ?? defaultUnit
        return {
          ...(g.reps != null ? { reps: Math.round(clamp(g.reps, 1000)) } : {}),
          ...(g.load != null && g.load > 0
            ? { loadKg: Math.round(clamp(unit === 'kg' ? g.load : lbToKg(g.load), 1000) * 10) / 10 }
            : {}),
          ...(g.durationSec != null ? { durationSec: clamp(g.durationSec, 86400) } : {}),
        }
      }),
    ),
  }))

  // Distance: as written, else laps × lap length.
  let distanceKm: number | undefined
  if (seg.distance != null && seg.distanceUnit != null && seg.distance > 0) {
    distanceKm = distanceToKm(seg.distance, seg.distanceUnit)
  } else if (seg.laps != null && seg.lapLength != null && seg.lapUnit != null && seg.laps > 0) {
    distanceKm = distanceToKm(seg.laps * seg.lapLength, seg.lapUnit)
    assumptions.push(
      `Distance ${Math.round(distanceKm * 1000)} m from ${seg.laps} × ${seg.lapLength} ${seg.lapUnit}`,
    )
  }
  if (distanceKm !== undefined) distanceKm = Math.min(1000, distanceKm)

  // Duration: stated > pace × distance > set count (lifting) > model estimate.
  let durationMin = clamp(seg.durationMin, MAX_MIN)
  let durationStated = seg.durationMin != null && durationMin > 0
  let durationNote: string | undefined
  if (
    !durationStated &&
    seg.paceSec != null &&
    seg.paceUnit != null &&
    seg.paceSec > 0 &&
    distanceKm
  ) {
    const units = seg.paceUnit === 'mi' ? distanceKm / 1.609344 : distanceKm
    durationMin = clamp((seg.paceSec * units) / 60, MAX_MIN)
    // Derived from stated numbers, so it counts as stated (and pace drives the MET).
    durationStated = durationMin > 0
    durationNote = `Duration ${Math.round(durationMin)} min from stated pace × distance`
  }
  if (!durationStated) {
    const totalSets = exercises.reduce((n, e) => n + e.sets.length, 0)
    if (activityKind(seg.activity) === 'resistance' && totalSets > 0) {
      durationMin = Math.min(MAX_MIN, estimateLiftingMinutes(totalSets))
      durationNote = `Duration estimated at ${durationMin} min from ${totalSets} sets (~3 min per set incl. rest, plus warm-up)`
    } else {
      durationMin = clamp(seg.estimatedDurationMin, MAX_MIN)
      if (durationMin > 0) durationNote = `Duration estimated at ${Math.round(durationMin)} min`
    }
  }

  return {
    label: seg.label.trim() || seg.activity,
    activity: seg.activity,
    intensity: seg.intensity,
    durationMin: Math.round(durationMin),
    durationStated,
    ...(durationNote ? { durationNote } : {}),
    ...(distanceKm !== undefined ? { distanceKm } : {}),
    exercises,
    assumptions,
  }
}

/**
 * Apply a stated session total ("60 min including 10 on the treadmill"):
 * - if one segment equals the total while others are stated too, the total was copied into it:
 *   subtract the others from it;
 * - otherwise unstated segments share what's left of the total (proportionally to their
 *   estimates, or equally).
 */
export function reconcileSession(
  drafts: WorkoutDraft[],
  sessionMin: number | null,
): WorkoutDraft[] {
  const total = clamp(sessionMin, MAX_MIN)
  if (!total || drafts.length === 0) return drafts
  const out = drafts.map((d) => ({ ...d, assumptions: [...d.assumptions] }))
  const stated = out.filter((d) => d.durationStated)
  const statedSum = stated.reduce((n, d) => n + d.durationMin, 0)

  const copied = out.find((d) => d.durationStated && d.durationMin === total)
  if (copied && stated.length > 1 && statedSum > total) {
    copied.durationMin = Math.max(0, total - (statedSum - total))
    copied.durationNote = `${copied.durationMin} min = ${total} min session minus the other activities`
    return out
  }

  const unstated = out.filter((d) => !d.durationStated)
  const left = total - statedSum
  if (unstated.length === 0 || left <= 0) return out
  const weights = unstated.map((d) => d.durationMin || 1)
  const wSum = weights.reduce((a, b) => a + b, 0)
  unstated.forEach((d, i) => {
    d.durationMin = Math.round((left * weights[i]!) / wSum)
    d.durationStated = true
    d.durationNote =
      unstated.length === 1 && stated.length === 0
        ? undefined
        : `${d.durationMin} min of the ${total} min session total`
  })
  return out
}

export function burnFor(d: WorkoutDraft, weightKg: number): BurnEstimate {
  return estimateBurn({
    activity: d.activity,
    intensity: d.intensity,
    durationMin: d.durationMin,
    durationStated: d.durationStated,
    weightKg,
    distanceKm: d.distanceKm,
  })
}

/** Build the stored record (validated). Burn is recomputed here so it always matches the draft. */
export function toWorkoutRecord(
  d: WorkoutDraft,
  meta: {
    id: string
    timestamp: number
    rawText: string
    weightKg: number
    modelId?: string
    promptVersion?: string
  },
): Workout {
  const burn = burnFor(d, meta.weightKg)
  const assumptions = [...d.assumptions]
  // Schema bound (30,000 kcal ≈ a day-long ultra); beyond it the input is almost surely a typo.
  const cap = (x: number) => Math.min(30000, x)
  if (burn.kcalHigh > 30000) assumptions.push('Burn capped at 30,000 kcal; check the duration')
  if (d.durationNote) assumptions.push(d.durationNote)
  if (burn.paceIgnored) assumptions.push(burn.paceIgnored)
  return WorkoutSchema.parse({
    id: meta.id,
    timestamp: meta.timestamp,
    rawText: meta.rawText,
    kind: activityKind(d.activity),
    activity: d.activity,
    label: d.label,
    durationMin: d.durationMin,
    durationStated: d.durationStated,
    ...(d.distanceKm !== undefined ? { distanceM: Math.round(d.distanceKm * 1000) } : {}),
    exercises: d.exercises,
    intensity: d.intensity,
    met: burn.met,
    metRef: burn.metRef,
    kcalLow: cap(burn.kcalLow),
    kcalHigh: cap(burn.kcalHigh),
    weightKg: meta.weightKg,
    modelId: meta.modelId,
    promptVersion: meta.promptVersion,
    assumptions,
  })
}

/** Turn a stored workout back into an editable draft. */
export function draftFromWorkout(w: Workout): WorkoutDraft {
  return {
    label: w.label ?? (w.activity ? activityLabel(w.activity) : w.kind),
    activity: w.activity ?? (w.kind === 'resistance' ? 'resistance' : 'other'),
    intensity: w.intensity,
    durationMin: w.durationMin,
    durationStated: w.durationStated ?? true,
    ...(w.distanceM !== undefined ? { distanceKm: w.distanceM / 1000 } : {}),
    exercises: w.exercises,
    assumptions: w.assumptions,
  }
}
