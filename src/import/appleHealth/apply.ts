import { newId, type HealthDB } from '../../db/db'
import type { ImportRecord } from '../../schemas/records'
import type { Existing, ImportPlan } from './plan'

/** What the plan is compared against: only the fields dedupe needs. */
export async function loadExisting(db: HealthDB): Promise<Existing> {
  const [weighIns, workouts] = await Promise.all([db.weighIns.toArray(), db.workouts.toArray()])
  return {
    weighIns: weighIns.map(({ id, timestamp, kg }) => ({ id, timestamp, kg })),
    workouts: workouts.map(({ id, timestamp, durationMin, kind, activity, promptVersion }) => ({
      id,
      timestamp,
      durationMin,
      kind,
      ...(activity ? { activity } : {}),
      ...(promptVersion ? { promptVersion } : {}),
    })),
  }
}

/** Write a confirmed plan in one transaction and record it so it can be undone. */
export async function applyImport(
  db: HealthDB,
  plan: ImportPlan,
  fileName: string,
  now = Date.now(),
): Promise<ImportRecord> {
  const record: ImportRecord = {
    id: newId(),
    fileName,
    kind: 'apple-health',
    importedAt: now,
    counts: { weighIns: plan.weighIns.length, workouts: plan.workouts.length },
    ids: {
      weighIns: plan.weighIns.map((w) => w.id),
      workouts: plan.workouts.map((w) => w.id),
    },
  }
  await db.transaction('rw', db.weighIns, db.workouts, db.imports, async () => {
    // put, not add: ids are deterministic, so a record restored from a backup isn't an error.
    await db.weighIns.bulkPut(plan.weighIns)
    await db.workouts.bulkPut(plan.workouts)
    await db.imports.add(record)
  })
  return record
}

/** Remove everything an import added (including later edits to those records). */
export async function undoImport(db: HealthDB, importId: string): Promise<void> {
  await db.transaction('rw', db.weighIns, db.workouts, db.imports, async () => {
    const rec = await db.imports.get(importId)
    if (!rec) return
    if (rec.ids) {
      await db.weighIns.bulkDelete(rec.ids.weighIns)
      await db.workouts.bulkDelete(rec.ids.workouts)
    }
    await db.imports.delete(importId)
  })
}
