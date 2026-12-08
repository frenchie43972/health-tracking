import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  AppleHealthScanner,
  parseHealthDate,
  type ParsedWeighIn,
  type ParsedWorkout,
} from './scanner'

const XML = readFileSync('tests/fixtures/apple-health-export.xml', 'utf8')

function scan(chunks: string[]) {
  const weighIns: ParsedWeighIn[] = []
  const workouts: ParsedWorkout[] = []
  const s = new AppleHealthScanner({
    weighIn: (w) => weighIns.push(w),
    workout: (w) => workouts.push(w),
  })
  for (const c of chunks) s.push(c)
  s.end()
  return { weighIns, workouts }
}

describe('parseHealthDate', () => {
  it('applies the UTC offset in the string', () => {
    expect(parseHealthDate('2026-11-02 07:12:00 -0500')).toBe(Date.UTC(2026, 10, 2, 12, 12, 0))
    expect(parseHealthDate('2026-11-02 07:12:00 +0530')).toBe(Date.UTC(2026, 10, 2, 1, 42, 0))
    expect(parseHealthDate('nope')).toBeNull()
    expect(parseHealthDate('2026-13-01 00:00:00 +0000')).toBeNull()
    expect(parseHealthDate('2026-02-31 00:00:00 +0000')).toBeNull()
    expect(parseHealthDate(undefined)).toBeNull()
  })
})

describe('AppleHealthScanner', () => {
  const whole = scan([XML])

  it('reads body-mass records only, converting units and entities', () => {
    expect(whole.weighIns).toHaveLength(3)
    expect(whole.weighIns[0]!.kg).toBeCloseTo(180.4 * 0.45359237, 6)
    expect(whole.weighIns[0]!.source).toBe('Demo Scale')
    expect(whole.weighIns[2]).toMatchObject({ kg: 81.5, source: "Demo & Co's Scale" })
    expect(whole.weighIns[2]!.timestamp).toBe(Date.UTC(2026, 10, 8, 12, 0, 0))
  })

  it('reads workouts in old (attribute) and new (statistics) formats', () => {
    expect(whole.workouts.map((w) => w.type)).toEqual([
      'Running',
      'Cycling',
      'TraditionalStrengthTraining',
      'Pickleball',
    ])
    const [run, ride, lift, pickle] = whole.workouts
    expect(run).toMatchObject({ durationMin: 30, deviceKcal: 350, indoor: false, source: 'Fitbit' })
    expect(run!.distanceKm).toBeCloseTo(3.1 * 1.609344, 6)
    expect(ride).toMatchObject({ durationMin: 45.5, distanceKm: 20, deviceKcal: 410, indoor: true })
    expect(ride!.end - ride!.start).toBe(45.5 * 60_000)
    // Seconds converted; the nested WorkoutActivity's statistics and metadata are not used.
    expect(lift).toMatchObject({ durationMin: 50, deviceKcal: 220 })
    expect(lift!.indoor).toBeUndefined()
    expect(pickle).toMatchObject({ durationMin: 60 })
    expect(pickle!.distanceKm).toBeUndefined()
  })

  it('gives the same result however the text is chunked', () => {
    for (const size of [1, 7, 64, 1000]) {
      const chunks: string[] = []
      for (let i = 0; i < XML.length; i += size) chunks.push(XML.slice(i, i + size))
      expect(scan(chunks)).toEqual(whole)
    }
  })

  it('keeps an open workout when the file is cut off', () => {
    const cut = XML.slice(0, XML.indexOf('<WorkoutRoute'))
    expect(scan([cut]).workouts).toHaveLength(1)
  })

  it('handles ">" inside attribute values', () => {
    const r = scan([
      '<HealthData><Record type="HKQuantityTypeIdentifierBodyMass" sourceName="a>b" unit="kg" startDate="2026-01-01 00:00:00 +0000" value="70"/></HealthData>',
    ])
    expect(r.weighIns[0]).toMatchObject({ kg: 70, source: 'a>b' })
  })

  it('converts stone, kJ, hours and yards, and counts unreadable records', () => {
    const unreadable: string[] = []
    const out: { weighIns: ParsedWeighIn[]; workouts: ParsedWorkout[] } = {
      weighIns: [],
      workouts: [],
    }
    const s = new AppleHealthScanner({
      weighIn: (w) => out.weighIns.push(w),
      workout: (w) => out.workouts.push(w),
      unreadable: (what) => unreadable.push(what),
    })
    const d = 'startDate="2026-01-01 08:00:00 +0000" endDate="2026-01-01 09:00:00 +0000"'
    s.push(
      `<HealthData><Record type="HKQuantityTypeIdentifierBodyMass" unit="st" ${d} value="12"/>` +
        `<Record type="HKQuantityTypeIdentifierBodyMass" unit="oz" ${d} value="2800"/>` +
        `<Workout workoutActivityType="HKWorkoutActivityTypeWalking" duration="1" durationUnit="hr" totalDistance="5280" totalDistanceUnit="yd" totalEnergyBurned="1000" totalEnergyBurnedUnit="kJ" ${d}/>` +
        `<Workout workoutActivityType="HKWorkoutActivityTypeWalking" startDate="bad" endDate="bad"/></HealthData>`,
    )
    s.end()
    expect(out.weighIns[0]!.kg).toBeCloseTo(76.2035, 3) // 12 st = 168 lb
    expect(out.workouts[0]!.durationMin).toBe(60)
    expect(out.workouts[0]!.distanceKm).toBeCloseTo(4.828, 3) // 5280 yd = 3 mi
    expect(out.workouts[0]!.deviceKcal).toBeCloseTo(239.006, 3)
    expect(unreadable).toEqual(['weighIn', 'workout'])
  })
})
