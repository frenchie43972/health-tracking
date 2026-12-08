import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HealthDB } from './db'
import { BackupFormatError, exportBackup, importBackup, parseBackup } from './backup'
import type { FoodEntry, Workout } from '../schemas/records'
import { updateSettings } from '../settings/store'

// Synthetic data only — never put real personal data in fixtures.
const food: FoodEntry = {
  id: 'f1',
  timestamp: 1_700_000_000_000,
  meal: 'lunch',
  rawText: '6 oz grilled chicken breast',
  items: [
    {
      name: 'chicken breast, skinless, grilled',
      quantity: 6,
      unit: 'oz',
      grams: 170,
      kcal: 280,
      proteinG: 52,
      carbsG: 0,
      fatG: 6,
      fiberG: 0,
      sodiumMg: 125,
      source: 'usda',
      fdcId: 171477,
      confidence: 'high',
      assumptions: [],
    },
  ],
}

const workout: Workout = {
  id: 'w1',
  timestamp: 1_700_000_100_000,
  rawText: 'bench 3x8',
  kind: 'resistance',
  durationMin: 45,
  exercises: [{ name: 'bench press', muscleGroups: ['chest'], sets: [{ reps: 8, loadKg: 80 }] }],
  intensity: 'moderate',
  met: 5,
  kcalLow: 250,
  kcalHigh: 330,
  assumptions: [],
}

let db: HealthDB
let n = 0
beforeEach(() => {
  db = new HealthDB(`test-${n++}`)
})
afterEach(async () => {
  await db.delete()
})

describe('backup', () => {
  it('round-trips data through export → JSON → parse → import', async () => {
    await db.foodEntries.add(food)
    await db.workouts.add(workout)
    await db.weighIns.add({ id: 'wi1', timestamp: 1, kg: 82.5, source: 'manual' })

    const backup = await exportBackup(db, new Date('2026-12-08T00:00:00Z'))
    const text = JSON.stringify(backup)

    const target = new HealthDB(`test-${n++}`)
    const counts = await importBackup(target, parseBackup(text), 'replace')
    expect(counts).toMatchObject({ foodEntries: 1, workouts: 1, weighIns: 1 })
    expect(await target.foodEntries.get('f1')).toEqual(food)
    expect(await target.workouts.get('w1')).toEqual(workout)
    await target.delete()
  })

  it('does not include the FDC cache', async () => {
    await db.fdcCache.add({ key: 'search:egg', data: {}, fetchedAt: 1 })
    const backup = await exportBackup(db)
    expect(Object.keys(backup.tables)).not.toContain('fdcCache')
  })

  it('never includes API keys (they live in localStorage, not IndexedDB)', async () => {
    updateSettings({ anthropicApiKey: 'sk-ant-test-not-real', fdcApiKey: 'fdc-test-not-real' })
    await db.foodEntries.add(food)
    const text = JSON.stringify(await exportBackup(db))
    expect(text).not.toContain('sk-ant-')
    expect(text).not.toContain('fdc-test-not-real')
    expect(text).not.toMatch(/apiKey/i)
    updateSettings({ anthropicApiKey: undefined, fdcApiKey: undefined })
  })

  it('merge keeps existing records; replace removes them', async () => {
    await db.workouts.add({ ...workout, id: 'existing' })
    const backup = await exportBackup(new HealthDB(`empty-${n++}`))
    backup.tables.foodEntries = [food]

    await importBackup(db, backup, 'merge')
    expect(await db.workouts.count()).toBe(1)
    expect(await db.foodEntries.count()).toBe(1)

    await importBackup(db, backup, 'replace')
    expect(await db.workouts.count()).toBe(0)
    expect(await db.foodEntries.count()).toBe(1)
  })

  it('rejects malformed files with a readable error', () => {
    expect(() => parseBackup('not json')).toThrow(BackupFormatError)
    expect(() => parseBackup('{"app":"other"}')).toThrow(/Not a valid backup/)
    const bad = {
      app: 'health-tracking',
      schemaVersion: 1,
      exportedAt: 'x',
      tables: {
        profile: [],
        weighIns: [{ id: 'a', timestamp: 1, kg: -5, source: 'manual' }],
        foodEntries: [],
        workouts: [],
        savedFoods: [],
        imports: [],
      },
    }
    expect(() => parseBackup(JSON.stringify(bad))).toThrow(/weighIns\.0\.kg/)
  })

  it('still imports pre-M3 backups that have no weeklySummaries table', () => {
    const old = {
      app: 'health-tracking',
      schemaVersion: 1,
      exportedAt: 'x',
      tables: {
        profile: [],
        weighIns: [],
        foodEntries: [],
        workouts: [],
        savedFoods: [],
        imports: [],
      },
    }
    expect(parseBackup(JSON.stringify(old)).tables.weeklySummaries).toEqual([])
  })
})
