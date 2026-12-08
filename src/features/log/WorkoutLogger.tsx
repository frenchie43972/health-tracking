import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { describeAiError } from '../../ai/client'
import { db, newId } from '../../db/db'
import { addWeighIn, getProfile, weightAt } from '../../db/profile'
import { useSettings } from '../../settings/store'
import { toWorkoutRecord, type WorkoutDraft } from '../../workouts/analyzeWorkout'
import { toLocalInput } from './time'
import { WorkoutPreview } from './WorkoutPreview'
import { runAnalyzeWorkout } from './workoutService'

interface Draft {
  rawText: string
  drafts: WorkoutDraft[]
  note: string | null
  modelId: string
  promptVersion: string
}

export function WorkoutLogger() {
  const settings = useSettings()
  const profile = useLiveQuery(() => getProfile(), [])
  const [when, setWhen] = useState(() => toLocalInput(Date.now()))
  const whenTs = new Date(when).getTime()
  // The weigh-in nearest the workout's time (latest at or before it), so backdated entries use
  // the weight from then.
  const weightKg = useLiveQuery(
    () => weightAt(Number.isFinite(whenTs) ? whenTs : Date.now()),
    [whenTs],
  )
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [runs, setRuns] = useState(0)
  const abortRef = useRef<AbortController | null>(null)

  async function analyze() {
    const input = text.trim()
    if (!input) return
    setError(null)
    setSaved(null)
    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const r = await runAnalyzeWorkout(input, profile?.unitSystem ?? 'imperial', ctrl.signal)
      setDraft({ rawText: input, ...r })
      setRuns((n) => n + 1)
    } catch (e) {
      if (!ctrl.signal.aborted) setError(describeAiError(e))
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  async function save(drafts: WorkoutDraft[]) {
    if (!draft || drafts.length === 0 || !weightKg) return
    const timestamp = Number.isFinite(whenTs) ? whenTs : Date.now()
    try {
      await db.workouts.bulkAdd(
        drafts.map((d) =>
          toWorkoutRecord(d, {
            id: newId(),
            timestamp,
            rawText: draft.rawText,
            weightKg,
            modelId: draft.modelId,
            promptVersion: draft.promptVersion,
          }),
        ),
      )
    } catch {
      setError("Couldn't save: some values are out of range. Check the minutes and names.")
      return
    }
    setDraft(null)
    setText('')
    setSaved(drafts.length === 1 ? 'Workout saved.' : `${drafts.length} activities saved.`)
  }

  return (
    <>
      <div className="card">
        {!settings.anthropicApiKey && (
          <p className="err">
            Add your Anthropic API key in <Link to="/settings">Settings</Link> to analyze workouts.
          </p>
        )}
        <div className="field">
          <label htmlFor="workout-text">What did you do?</label>
          <textarea
            id="workout-text"
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) analyze()
            }}
            placeholder="Push day: bench 4x8 @ 185, OHP 3x10 @ 95, dips 3x12, ~50 min"
          />
        </div>
        <label className="field">
          <span>When</span>
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>
        <div className="row">
          <button onClick={analyze} disabled={busy || !text.trim() || !settings.anthropicApiKey}>
            {busy ? 'Analyzing…' : 'Analyze'}
          </button>
          {busy && (
            <button className="secondary" onClick={() => abortRef.current?.abort()}>
              Cancel
            </button>
          )}
        </div>
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        {saved && (
          <p className="ok" role="status">
            {saved}
          </p>
        )}
      </div>

      {draft && (
        <WorkoutPreview
          key={runs}
          initialDrafts={draft.drafts}
          note={draft.note}
          weightKg={weightKg}
          units={profile?.unitSystem ?? 'imperial'}
          onLogWeight={(kg) => addWeighIn(kg)}
          onSave={save}
          onDiscard={() => setDraft(null)}
        />
      )}
    </>
  )
}
