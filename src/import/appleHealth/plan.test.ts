import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { exportBackup, importBackup, parseBackup } from '../../db/backup'
import { HealthDB } from '../../db/db'
import { applyImport, loadExisting, undoImport } from './apply'
import { humanizeType, mapActivity, planAppleHealthImport, type Existing } from './plan'
import type { ScanResult } from './read'
import { AppleHealthScanner } from './scanner'

function fixture(): ScanResult {
  const r: ScanResult = { weighIns: [], workouts: [] }
  const s = new AppleHealthScanner({
    weighIn: (w) => r.weighIns.push(w),
    workout: (w) => r.workouts.push(w),
  })
  s.push(readFileSync('tests/fixtures/apple-health-export.xml', 'utf8'))
  s.end()
  return r
}
const none: Existing = { weighIns: [], workouts: [] }
const T = (iso: string) => Date.parse(iso)

describe('mapActivity / humanizeType', () => {
  it('maps HealthKit types, with indoor cycling as stationary', () => {
    expect(mapActivity('Running')).toBe('running')
    expect(mapActivity('Cycling', true)).toBe('cycling_stationary')
    expect(mapActivity('Cycling', false)).toBe('cycling')
    expect(mapActivity('FunctionalStrengthTraining')).toBe('resistance')
    expect(mapActivity('HighIntensityIntervalTraining')).toBe('circuit')
    expect(mapActivity('Pickleball')).toBe('other')
    expect(mapActivity('Flexibility')).toBe('yoga')
    expect(mapActivity('CoreTraining')).toBe('calisthenics')
    expect(humanizeType('TraditionalStrengthTraining')).toBe('Traditional strength training')
  })
})

describe('planAppleHealthImport', () => {
  it('collapses the same weigh-in from two apps and estimates burn in code', () => {
    const plan = planAppleHealthImport(fixture(), none)
    expect(plan.weighIns.map((w) => w.kg)).toEqual([81.83, 81.5])
    expect(plan.weighIns.every((w) => w.source === 'import')).toBe(true)
    expect(plan.stats.weighIns).toEqual({ found: 3, duplicate: 1, invalid: 0 })

    expect(plan.workouts.map((w) => w.activity)).toEqual([
      'running',
      'cycling_stationary',
      'resistance',
      'other',
    ])
    const [run, ride, lift, pickle] = plan.workouts
    // Run: 3.1 mi in 30 min → MET from pace (6.2 mph), weight from the 1 Nov weigh-in.
    // 6.2 mph interpolates to 10.0 MET: (10 − 1) × 81.83 × 0.5 h = 368 kcal, ±15% → 315–425.
    expect(run).toMatchObject({
      kind: 'cardio',
      durationMin: 30,
      met: 10,
      kcalLow: 315,
      kcalHigh: 425,
      distanceM: 4989,
      weightKg: 81.83,
      promptVersion: 'import:apple-health-v1',
      rawText: 'Apple Health: Running',
    })
    expect(run!.metRef).toMatch(/6\.2 mph/)
    expect(run!.assumptions).toContain('The device reported 350 kcal of active energy.')
    expect(ride).toMatchObject({ durationMin: 45.5, label: 'Stationary bike' })
    expect(ride!.distanceM).toBeUndefined() // a bike's virtual distance isn't stored
    // Resistance, moderate = 5.0 MET: (5 − 1) × 81.83 kg × 50/60 h = 272.8 kcal, ±25%.
    expect(lift).toMatchObject({ kind: 'resistance', met: 5, kcalLow: 205, kcalHigh: 340 })
    expect(pickle).toMatchObject({ kind: 'other', label: 'Pickleball' })
    expect(plan.stats.byActivity).toMatchObject({ Running: 1, Pickleball: 1 })
    expect(plan.stats.range).toEqual({
      from: T('2026-11-01T12:05:00Z'),
      to: T('2026-11-08T12:00:00Z'),
    })
  })

  it('skips records already in the app and workouts before any weight', () => {
    const scan = fixture()
    const existing: Existing = {
      // a manual weigh-in 30 min after the scale's
      weighIns: [{ id: 'm', timestamp: T('2026-11-01T12:35:00Z'), kg: 82 }],
      // the same run logged by hand, starting 5 minutes later
      workouts: [
        { id: 'w', timestamp: T('2026-11-02T11:35:00Z'), durationMin: 25, kind: 'cardio' },
      ],
    }
    const plan = planAppleHealthImport(scan, existing)
    expect(plan.weighIns.map((w) => w.kg)).toEqual([81.5])
    expect(plan.stats.weighIns.duplicate).toBe(2)
    expect(plan.workouts.map((w) => w.activity)).not.toContain('running')
    expect(plan.stats.workouts.duplicate).toBe(1)

    const noWeights = planAppleHealthImport({ weighIns: [], workouts: scan.workouts }, none)
    expect(noWeights.workouts).toHaveLength(0)
    expect(noWeights.stats.workouts.noWeight).toBe(4)
  })

  it('treats overlapping same-kind workouts from two devices as one', () => {
    const scan = fixture()
    const run = scan.workouts[0]!
    scan.workouts.push({
      ...run,
      start: run.start + 12 * 60_000,
      source: 'Demo Watch',
      durationMin: 25,
    })
    const plan = planAppleHealthImport(scan, none)
    expect(plan.workouts.filter((w) => w.activity === 'running')).toHaveLength(1)
  })

  it('keeps back-to-back sessions of different activities', () => {
    const base = { durationMin: 10, source: 'x' }
    const t0 = T('2026-11-02T15:00:00Z')
    const scan: ScanResult = {
      weighIns: [{ timestamp: t0 - 86400e3, kg: 80, source: 'x' }],
      workouts: [
        { ...base, type: 'HighIntensityIntervalTraining', start: t0, end: t0 + 600e3 },
        { ...base, type: 'Cycling', start: t0 + 600e3, end: t0 + 1200e3, durationMin: 20 },
        { ...base, type: 'Walking', start: t0 + 1200e3, end: t0 + 1500e3, durationMin: 5 },
      ],
    }
    const plan = planAppleHealthImport(scan, none)
    expect(plan.workouts.map((w) => w.activity)).toEqual(['circuit', 'cycling', 'walking'])
    // HIIT is assumed vigorous: 02040, 8.0 MET.
    expect(plan.workouts[0]).toMatchObject({ intensity: 'vigorous', met: 8, label: 'HIIT' })
  })

  it('matches a hand-logged workout stamped at its end', () => {
    const scan = fixture()
    const lift = scan.workouts.find((w) => w.type === 'TraditionalStrengthTraining')!
    const existing: Existing = {
      weighIns: [],
      workouts: [
        {
          id: 'm',
          timestamp: lift.end + 2 * 60_000, // logged 2 minutes after finishing
          durationMin: 45,
          kind: 'resistance',
          activity: 'resistance',
        },
      ],
    }
    const plan = planAppleHealthImport(scan, existing)
    expect(plan.workouts.map((w) => w.activity)).not.toContain('resistance')
    expect(plan.stats.workouts.duplicate).toBe(1)
  })

  it('counts records the scanner could not read', () => {
    const plan = planAppleHealthImport(
      { weighIns: [], workouts: [], unreadable: { weighIns: 2, workouts: 1 } },
      none,
    )
    expect(plan.stats.weighIns).toMatchObject({ found: 2, invalid: 2 })
    expect(plan.stats.workouts).toMatchObject({ found: 1, invalid: 1 })
  })

  it('drops implausible records instead of failing the import', () => {
    const plan = planAppleHealthImport(
      {
        weighIns: [{ timestamp: 1, kg: 5, source: 'x' }],
        workouts: [{ type: 'Running', start: 2, end: 3, durationMin: 0.2, source: 'x' }],
      },
      none,
    )
    expect(plan.stats.weighIns.invalid).toBe(1)
    expect(plan.stats.workouts.invalid).toBe(1)
  })
})

describe('applyImport / undoImport', () => {
  let db: HealthDB
  afterEach(async () => {
    await db.delete()
  })

  it('writes the plan, makes re-imports a no-op, and undoes cleanly', async () => {
    db = new HealthDB('test-apple-import')
    await db.weighIns.add({
      id: 'mine',
      timestamp: T('2026-10-01T12:00:00Z'),
      kg: 83,
      source: 'manual',
    })
    const plan = planAppleHealthImport(fixture(), await loadExisting(db))
    const rec = await applyImport(db, plan, 'export.zip', 1000)
    expect(rec.counts).toEqual({ weighIns: 2, workouts: 4 })
    expect(await db.weighIns.count()).toBe(3)
    expect(await db.workouts.count()).toBe(4)

    const again = planAppleHealthImport(fixture(), await loadExisting(db))
    expect(again.weighIns.length + again.workouts.length).toBe(0)

    await undoImport(db, rec.id)
    expect((await db.weighIns.toArray()).map((w) => w.id)).toEqual(['mine'])
    expect(await db.workouts.count()).toBe(0)
    expect(await db.imports.count()).toBe(0)
  })

  it('keeps undo working after a JSON backup round-trip', async () => {
    db = new HealthDB('test-apple-import-backup')
    const rec = await applyImport(db, planAppleHealthImport(fixture(), none), 'export.zip', 1000)
    const text = JSON.stringify(await exportBackup(db))
    const restored = new HealthDB('test-apple-import-restored')
    try {
      await importBackup(restored, parseBackup(text), 'replace')
      expect((await restored.imports.get(rec.id))?.ids).toEqual(rec.ids)
      await undoImport(restored, rec.id)
      expect(await restored.workouts.count()).toBe(0)
      expect(await restored.weighIns.count()).toBe(0)
    } finally {
      await restored.delete()
    }
  })
})
