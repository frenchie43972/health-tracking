import { kgToLb } from '../calc/units'
import type { UnitSystem, Workout } from '../schemas/records'

type Exercise = Workout['exercises'][number]
type WorkoutSet = Exercise['sets'][number]

const sameSet = (a: WorkoutSet, b: WorkoutSet) =>
  a.reps === b.reps && a.loadKg === b.loadKg && a.durationSec === b.durationSec

function describeSet(s: WorkoutSet, units: UnitSystem): string {
  const work =
    s.durationSec !== undefined ? `${s.durationSec}s` : s.reps !== undefined ? `${s.reps}` : '?'
  if (s.loadKg === undefined) return work
  const load = units === 'metric' ? Math.round(s.loadKg * 2) / 2 : Math.round(kgToLb(s.loadKg))
  return `${work} @ ${load} ${units === 'metric' ? 'kg' : 'lb'}`
}

/** "4×8 @ 185 lb, 2×6 @ 205 lb" — consecutive identical sets grouped, loads in the user's units. */
export function formatSets(sets: WorkoutSet[], units: UnitSystem): string {
  const groups: { set: WorkoutSet; n: number }[] = []
  for (const s of sets) {
    const last = groups[groups.length - 1]
    if (last && sameSet(last.set, s)) last.n++
    else groups.push({ set: s, n: 1 })
  }
  return groups.map((g) => `${g.n}×${describeSet(g.set, units)}`).join(', ')
}
