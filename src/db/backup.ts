import { z } from 'zod'
import {
  FoodEntrySchema,
  ImportRecordSchema,
  ProfileSchema,
  SavedFoodSchema,
  WeighInSchema,
  WorkoutSchema,
} from '../schemas/records'
import { EXPORTED_TABLES, type HealthDB } from './db'

/** Bump when the export file shape changes; add a converter in parseBackup for old versions. */
export const EXPORT_SCHEMA_VERSION = 1
const APP_ID = 'health-tracking'

export const BackupSchema = z.object({
  app: z.literal(APP_ID),
  schemaVersion: z.literal(EXPORT_SCHEMA_VERSION),
  exportedAt: z.string(),
  tables: z.object({
    profile: z.array(ProfileSchema),
    weighIns: z.array(WeighInSchema),
    foodEntries: z.array(FoodEntrySchema),
    workouts: z.array(WorkoutSchema),
    savedFoods: z.array(SavedFoodSchema),
    imports: z.array(ImportRecordSchema),
  }),
})
export type Backup = z.infer<typeof BackupSchema>

/**
 * Snapshot every user-data table. API keys live in localStorage and are deliberately
 * NOT included, so a backup file can't leak them.
 */
export async function exportBackup(db: HealthDB, now = new Date()): Promise<Backup> {
  return db.transaction(
    'r',
    EXPORTED_TABLES.map((t) => db.table(t)),
    async () => ({
      app: APP_ID,
      schemaVersion: EXPORT_SCHEMA_VERSION,
      exportedAt: now.toISOString(),
      tables: {
        profile: await db.profile.toArray(),
        weighIns: await db.weighIns.toArray(),
        foodEntries: await db.foodEntries.toArray(),
        workouts: await db.workouts.toArray(),
        savedFoods: await db.savedFoods.toArray(),
        imports: await db.imports.toArray(),
      },
    }),
  )
}

export class BackupFormatError extends Error {}

/** Validate an untrusted backup file's JSON text. Throws BackupFormatError with a readable message. */
export function parseBackup(text: string): Backup {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new BackupFormatError('File is not valid JSON.')
  }
  const result = BackupSchema.safeParse(json)
  if (!result.success) {
    const first = result.error.issues[0]
    const where = first?.path.join('.') || 'file'
    throw new BackupFormatError(`Not a valid backup (${where}: ${first?.message ?? 'invalid'}).`)
  }
  return result.data
}

export type ImportMode = 'merge' | 'replace'

/**
 * merge: upsert by id (existing records with the same id are overwritten, others kept).
 * replace: wipe exported tables first, then load the backup. Runs in one transaction,
 * so a failure leaves the database unchanged.
 */
export async function importBackup(
  db: HealthDB,
  backup: Backup,
  mode: ImportMode,
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  await db.transaction(
    'rw',
    EXPORTED_TABLES.map((t) => db.table(t)),
    async () => {
      for (const name of EXPORTED_TABLES) {
        const table = db.table(name)
        if (mode === 'replace') await table.clear()
        const rows = backup.tables[name]
        await table.bulkPut(rows)
        counts[name] = rows.length
      }
    },
  )
  return counts
}

export function backupFileName(now = new Date()): string {
  return `health-backup-${now.toISOString().slice(0, 10)}.json`
}
