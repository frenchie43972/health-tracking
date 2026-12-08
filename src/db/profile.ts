import { ProfileSchema, type Profile } from '../schemas/records'
import { db, newId, type HealthDB } from './db'

/** updatedAt 0 = "never saved" (stable, so UI keyed on it doesn't remount on every re-query). */
export function defaultProfile(): Profile {
  return ProfileSchema.parse({ id: 'me', updatedAt: 0 })
}

export async function getProfile(database: HealthDB = db): Promise<Profile> {
  return (await database.profile.get('me')) ?? defaultProfile()
}

export async function saveProfile(
  changes: Partial<Omit<Profile, 'id'>>,
  database: HealthDB = db,
): Promise<Profile> {
  const current = await getProfile(database)
  const next = ProfileSchema.parse({ ...current, ...changes, id: 'me', updatedAt: Date.now() })
  await database.profile.put(next)
  return next
}

/** Most recent weigh-in in kg, or undefined if none logged. */
export async function latestWeightKg(database: HealthDB = db): Promise<number | undefined> {
  const last = await database.weighIns.orderBy('timestamp').last()
  return last?.kg
}

/** Weight at a moment: the latest weigh-in at or before it, else the earliest one after it. */
export async function weightAt(
  timestamp: number,
  database: HealthDB = db,
): Promise<number | undefined> {
  const before = await database.weighIns.where('timestamp').belowOrEqual(timestamp).last()
  if (before) return before.kg
  return (await database.weighIns.orderBy('timestamp').first())?.kg
}

export async function addWeighIn(
  kg: number,
  timestamp = Date.now(),
  database: HealthDB = db,
): Promise<void> {
  await database.weighIns.add({ id: newId(), timestamp, kg, source: 'manual' })
}
