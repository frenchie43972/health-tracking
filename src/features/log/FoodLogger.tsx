import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { describeAiError } from '../../ai/client'
import { mealForTime } from '../../calc/nutrition'
import { db, newId } from '../../db/db'
import { MealSchema, type FoodItem, type Meal } from '../../schemas/records'
import { useSettings } from '../../settings/store'
import { FoodPreview } from './FoodPreview'
import { runAnalyzeFood } from './foodService'

interface Draft {
  rawText: string
  items: FoodItem[]
  modelId?: string
  promptVersion?: string
  note: string | null
  usdaWarning?: string
}

/** "YYYY-MM-DDTHH:mm" in local time, for <input type="datetime-local">. */
function toLocalInput(t: number): string {
  const d = new Date(t)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function FoodLogger() {
  const settings = useSettings()
  const favorites = useLiveQuery(() => db.savedFoods.orderBy('name').toArray(), []) ?? []
  const [text, setText] = useState('')
  const [when, setWhen] = useState(() => toLocalInput(Date.now()))
  const [meal, setMeal] = useState<Meal>(() => mealForTime())
  const [mealTouched, setMealTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  function onWhenChange(v: string) {
    setWhen(v)
    const t = new Date(v).getTime()
    if (!mealTouched && Number.isFinite(t)) setMeal(mealForTime(t))
  }

  async function analyze() {
    const input = text.trim()
    if (!input) return
    setError(null)
    setSaved(null)
    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const r = await runAnalyzeFood(input, ctrl.signal)
      setDraft({
        rawText: input,
        items: r.items,
        modelId: r.modelId,
        promptVersion: r.promptVersion,
        note: r.note,
        usdaWarning: r.usdaWarning,
      })
    } catch (e) {
      if (!ctrl.signal.aborted) setError(describeAiError(e))
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  function addFavorite(id: string) {
    const fav = favorites.find((f) => f.id === id)
    if (!fav) return
    setSaved(null)
    setDraft((d) => ({
      rawText: d ? `${d.rawText}; ${fav.name}` : fav.name,
      items: [...(d?.items ?? []), ...fav.items.map((i) => ({ ...i, source: 'saved' as const }))],
      modelId: d?.modelId,
      promptVersion: d?.promptVersion,
      note: d?.note ?? null,
      usdaWarning: d?.usdaWarning,
    }))
  }

  async function save(items: FoodItem[]) {
    if (!draft || items.length === 0) return
    const timestamp = new Date(when).getTime()
    await db.foodEntries.add({
      id: newId(),
      timestamp: Number.isFinite(timestamp) ? timestamp : Date.now(),
      meal,
      rawText: draft.rawText,
      items,
      modelId: draft.modelId,
      promptVersion: draft.promptVersion,
    })
    setDraft(null)
    setText('')
    setSaved(`Saved to ${meal}.`)
  }

  async function saveFavorite(name: string, items: FoodItem[]) {
    await db.savedFoods.add({ id: newId(), name, items, createdAt: Date.now() })
  }

  return (
    <>
      <div className="card">
        {!settings.anthropicApiKey && (
          <p className="err">
            Add your Anthropic API key in <Link to="/settings">Settings</Link> to analyze food.
          </p>
        )}
        <div className="field">
          <label htmlFor="food-text">What did you eat?</label>
          <textarea
            id="food-text"
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) analyze()
            }}
            placeholder="6 oz skinless chicken breast with two medium eggs over easy"
          />
        </div>
        <div className="grid2">
          <label className="field">
            <span>When</span>
            <input
              type="datetime-local"
              value={when}
              onChange={(e) => onWhenChange(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Meal</span>
            <select
              value={meal}
              onChange={(e) => {
                setMeal(e.target.value as Meal)
                setMealTouched(true)
              }}
            >
              {MealSchema.options.map((m) => (
                <option key={m} value={m}>
                  {m[0]!.toUpperCase() + m.slice(1)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="row">
          <button onClick={analyze} disabled={busy || !text.trim() || !settings.anthropicApiKey}>
            {busy ? 'Analyzing…' : 'Analyze'}
          </button>
          {busy && (
            <button className="secondary" onClick={() => abortRef.current?.abort()}>
              Cancel
            </button>
          )}
          {!settings.fdcApiKey && (
            <span className="small">Using USDA demo key (limited). Add your own in Settings.</span>
          )}
        </div>
        {favorites.length > 0 && (
          <div className="chips" aria-label="Favorites">
            {favorites.map((f) => (
              <button key={f.id} className="chip" onClick={() => addFavorite(f.id)}>
                + {f.name}
              </button>
            ))}
          </div>
        )}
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
        <FoodPreview
          key={draft.rawText + draft.items.length}
          initialItems={draft.items}
          note={draft.note}
          warning={draft.usdaWarning}
          onSave={save}
          onSaveFavorite={saveFavorite}
          onDiscard={() => setDraft(null)}
        />
      )}
    </>
  )
}
