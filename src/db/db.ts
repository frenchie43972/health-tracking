import Dexie, { type EntityTable } from 'dexie'
import type {
  FdcCache,
  FoodEntry,
  ImportRecord,
  Profile,
  SavedFood,
  WeighIn,
  WeeklySummaryRecord,
  Workout,
} from '../schemas/records'

/**
 * IndexedDB database. This is the only copy of the user's data — keep JSON export working.
 *
 * Schema rules: never edit a released version in place. Add `this.version(N + 1).stores(...)`
 * (with an `.upgrade()` if data needs transforming) and bump EXPORT_SCHEMA_VERSION if the
 * export shape changes.
 */
export class HealthDB extends Dexie {
  profile!: EntityTable<Profile, 'id'>
  weighIns!: EntityTable<WeighIn, 'id'>
  foodEntries!: EntityTable<FoodEntry, 'id'>
  workouts!: EntityTable<Workout, 'id'>
  savedFoods!: EntityTable<SavedFood, 'id'>
  imports!: EntityTable<ImportRecord, 'id'>
  fdcCache!: EntityTable<FdcCache, 'key'>
  weeklySummaries!: EntityTable<WeeklySummaryRecord, 'id'>

  constructor(name = 'health-tracker') {
    super(name)
    this.version(1).stores({
      profile: 'id',
      weighIns: 'id, timestamp',
      foodEntries: 'id, timestamp, meal',
      workouts: 'id, timestamp, kind',
      savedFoods: 'id, name',
      imports: 'id, importedAt',
      fdcCache: 'key, fetchedAt',
    })
    // v2 (M3): AI weekly summaries. Additive; existing tables unchanged.
    this.version(2).stores({
      weeklySummaries: 'id, weekStart',
    })
  }
}

export const db = new HealthDB()

/** Tables included in JSON export/import (fdcCache is a cache and is excluded). */
export const EXPORTED_TABLES = [
  'profile',
  'weighIns',
  'foodEntries',
  'workouts',
  'savedFoods',
  'imports',
  'weeklySummaries',
] as const
export type ExportedTable = (typeof EXPORTED_TABLES)[number]

export const newId = (): string => crypto.randomUUID()
