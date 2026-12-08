/**
 * Calories burned from MET values.
 *
 * Source: Ainsworth BE et al. "2011 Compendium of Physical Activities: a second update of codes
 * and MET values." Med Sci Sports Exerc 2011;43(8):1575–1581. Codes in comments are Compendium
 * activity codes. (The 2024 Adult Compendium revises some values; update entry by entry with a
 * citation when switching.)
 *
 * Energy: 1 MET ≈ 1 kcal/kg/h (Compendium convention). We report ACTIVE calories, i.e. net of
 * resting energy: (MET − 1) × kg × h. Gross MET calories would double-count the resting energy
 * already in BMR/TDEE (and match what fitness trackers call "active energy").
 */

export const ACTIVITIES = [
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
export type Activity = (typeof ACTIVITIES)[number]
export type Intensity = 'light' | 'moderate' | 'vigorous'
export type WorkoutKind = 'resistance' | 'cardio' | 'other'

interface MetRef {
  met: number
  ref: string
}

const LEVELS = (light: MetRef, moderate: MetRef, vigorous: MetRef) => ({
  light,
  moderate,
  vigorous,
})

/** MET by activity and intensity. Where the Compendium has no entry for a level, the nearest
 * entry is reused and the range is widened via `extraUncertainty`. */
const TABLE: Record<
  Activity,
  { label: string; kind: WorkoutKind; extraUncertainty?: number; levels: Record<Intensity, MetRef> }
> = {
  resistance: {
    label: 'Resistance training',
    kind: 'resistance',
    levels: LEVELS(
      {
        met: 3.5,
        ref: '02054 resistance training, multiple exercises, 8–15 reps at varied resistance',
      },
      {
        met: 5.0,
        ref: '02052 resistance training, squats, slow or explosive effort (used for general hard lifting)',
      },
      { met: 6.0, ref: '02050 weight lifting, power lifting or body building, vigorous effort' },
    ),
  },
  circuit: {
    label: 'Circuit / HIIT',
    kind: 'cardio',
    extraUncertainty: 0.1,
    levels: LEVELS(
      { met: 4.3, ref: '02035 circuit training, moderate effort' },
      { met: 4.3, ref: '02035 circuit training, moderate effort' },
      { met: 8.0, ref: '02040 circuit training incl. kettlebells, minimal rest, vigorous' },
    ),
  },
  calisthenics: {
    label: 'Calisthenics',
    kind: 'resistance',
    levels: LEVELS(
      { met: 2.8, ref: '02024 calisthenics, light effort' },
      { met: 3.8, ref: '02022 calisthenics, moderate effort' },
      { met: 8.0, ref: '02020 calisthenics (push-ups, pull-ups, jumping jacks), vigorous effort' },
    ),
  },
  running: {
    label: 'Running',
    kind: 'cardio',
    levels: LEVELS(
      { met: 7.0, ref: '12020 jogging, general' },
      { met: 9.8, ref: '12050 running, 6 mph (10 min/mile)' },
      { met: 11.8, ref: '12090 running, 8 mph (7.5 min/mile)' },
    ),
  },
  walking: {
    label: 'Walking',
    kind: 'cardio',
    levels: LEVELS(
      { met: 3.0, ref: '17170 walking, 2.5 mph, level, firm surface' },
      { met: 4.3, ref: '17200 walking, 3.5 mph, level, brisk' },
      { met: 5.0, ref: '17220 walking, 4.0 mph, level, very brisk' },
    ),
  },
  hiking: {
    label: 'Hiking',
    kind: 'cardio',
    levels: LEVELS(
      { met: 5.3, ref: '17082 hiking or walking at a normal pace through fields and hillsides' },
      { met: 6.0, ref: '17080 hiking, cross country' },
      { met: 6.5, ref: '17035 climbing hills with 0–9 lb load' },
    ),
  },
  cycling: {
    label: 'Cycling (outdoor)',
    kind: 'cardio',
    levels: LEVELS(
      { met: 5.8, ref: '01019 bicycling, leisure, 9.4 mph' },
      { met: 7.5, ref: '01015 bicycling, general' },
      { met: 10.0, ref: '01040 bicycling, 14–15.9 mph, vigorous effort' },
    ),
  },
  cycling_stationary: {
    label: 'Stationary bike',
    kind: 'cardio',
    levels: LEVELS(
      { met: 4.8, ref: '02014 bicycling, stationary, 51–89 W, light to moderate effort' },
      { met: 6.8, ref: '02010 bicycling, stationary, 90–100 W, moderate to vigorous effort' },
      { met: 8.8, ref: '02011 bicycling, stationary, 101–160 W, vigorous effort' },
    ),
  },
  rowing: {
    label: 'Rowing machine',
    kind: 'cardio',
    levels: LEVELS(
      { met: 4.8, ref: '02071 rowing, stationary, general, moderate effort' },
      { met: 7.0, ref: '02072 rowing, stationary, 100 W, moderate effort' },
      { met: 8.5, ref: '02073 rowing, stationary, 150 W, vigorous effort' },
    ),
  },
  elliptical: {
    label: 'Elliptical',
    kind: 'cardio',
    extraUncertainty: 0.1,
    levels: LEVELS(
      { met: 5.0, ref: '02048 elliptical trainer, moderate effort' },
      { met: 5.0, ref: '02048 elliptical trainer, moderate effort' },
      { met: 5.0, ref: '02048 elliptical trainer, moderate effort' },
    ),
  },
  stair_climber: {
    label: 'Stair climber',
    kind: 'cardio',
    extraUncertainty: 0.1,
    levels: LEVELS(
      { met: 9.0, ref: '02065 stair-treadmill ergometer, general' },
      { met: 9.0, ref: '02065 stair-treadmill ergometer, general' },
      { met: 9.0, ref: '02065 stair-treadmill ergometer, general' },
    ),
  },
  swimming: {
    label: 'Swimming',
    kind: 'cardio',
    levels: LEVELS(
      { met: 5.8, ref: '18240 swimming laps, freestyle, slow, light or moderate effort' },
      { met: 8.3, ref: '18290 swimming, crawl, medium speed (~50 yd/min), vigorous effort' },
      { met: 9.8, ref: '18230 swimming laps, freestyle, fast, vigorous effort' },
    ),
  },
  yoga: {
    label: 'Yoga',
    kind: 'other',
    levels: LEVELS(
      { met: 2.5, ref: '02150 yoga, Hatha' },
      { met: 2.5, ref: '02150 yoga, Hatha' },
      { met: 4.0, ref: '02160 yoga, Power' },
    ),
  },
  other: {
    label: 'Other activity',
    kind: 'other',
    extraUncertainty: 0.15,
    levels: LEVELS(
      { met: 3.0, ref: 'generic light activity (not a specific Compendium entry)' },
      { met: 4.5, ref: 'generic moderate activity (not a specific Compendium entry)' },
      { met: 7.0, ref: 'generic vigorous activity (not a specific Compendium entry)' },
    ),
  },
}

/** Running, by speed (mph → MET), Compendium codes 12029–12135. Interpolated between rows. */
const RUNNING_MPH: [number, number][] = [
  [4.0, 6.0], // 12029
  [5.0, 8.3], // 12030
  [5.2, 9.0], // 12040
  [6.0, 9.8], // 12050
  [6.7, 10.5], // 12060
  [7.0, 11.0], // 12070
  [7.5, 11.5], // 12080
  [8.0, 11.8], // 12090
  [8.6, 12.3], // 12100
  [9.0, 12.8], // 12110
  [10.0, 14.5], // 12120
  [11.0, 16.0], // 12130
  [12.0, 19.0], // 12132
  [13.0, 19.8], // 12134
  [14.0, 23.0], // 12135
]

/** Walking, level firm surface, by speed (mph → MET), Compendium 17151–17231. */
const WALKING_MPH: [number, number][] = [
  [1.5, 2.0], // 17151 <2.0 mph, strolling (placed at 1.5 mph)
  [2.0, 2.8], // 17152
  [2.5, 3.0], // 17170
  [3.0, 3.5], // 17190
  [3.5, 4.3], // 17200
  [4.0, 5.0], // 17220
  [4.5, 7.0], // 17230
  [5.0, 8.3], // 17231
]

/**
 * Outdoor cycling, mph → MET. The Compendium gives speed bands (01010–01060) plus two point
 * entries (01018, 01019). Stepping between bands jumps up to 70% at a boundary, so we place each
 * band's MET at the band's midpoint and interpolate (a modelling choice; ranges stay ±20%).
 */
const CYCLING_MPH: [number, number][] = [
  [5.5, 3.5], // 01018 leisure, 5.5 mph
  [9.4, 5.8], // 01019 leisure, 9.4 mph
  [10.95, 6.8], // 01020 10–11.9 mph, light
  [12.95, 8.0], // 01030 12–13.9 mph, moderate
  [14.95, 10.0], // 01040 14–15.9 mph, vigorous
  [17.5, 12.0], // 01050 16–19 mph, racing
  [21.0, 15.8], // 01060 >20 mph, racing (placed at 21 mph)
]

export const KMH_PER_MPH = 1.609344

function interpolate(table: [number, number][], x: number): number {
  if (x <= table[0]![0]) return table[0]![1]
  for (let i = 1; i < table.length; i++) {
    const [x1, y1] = table[i]!
    if (x <= x1) {
      const [x0, y0] = table[i - 1]!
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
    }
  }
  return table[table.length - 1]![1]
}

export const activityLabel = (a: Activity) => TABLE[a].label
export const activityKind = (a: Activity): WorkoutKind => TABLE[a].kind

export interface MetChoice {
  met: number
  ref: string
  /** True when the MET came from measured pace rather than an intensity label. */
  fromPace: boolean
  /** Set when distance/duration gave a speed too implausible to use (likely a typo). */
  paceIgnored?: string
}

/**
 * Speeds we accept as real for each activity (mph). Inside these, pace beats the intensity label;
 * beyond the Compendium's tabulated speeds the table's end value is used (clamped). Outside them
 * the numbers are probably a typo, so we fall back to intensity and say so.
 */
const PLAUSIBLE_MPH: Partial<Record<Activity, [number, number, [number, number][], string]>> = {
  running: [3, 15, RUNNING_MPH, '12029–12135'],
  walking: [1, 5.5, WALKING_MPH, '17151–17231'],
  cycling: [3, 35, CYCLING_MPH, '01018–01060'],
}

/** Pick a MET: from pace when distance and duration are both known (run/walk/cycle), else intensity. */
export function chooseMet(
  activity: Activity,
  intensity: Intensity,
  pace?: { distanceKm: number; durationMin: number },
): MetChoice {
  const byLabel = TABLE[activity].levels[intensity]
  const plausible = PLAUSIBLE_MPH[activity]
  if (plausible && pace && pace.distanceKm > 0 && pace.durationMin > 0) {
    const [lo, hi, table, codes] = plausible
    const mph = pace.distanceKm / KMH_PER_MPH / (pace.durationMin / 60)
    const speed = `${Math.round(mph * 10) / 10} mph`
    if (mph >= lo && mph <= hi)
      return {
        met: round1(interpolate(table, mph)),
        ref: `${activity} at ${speed} (${codes})`,
        fromPace: true,
      }
    return {
      ...byLabel,
      fromPace: false,
      paceIgnored: `Distance and time give ${speed}, which looks off for ${activity}; used the intensity instead`,
    }
  }
  return { ...byLabel, fromPace: false }
}

/**
 * Relative uncertainty of the burn estimate (± fraction). These are our modelling choices, not
 * Compendium values: MET values are population averages (individual running economy and resting
 * rate vary ~10–15%), lifting MET depends heavily on rest periods, outdoor cycling speed depends
 * on wind, grade and drafting, and estimated durations add error.
 */
export function burnUncertainty(activity: Activity, fromPace: boolean, durationStated: boolean) {
  const kind = TABLE[activity].kind
  const base = kind === 'resistance' ? 0.25 : fromPace ? (activity === 'cycling' ? 0.2 : 0.15) : 0.2
  return base + (TABLE[activity].extraUncertainty ?? 0) + (durationStated ? 0 : 0.15)
}

export interface BurnEstimate {
  met: number
  metRef: string
  paceIgnored?: string
  /** Active kcal (net of resting), rounded to 5. */
  kcalLow: number
  kcalHigh: number
  kcalMid: number
}

/** Active calories burned, as a range. */
export function estimateBurn(input: {
  activity: Activity
  intensity: Intensity
  durationMin: number
  durationStated: boolean
  weightKg: number
  distanceKm?: number
}): BurnEstimate {
  const { activity, intensity, durationMin, weightKg } = input
  // A missing weight must not look like a real 0 kcal burn; callers require a weigh-in first.
  if (!(weightKg > 0)) throw new RangeError('Body weight is required to estimate calories burned')
  const choice = chooseMet(
    activity,
    intensity,
    input.distanceKm && input.durationStated
      ? { distanceKm: input.distanceKm, durationMin }
      : undefined,
  )
  const hours = Math.max(0, durationMin) / 60
  const mid = Math.max(0, choice.met - 1) * Math.max(0, weightKg) * hours
  const u = burnUncertainty(activity, choice.fromPace, input.durationStated)
  return {
    met: choice.met,
    metRef: choice.ref,
    ...(choice.paceIgnored ? { paceIgnored: choice.paceIgnored } : {}),
    kcalLow: round5(mid * (1 - u)),
    kcalHigh: round5(mid * (1 + u)),
    kcalMid: round5(mid),
  }
}

/** Duration for a lifting session given only sets: ~3 min per working set incl. rest, plus a
 * 5-minute warm-up. A stated assumption (shown to the user), not a published formula. */
export function estimateLiftingMinutes(totalSets: number): number {
  return totalSets > 0 ? Math.round(totalSets * 3 + 5) : 0
}

const round1 = (x: number) => Math.round(x * 10) / 10
const round5 = (x: number) => Math.max(0, Math.round(x / 5) * 5)
