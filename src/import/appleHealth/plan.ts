/**
 * Turns scanned Apple Health data into records to add, without touching the database, so the
 * preview can show exactly what an import will do before anything is written.
 *
 * Calories: Apple/Fitbit report device "active energy", but this app estimates burn the same way
 * for every workout (Compendium MET × body weight × time, see src/calc/met.ts), so trends don't
 * shift depending on where a workout came from. The device figure is kept in `assumptions`.
 */
import {
  activityKind,
  activityLabel,
  estimateBurn,
  type Activity,
  type Intensity,
} from '../../calc/met'
import { WeighInSchema, WorkoutSchema, type WeighIn, type Workout } from '../../schemas/records'
import type { ScanResult } from './read'

export const APPLE_HEALTH_IMPORT_VERSION = 'import:apple-health-v1'

/**
 * HKWorkoutActivityType (prefix removed) → our activity, plus the intensity to assume where the
 * type itself implies one. Unlisted types import as "other" (generic MET, wider range).
 * Compendium codes are in src/calc/met.ts.
 */
const ACTIVITY_MAP: Record<string, { activity: Activity; intensity?: Intensity; label?: string }> =
  {
    Running: { activity: 'running' },
    Walking: { activity: 'walking' },
    Hiking: { activity: 'hiking' },
    Cycling: { activity: 'cycling' },
    // HealthKit uses one type for on-water rowing and the erg; the erg MET (7.0) is used for both.
    Rowing: { activity: 'rowing', label: 'Rowing' },
    Elliptical: { activity: 'elliptical' },
    StairClimbing: { activity: 'stair_climber' },
    Swimming: { activity: 'swimming' },
    Yoga: { activity: 'yoga' },
    // Stretching-type sessions: yoga, Hatha (02150, 2.5 MET) is the nearest entry; the generic
    // 4.5 MET would overstate them.
    Flexibility: { activity: 'yoga', label: 'Flexibility' },
    Cooldown: { activity: 'yoga', label: 'Cooldown' },
    MindAndBody: { activity: 'yoga', label: 'Mind and body' },
    Pilates: { activity: 'yoga', label: 'Pilates' },
    TraditionalStrengthTraining: { activity: 'resistance' },
    FunctionalStrengthTraining: { activity: 'resistance', label: 'Functional strength training' },
    CoreTraining: { activity: 'calisthenics', label: 'Core training' },
    // HIIT is vigorous by definition: 02040 circuit training, minimal rest, vigorous (8.0 MET).
    HighIntensityIntervalTraining: { activity: 'circuit', intensity: 'vigorous', label: 'HIIT' },
    CrossTraining: { activity: 'circuit', label: 'Cross training' },
    MixedCardio: { activity: 'circuit', label: 'Mixed cardio' },
  }

export function mapActivity(type: string, indoor?: boolean): Activity {
  const a = ACTIVITY_MAP[type]?.activity ?? 'other'
  return a === 'cycling' && indoor ? 'cycling_stationary' : a
}

/** "TraditionalStrengthTraining" → "Traditional strength training" */
export function humanizeType(type: string): string {
  const words = type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A weigh-in this close to one already kept is treated as the same weigh-in. */
export const WEIGH_IN_DUP_MS = 60 * 60_000
/** Two workouts of the same kind starting this close together are the same session. */
export const WORKOUT_DUP_START_MS = 10 * 60_000

export interface ImportPlan {
  weighIns: WeighIn[]
  workouts: Workout[]
  stats: {
    weighIns: { found: number; duplicate: number; invalid: number }
    workouts: { found: number; duplicate: number; invalid: number; noWeight: number }
    /** Activity label → count, for workouts that will be added. */
    byActivity: Record<string, number>
    /** ms timestamps of the earliest and latest record that will be added. */
    range?: { from: number; to: number }
  }
}

export interface Existing {
  weighIns: Pick<WeighIn, 'id' | 'timestamp' | 'kg'>[]
  workouts: Pick<
    Workout,
    'id' | 'timestamp' | 'durationMin' | 'kind' | 'activity' | 'promptVersion'
  >[]
}

export function planAppleHealthImport(scan: ScanResult, existing: Existing): ImportPlan {
  const stats: ImportPlan['stats'] = {
    weighIns: {
      found: scan.weighIns.length + (scan.unreadable?.weighIns ?? 0),
      duplicate: 0,
      invalid: scan.unreadable?.weighIns ?? 0,
    },
    workouts: {
      found: scan.workouts.length + (scan.unreadable?.workouts ?? 0),
      duplicate: 0,
      invalid: scan.unreadable?.workouts ?? 0,
      noWeight: 0,
    },
    byActivity: {},
  }

  // --- Weigh-ins -------------------------------------------------------------------------
  // The same weigh-in often arrives from two apps (e.g. a smart scale's app and Fitbit), so
  // collapse anything within an hour of a weigh-in already kept or already in the app.
  const ids = new Set([
    ...existing.weighIns.map((w) => w.id),
    ...existing.workouts.map((w) => w.id),
  ])
  const keptTimes = existing.weighIns.map((w) => w.timestamp).sort((a, b) => a - b)
  const weighIns: WeighIn[] = []
  for (const w of [...scan.weighIns].sort((a, b) => a.timestamp - b.timestamp)) {
    const kg = Math.round(w.kg * 100) / 100
    const rec = WeighInSchema.safeParse({
      id: `ah-weight-${w.timestamp}`,
      timestamp: w.timestamp,
      kg,
      source: 'import',
    })
    if (!rec.success) {
      stats.weighIns.invalid++
      continue
    }
    if (ids.has(rec.data.id) || nearSorted(keptTimes, w.timestamp, WEIGH_IN_DUP_MS)) {
      stats.weighIns.duplicate++
      continue
    }
    weighIns.push(rec.data)
    insertSorted(keptTimes, w.timestamp)
    ids.add(rec.data.id)
  }

  // Weight for burn estimates: latest weigh-in at or before the workout, else the earliest one
  // (same rule as weightAt in src/db/profile.ts), over existing and newly imported weigh-ins.
  const allWeights = [...existing.weighIns, ...weighIns].sort((a, b) => a.timestamp - b.timestamp)
  const weightAtTime = (t: number): number | undefined => {
    if (allWeights.length === 0) return undefined
    let lo = 0
    let hi = allWeights.length - 1
    let best = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (allWeights[mid]!.timestamp <= t) {
        best = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return allWeights[best >= 0 ? best : 0]!.kg
  }

  // --- Workouts --------------------------------------------------------------------------
  const kept: Existing['workouts'] = [...existing.workouts]
  const workouts: Workout[] = []
  for (const w of [...scan.workouts].sort((a, b) => a.start - b.start)) {
    const durationMin = Math.round(w.durationMin * 10) / 10
    if (!(durationMin >= 1 && durationMin <= 1440)) {
      stats.workouts.invalid++
      continue
    }
    const activity = mapActivity(w.type, w.indoor)
    const kind = activityKind(activity)
    const intensity: Intensity = ACTIVITY_MAP[w.type]?.intensity ?? 'moderate'
    const id = `ah-workout-${w.start}-${w.type}`
    if (
      ids.has(id) ||
      kept.some((k) => sameActivity(k, activity, kind) && sameSession(k, w.start, durationMin))
    ) {
      stats.workouts.duplicate++
      continue
    }
    const weightKg = weightAtTime(w.start)
    if (weightKg === undefined) {
      stats.workouts.noWeight++
      continue
    }
    // A stationary bike's "distance" is a virtual figure; don't store it as real distance.
    const distanceKm =
      w.distanceKm !== undefined && w.distanceKm > 0 && activity !== 'cycling_stationary'
        ? w.distanceKm
        : undefined
    const burn = estimateBurn({
      activity,
      intensity,
      durationMin,
      durationStated: true,
      weightKg,
      ...(distanceKm !== undefined ? { distanceKm } : {}),
    })
    const label =
      ACTIVITY_MAP[w.type]?.label ??
      (activity === 'other' ? humanizeType(w.type) : activityLabel(activity))
    const assumptions = [
      `Imported from Apple Health (recorded by ${w.source}).`,
      burn.metRef.includes(' mph')
        ? 'MET from the recorded pace.'
        : `Intensity assumed ${intensity}. Edit it if the session was easier or harder.`,
      ...(activity === 'other'
        ? [
            'No specific Compendium entry for this activity; a generic MET was used, so the range is wide.',
          ]
        : []),
      ...(burn.paceIgnored ? [burn.paceIgnored] : []),
      ...(w.deviceKcal !== undefined
        ? [`The device reported ${Math.round(w.deviceKcal)} kcal of active energy.`]
        : []),
    ]
    const rec = WorkoutSchema.safeParse({
      id,
      timestamp: w.start,
      // No device name here: it is often "<first name>'s iPhone", and rawText can reach the model.
      rawText: `Apple Health: ${humanizeType(w.type)}`,
      kind,
      durationMin,
      exercises: [],
      intensity,
      met: burn.met,
      kcalLow: burn.kcalLow,
      kcalHigh: burn.kcalHigh,
      promptVersion: APPLE_HEALTH_IMPORT_VERSION,
      activity,
      label,
      ...(distanceKm !== undefined ? { distanceM: Math.round(distanceKm * 1000) } : {}),
      durationStated: true,
      metRef: burn.metRef,
      weightKg,
      assumptions,
    })
    if (!rec.success) {
      stats.workouts.invalid++
      continue
    }
    workouts.push(rec.data)
    kept.push({
      id,
      timestamp: w.start,
      durationMin,
      kind,
      activity,
      promptVersion: APPLE_HEALTH_IMPORT_VERSION,
    })
    ids.add(id)
    stats.byActivity[label] = (stats.byActivity[label] ?? 0) + 1
  }

  const times = [...weighIns.map((w) => w.timestamp), ...workouts.map((w) => w.timestamp)]
  if (times.length) stats.range = { from: Math.min(...times), to: Math.max(...times) }
  return { weighIns, workouts, stats }
}

/** Compare activities when both are known; older records without one fall back to kind. */
function sameActivity(k: Existing['workouts'][number], activity: Activity, kind: Workout['kind']) {
  return k.activity ? k.activity === activity : k.kind === kind
}

/**
 * Same session: the two overlap by at least half of the shorter one, or start within 10 minutes
 * and overlap at all (so back-to-back sessions, e.g. a HIIT block then a ride, stay separate).
 * Hand-logged workouts are often stamped when logged, i.e. at the end, so for those the
 * interval ending at the timestamp is tried too.
 */
function sameSession(k: Existing['workouts'][number], start: number, durationMin: number) {
  const dur = k.durationMin * 60_000
  const starts = k.promptVersion?.startsWith('import:')
    ? [k.timestamp]
    : [k.timestamp, k.timestamp - dur]
  const bEnd = start + durationMin * 60_000
  return starts.some((aStart) => {
    const overlap = Math.min(aStart + dur, bEnd) - Math.max(aStart, start)
    if (overlap <= 0) return false
    if (Math.abs(aStart - start) <= WORKOUT_DUP_START_MS) return true
    return overlap >= 0.5 * Math.min(dur, durationMin * 60_000)
  })
}

function lowerBound(a: number[], x: number): number {
  let lo = 0
  let hi = a.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (a[mid]! < x) lo = mid + 1
    else hi = mid
  }
  return lo
}
function nearSorted(a: number[], x: number, within: number): boolean {
  const i = lowerBound(a, x)
  return (i < a.length && a[i]! - x <= within) || (i > 0 && x - a[i - 1]! <= within)
}
function insertSorted(a: number[], x: number) {
  a.splice(lowerBound(a, x), 0, x)
}
