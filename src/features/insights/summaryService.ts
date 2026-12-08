import { depsForTask } from '../../ai/parse'
import { db, newId } from '../../db/db'
import { getProfile } from '../../db/profile'
import { addDays } from '../../calc/trends'
import { buildSummaryInput, generateWeeklySummary } from '../../insights/weeklySummary'

/** Load two weeks of data, summarize the week (Sonnet, medium effort), and store it. */
export async function runWeeklySummary(weekStart: number, signal?: AbortSignal) {
  const from = addDays(weekStart, -14) // previous week + a week of weigh-ins before it
  const to = addDays(weekStart, 7)
  const [food, workouts, weighIns, profile] = await Promise.all([
    db.foodEntries.where('timestamp').between(from, to, true, false).toArray(),
    db.workouts.where('timestamp').between(from, to, true, false).toArray(),
    db.weighIns.where('timestamp').between(from, to, true, false).toArray(),
    getProfile(),
  ])
  const input = buildSummaryInput(weekStart, { food, workouts, weighIns }, profile)
  const record = await generateWeeklySummary(weekStart, input, {
    ai: depsForTask('insights'),
    signal,
    id: newId(),
  })
  // One summary per week: replace any earlier one.
  await db.transaction('rw', db.weeklySummaries, async () => {
    await db.weeklySummaries.where('weekStart').equals(weekStart).delete()
    await db.weeklySummaries.add(record)
  })
  return record
}
