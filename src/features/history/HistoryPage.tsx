import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { describeAiError } from '../../ai/client'
import { sumItems } from '../../calc/nutrition'
import { addDays, startOfDay } from '../../calc/trends'
import { db, newId } from '../../db/db'
import { getProfile, weightAt } from '../../db/profile'
import { foodEntryLabel, type FoodEntry, type FoodItem, type Workout } from '../../schemas/records'
import { draftFromWorkout, toWorkoutRecord, type WorkoutDraft } from '../../workouts/analyzeWorkout'
import { formatSets } from '../../workouts/format'
import { FoodPreview } from '../log/FoodPreview'
import { runAnalyzeFood } from '../log/foodService'
import { WorkoutPreview } from '../log/WorkoutPreview'
import { runAnalyzeWorkout } from '../log/workoutService'

const PAGE_DAYS = 30

type Editing =
  | {
      kind: 'food'
      entry: FoodEntry
      items: FoodItem[]
      reparsed?: { modelId: string; promptVersion: string; note: string | null; warning?: string }
    }
  | {
      kind: 'workout'
      workout: Workout
      drafts: WorkoutDraft[]
      reparsed?: { modelId: string; promptVersion: string; note: string | null }
    }

export function HistoryPage() {
  const profile = useLiveQuery(() => getProfile(), [])
  const units = profile?.unitSystem ?? 'imperial'
  const [days, setDays] = useState(PAGE_DAYS)
  const [today] = useState(() => startOfDay(Date.now()))
  const since = addDays(today, -(days - 1))
  const food = useLiveQuery(
    () => db.foodEntries.where('timestamp').aboveOrEqual(since).reverse().sortBy('timestamp'),
    [since],
  )
  const workouts = useLiveQuery(
    () => db.workouts.where('timestamp').aboveOrEqual(since).reverse().sortBy('timestamp'),
    [since],
  )
  const olderCount = useLiveQuery(
    async () =>
      (await db.foodEntries.where('timestamp').below(since).count()) +
      (await db.workouts.where('timestamp').below(since).count()),
    [since],
  )
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  if (!food || !workouts) return null

  // Group by local day, newest first.
  const groups = new Map<number, { food: FoodEntry[]; workouts: Workout[] }>()
  const group = (t: number) => {
    const d = startOfDay(t)
    if (!groups.has(d)) groups.set(d, { food: [], workouts: [] })
    return groups.get(d)!
  }
  food.forEach((e) => group(e.timestamp).food.push(e))
  workouts.forEach((w) => group(w.timestamp).workouts.push(w))
  const dayList = [...groups.keys()].sort((a, b) => b - a)

  async function reparseFood(entry: FoodEntry) {
    setError(null)
    setBusyId(entry.id)
    try {
      const r = await runAnalyzeFood(entry.rawText)
      setEditing({
        kind: 'food',
        entry,
        items: r.items,
        reparsed: {
          modelId: r.modelId,
          promptVersion: r.promptVersion,
          note: r.note,
          warning: r.usdaWarning,
        },
      })
    } catch (e) {
      setError(describeAiError(e))
    } finally {
      setBusyId(null)
    }
  }

  async function reparseWorkout(w: Workout) {
    setError(null)
    setBusyId(w.id)
    try {
      const r = await runAnalyzeWorkout(w.rawText, units)
      setEditing({
        kind: 'workout',
        workout: w,
        drafts: r.drafts,
        reparsed: { modelId: r.modelId, promptVersion: r.promptVersion, note: r.note },
      })
    } catch (e) {
      setError(describeAiError(e))
    } finally {
      setBusyId(null)
    }
  }

  async function saveFood(items: FoodItem[]) {
    if (editing?.kind !== 'food') return
    const { entry, reparsed } = editing
    await db.foodEntries.update(entry.id, {
      items,
      ...(reparsed ? { modelId: reparsed.modelId, promptVersion: reparsed.promptVersion } : {}),
    })
    setEditing(null)
    setStatus('Entry updated.')
  }

  async function saveWorkout(drafts: WorkoutDraft[], weightKg: number | undefined) {
    if (editing?.kind !== 'workout' || !weightKg) return
    const { workout, reparsed } = editing
    const meta = {
      timestamp: workout.timestamp,
      rawText: workout.rawText,
      weightKg,
      modelId: reparsed?.modelId ?? workout.modelId,
      promptVersion: reparsed?.promptVersion ?? workout.promptVersion,
    }
    try {
      // The first activity keeps the original id; a re-parse that finds more adds new records.
      const records = drafts.map((d, i) =>
        toWorkoutRecord(d, { ...meta, id: i === 0 ? workout.id : newId() }),
      )
      await db.transaction('rw', db.workouts, async () => {
        await db.workouts.delete(workout.id)
        await db.workouts.bulkPut(records)
      })
    } catch {
      setError("Couldn't save: some values are out of range.")
      return
    }
    setEditing(null)
    setStatus('Workout updated.')
  }

  const editingId = editing?.kind === 'food' ? editing.entry.id : editing?.workout.id

  return (
    <section>
      <h1>History</h1>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="ok" role="status">
          {status}
        </p>
      )}
      {dayList.length === 0 && (
        <div className="card muted">
          <p>Nothing logged in the last {days} days.</p>
        </div>
      )}
      {dayList.map((day) => {
        const g = groups.get(day)!
        const t = sumItems(g.food.flatMap((e) => e.items))
        return (
          <div className="card" key={day}>
            <h2>
              {new Date(day).toLocaleDateString(undefined, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
              })}{' '}
              <span className="small">
                {t.kcal} kcal · {t.proteinG} g protein
                {g.workouts.length > 0 &&
                  ` · ${g.workouts.length} workout${g.workouts.length > 1 ? 's' : ''}`}
              </span>
            </h2>
            <ul className="entry-list">
              {g.food.map((e) => {
                const et = sumItems(e.items)
                return (
                  <li key={e.id} className="history-row">
                    <div className="history-line">
                      <span>
                        <span className="badge">{e.meal}</span> {foodEntryLabel(e)}{' '}
                        <span className="small">
                          {et.kcal} kcal · {et.proteinG} g P
                        </span>
                      </span>
                      <RowActions
                        label={foodEntryLabel(e)}
                        busy={busyId === e.id}
                        onEdit={() => setEditing({ kind: 'food', entry: e, items: e.items })}
                        // Photo entries: the photo isn't kept, so there's nothing to re-read.
                        onReparse={e.inputKind === 'photo' ? undefined : () => reparseFood(e)}
                        onDelete={() => {
                          if (confirm('Delete this entry?')) db.foodEntries.delete(e.id)
                        }}
                      />
                    </div>
                    {editingId === e.id && editing?.kind === 'food' && (
                      <FoodPreview
                        key={editing.reparsed ? 'reparsed' : 'edit'}
                        initialItems={editing.items}
                        note={editing.reparsed?.note ?? null}
                        warning={editing.reparsed?.warning}
                        saveLabel="Update entry"
                        onSave={saveFood}
                        onDiscard={() => setEditing(null)}
                      />
                    )}
                  </li>
                )
              })}
              {g.workouts.map((w) => (
                <li key={w.id} className="history-row">
                  <div className="history-line">
                    <span>
                      <span className="badge">workout</span> {w.label ?? w.rawText}{' '}
                      <span className="small">
                        {w.durationMin} min · ≈ {w.kcalLow}–{w.kcalHigh} kcal
                        {w.exercises.length > 0 &&
                          ` · ${w.exercises.map((x) => `${x.name} ${formatSets(x.sets, units)}`).join('; ')}`}
                      </span>
                    </span>
                    <RowActions
                      label={w.label ?? w.rawText}
                      busy={busyId === w.id}
                      onEdit={() =>
                        setEditing({ kind: 'workout', workout: w, drafts: [draftFromWorkout(w)] })
                      }
                      // Imported workouts have no free text for the model to re-read.
                      onReparse={
                        w.promptVersion?.startsWith('import:') ? undefined : () => reparseWorkout(w)
                      }
                      onDelete={() => {
                        if (confirm('Delete this workout?')) db.workouts.delete(w.id)
                      }}
                    />
                  </div>
                  {editingId === w.id && editing?.kind === 'workout' && (
                    <WorkoutEditor
                      editing={editing}
                      units={units}
                      onSave={saveWorkout}
                      onDiscard={() => setEditing(null)}
                    />
                  )}
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {(olderCount ?? 0) > 0 && (
        <button className="secondary" onClick={() => setDays((d) => d + PAGE_DAYS)}>
          Show older ({olderCount} more)
        </button>
      )}
    </section>
  )
}

function WorkoutEditor({
  editing,
  units,
  onSave,
  onDiscard,
}: {
  editing: Extract<Editing, { kind: 'workout' }>
  units: 'imperial' | 'metric'
  onSave: (drafts: WorkoutDraft[], weightKg: number | undefined) => void
  onDiscard: () => void
}) {
  const w = editing.workout
  // Keep the weight the burn was originally computed with; fall back to the weigh-in at that time.
  const fallback = useLiveQuery(() => weightAt(w.timestamp), [w.timestamp])
  const weightKg = w.weightKg ?? fallback
  return (
    <WorkoutPreview
      key={editing.reparsed ? 'reparsed' : 'edit'}
      initialDrafts={editing.drafts}
      note={editing.reparsed?.note ?? null}
      weightKg={weightKg}
      units={units}
      onLogWeight={async (kg) => {
        await db.weighIns.add({ id: newId(), timestamp: w.timestamp, kg, source: 'manual' })
      }}
      saveLabel="Update workout"
      onSave={(drafts) => onSave(drafts, weightKg)}
      onDiscard={onDiscard}
    />
  )
}

function RowActions({
  label,
  busy,
  onEdit,
  onReparse,
  onDelete,
}: {
  label: string
  busy: boolean
  onEdit: () => void
  onReparse?: () => void
  onDelete: () => void
}) {
  return (
    <span className="row-actions">
      <button className="link" aria-label={`Edit ${label}`} onClick={onEdit}>
        Edit
      </button>
      {onReparse && (
        <button
          className="link"
          aria-label={`Re-parse ${label}`}
          onClick={onReparse}
          disabled={busy}
        >
          {busy ? 'Re-parsing…' : 'Re-parse'}
        </button>
      )}
      <button className="link danger-text" aria-label={`Delete ${label}`} onClick={onDelete}>
        Delete
      </button>
    </span>
  )
}
