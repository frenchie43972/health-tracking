/**
 * Streaming scanner for Apple Health's export.xml. The file is often hundreds of MB to a few GB,
 * so it is fed in text chunks and never held whole. Only the elements the app imports are
 * parsed: body-mass <Record>s and <Workout>s (with their statistics and indoor flag). Everything
 * else (heart rate, steps, the DTD...) is skipped by a cheap prefix check.
 */

export interface ParsedWeighIn {
  /** ms since epoch */
  timestamp: number
  kg: number
  source: string
}

export interface ParsedWorkout {
  /** HKWorkoutActivityType without the prefix, e.g. "Running" */
  type: string
  start: number
  end: number
  durationMin: number
  distanceKm?: number
  /** Device-reported active energy, kcal (kept for reference; the app computes its own). */
  deviceKcal?: number
  indoor?: boolean
  source: string
}

export interface ScanHandlers {
  weighIn(w: ParsedWeighIn): void
  workout(w: ParsedWorkout): void
  /** A matching record that couldn't be read (unknown unit, bad date), so it can be counted. */
  unreadable?(what: 'weighIn' | 'workout'): void
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s: string) =>
  s.indexOf('&') < 0
    ? s
    : s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
        e[0] === '#'
          ? String.fromCodePoint(
              e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)),
            )
          : ENTITIES[e.toLowerCase()]!,
      )

export function parseAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /([\w:]+)\s*=\s*"([^"]*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(tag))) out[m[1]!] = decode(m[2]!)
  return out
}

/** "2026-11-02 07:12:00 -0500" → ms since epoch (the offset is part of the string). */
export function parseHealthDate(s: string | undefined): number | null {
  if (!s) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})\s*([+-])(\d{2}):?(\d{2})$/.exec(
    s.trim(),
  )
  if (!m) return null
  const [, y, mo, d, h, mi, se, sign, oh, om] = m
  const utc = Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +se!)
  const check = new Date(utc)
  // Reject impossible dates (month 13, 31 Feb) instead of letting Date roll them over.
  if (
    check.getUTCMonth() !== +mo! - 1 ||
    check.getUTCDate() !== +d! ||
    +h! > 23 ||
    +mi! > 59 ||
    +se! > 60
  )
    return null
  const offset = (+oh! * 60 + +om!) * 60_000 * (sign === '-' ? -1 : 1)
  return utc - offset
}

const MASS_TO_KG: Record<string, number> = { kg: 1, lb: 0.45359237, g: 0.001, st: 6.35029318 }
const DIST_TO_KM: Record<string, number> = {
  km: 1,
  m: 0.001,
  mi: 1.609344,
  yd: 0.0009144,
  ft: 0.0003048,
  cm: 0.00001,
}
const ENERGY_TO_KCAL: Record<string, number> = { kcal: 1, Cal: 1, cal: 0.001, kJ: 0.239006 }
const DURATION_TO_MIN: Record<string, number> = { min: 1, s: 1 / 60, hr: 60, h: 60 }

const BODY_MASS = 'HKQuantityTypeIdentifierBodyMass'
const WORKOUT_PREFIX = 'HKWorkoutActivityType'
const DISTANCE_TYPES = new Set([
  'HKQuantityTypeIdentifierDistanceWalkingRunning',
  'HKQuantityTypeIdentifierDistanceCycling',
  'HKQuantityTypeIdentifierDistanceSwimming',
  'HKQuantityTypeIdentifierDistanceWheelchair',
  'HKQuantityTypeIdentifierDistanceDownhillSnowSports',
  'HKQuantityTypeIdentifierDistanceRowing',
  'HKQuantityTypeIdentifierDistanceCrossCountrySkiing',
  'HKQuantityTypeIdentifierDistancePaddleSports',
  'HKQuantityTypeIdentifierDistanceSkatingSports',
])
const ACTIVE_ENERGY = 'HKQuantityTypeIdentifierActiveEnergyBurned'

const num = (s: string | undefined) => {
  const n = Number(s)
  return s !== undefined && s !== '' && Number.isFinite(n) ? n : undefined
}

interface OpenWorkout {
  attrs: Record<string, string>
  distanceKm?: number
  deviceKcal?: number
  indoor?: boolean
}

export class AppleHealthScanner {
  private buf = ''
  private workout: OpenWorkout | null = null
  /** Depth inside <WorkoutActivity> (iOS 16+): its own statistics would double-count. */
  private activityDepth = 0

  constructor(private readonly on: ScanHandlers) {}

  push(chunk: string): void {
    this.buf += chunk
    this.drain()
  }

  end(): void {
    this.drain()
    if (this.workout) this.closeWorkout() // truncated file: keep what was read
    this.buf = ''
  }

  private drain(): void {
    const b = this.buf
    let i = 0
    for (;;) {
      const lt = b.indexOf('<', i)
      if (lt < 0) {
        i = b.length
        break
      }
      // Find the tag's closing '>' outside quoted attribute values.
      let gt = b.indexOf('>', lt)
      while (gt >= 0 && countQuotes(b, lt, gt) % 2 === 1) gt = b.indexOf('>', gt + 1)
      if (gt < 0) {
        i = lt // incomplete tag: wait for more text
        break
      }
      this.tag(b, lt + 1, gt)
      i = gt + 1
    }
    this.buf = i >= b.length ? '' : b.slice(i)
  }

  private tag(b: string, from: number, to: number): void {
    const c = b.charCodeAt(from)
    // Fast path: most tags are <Record type="HKQuantityTypeIdentifierHeartRate" .../> etc.
    if (c === 82 /* R */) {
      if (!b.startsWith('Record ', from)) return
      const ti = b.indexOf('type="', from)
      if (ti < 0 || ti > to || !b.startsWith(BODY_MASS + '"', ti + 6)) return
      const a = parseAttrs(b.slice(from, to))
      if (a.type !== BODY_MASS) return
      const value = num(a.value)
      const factor = MASS_TO_KG[a.unit ?? '']
      const t = parseHealthDate(a.startDate)
      if (value === undefined || factor === undefined || t === null) {
        this.on.unreadable?.('weighIn')
        return
      }
      this.on.weighIn({ timestamp: t, kg: value * factor, source: a.sourceName ?? 'Apple Health' })
      return
    }
    if (c === 87 /* W */) {
      if (b.startsWith('WorkoutActivity', from)) {
        if (b.charCodeAt(to - 1) !== 47 /* self-closing */) this.activityDepth++
        return
      }
      if (b.startsWith('WorkoutStatistics', from)) {
        if (!this.workout || this.activityDepth > 0) return
        const a = parseAttrs(b.slice(from, to))
        const sum = num(a.sum)
        if (sum === undefined) return
        if (a.type && DISTANCE_TYPES.has(a.type)) {
          const f = DIST_TO_KM[a.unit ?? '']
          // Multisport workouts can carry several distance types: add them up.
          if (f !== undefined) this.workout.distanceKm = (this.workout.distanceKm ?? 0) + sum * f
        } else if (a.type === ACTIVE_ENERGY) {
          const f = ENERGY_TO_KCAL[a.unit ?? '']
          if (f !== undefined) this.workout.deviceKcal = sum * f
        }
        return
      }
      if (b.startsWith('Workout ', from)) {
        if (this.workout) this.closeWorkout()
        this.workout = { attrs: parseAttrs(b.slice(from, to)) }
        this.activityDepth = 0
        if (b.charCodeAt(to - 1) === 47) this.closeWorkout()
      }
      return
    }
    if (c === 77 /* M */) {
      if (!this.workout || this.activityDepth > 0 || !b.startsWith('MetadataEntry', from)) return
      const a = parseAttrs(b.slice(from, to))
      if (a.key === 'HKIndoorWorkout') this.workout.indoor = a.value === '1' || a.value === 'true'
      return
    }
    if (c === 47 /* / */) {
      if (b.startsWith('/WorkoutActivity', from)) {
        this.activityDepth = Math.max(0, this.activityDepth - 1)
        return
      }
      if (b.startsWith('/Workout', from) && b.slice(from + 8, to).trim() === '') this.closeWorkout()
    }
  }

  private closeWorkout(): void {
    const w = this.workout
    this.workout = null
    this.activityDepth = 0
    if (!w) return
    const a = w.attrs
    const start = parseHealthDate(a.startDate)
    const end = parseHealthDate(a.endDate)
    if (start === null || end === null) {
      this.on.unreadable?.('workout')
      return
    }
    const dur = num(a.duration)
    const durFactor = DURATION_TO_MIN[a.durationUnit ?? 'min']
    const durationMin =
      dur !== undefined && durFactor !== undefined ? dur * durFactor : (end - start) / 60_000
    // Older exports carry totals as attributes; newer ones as WorkoutStatistics children.
    let distanceKm = w.distanceKm
    if (distanceKm === undefined) {
      const d = num(a.totalDistance)
      const f = DIST_TO_KM[a.totalDistanceUnit ?? '']
      if (d !== undefined && f !== undefined) distanceKm = d * f
    }
    let deviceKcal = w.deviceKcal
    if (deviceKcal === undefined) {
      const e = num(a.totalEnergyBurned)
      const f = ENERGY_TO_KCAL[a.totalEnergyBurnedUnit ?? '']
      if (e !== undefined && f !== undefined) deviceKcal = e * f
    }
    const type = (a.workoutActivityType ?? '').replace(WORKOUT_PREFIX, '') || 'Other'
    this.on.workout({
      type,
      start,
      end,
      durationMin,
      ...(distanceKm !== undefined && distanceKm > 0 ? { distanceKm } : {}),
      ...(deviceKcal !== undefined && deviceKcal > 0 ? { deviceKcal } : {}),
      ...(w.indoor !== undefined ? { indoor: w.indoor } : {}),
      source: a.sourceName ?? 'Apple Health',
    })
  }
}

function countQuotes(s: string, from: number, to: number): number {
  let n = 0
  for (let i = s.indexOf('"', from); i >= 0 && i < to; i = s.indexOf('"', i + 1)) n++
  return n
}
