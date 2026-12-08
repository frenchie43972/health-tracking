import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HealthDB } from './db'
import { addWeighIn, getProfile, latestWeightKg, saveProfile, weightAt } from './profile'

let db: HealthDB
let n = 0
beforeEach(() => {
  db = new HealthDB(`profile-${n++}`)
})
afterEach(async () => {
  await db.delete()
})

describe('profile', () => {
  it('returns defaults when nothing is saved', async () => {
    const p = await getProfile(db)
    expect(p).toMatchObject({
      id: 'me',
      activityLevel: 'moderate',
      unitSystem: 'imperial',
      goals: {},
    })
  })

  it('merges partial updates and validates', async () => {
    await saveProfile({ heightCm: 178, sex: 'male' }, db)
    const p = await saveProfile({ goals: { dailyProteinG: 180 } }, db)
    expect(p).toMatchObject({ heightCm: 178, sex: 'male', goals: { dailyProteinG: 180 } })
    await expect(saveProfile({ heightCm: 5 }, db)).rejects.toThrow()
  })

  it('tracks the latest weigh-in by timestamp, not insertion order', async () => {
    expect(await latestWeightKg(db)).toBeUndefined()
    await addWeighIn(84, 2000, db)
    await addWeighIn(85, 1000, db)
    expect(await latestWeightKg(db)).toBe(84)
  })

  it('finds the weight at a moment: latest before it, else earliest after', async () => {
    await addWeighIn(82, 1000, db)
    await addWeighIn(80, 3000, db)
    expect(await weightAt(2000, db)).toBe(82)
    expect(await weightAt(3000, db)).toBe(80)
    expect(await weightAt(500, db)).toBe(82)
    expect(await weightAt(500, new HealthDB('profile-empty'))).toBeUndefined()
  })
})
