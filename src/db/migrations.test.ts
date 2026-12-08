import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import { HealthDB } from './db'

describe('Dexie migrations', () => {
  it('upgrades a v1 database to v2 without touching existing data', async () => {
    const name = 'migrate-v1'
    // The released v1 schema, exactly as shipped.
    const v1 = new Dexie(name)
    v1.version(1).stores({
      profile: 'id',
      weighIns: 'id, timestamp',
      foodEntries: 'id, timestamp, meal',
      workouts: 'id, timestamp, kind',
      savedFoods: 'id, name',
      imports: 'id, importedAt',
      fdcCache: 'key, fetchedAt',
    })
    await v1.table('weighIns').add({ id: 'w', timestamp: 1, kg: 80, source: 'manual' })
    v1.close()

    const db = new HealthDB(name)
    await db.open()
    expect(db.verno).toBe(2)
    expect(await db.weighIns.get('w')).toMatchObject({ kg: 80 })
    expect(await db.weeklySummaries.count()).toBe(0)
    await db.delete()
  })
})
