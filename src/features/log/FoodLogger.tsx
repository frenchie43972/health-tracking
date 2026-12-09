import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { describeAiError } from '../../ai/client'
import { mealForTime, sumItems } from '../../calc/nutrition'
import { db, newId } from '../../db/db'
import { MealSchema, type FoodItem, type Meal } from '../../schemas/records'
import { useSettings } from '../../settings/store'
import { MEAL_ICON, mealName } from '../ui/meals'
import { FoodPreview } from './FoodPreview'
import { runAnalyzeFood } from './foodService'
import { PhotoError, preparePhoto } from './photo'
import { toLocalInput } from './time'

interface Draft {
  rawText: string
  inputKind?: 'text' | 'photo'
  items: FoodItem[]
  modelId?: string
  promptVersion?: string
  note: string | null
  usdaWarning?: string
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
  const photoInputRef = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<Awaited<ReturnType<typeof preparePhoto>> | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)

  async function onPhoto(file: File | undefined) {
    if (photoInputRef.current) photoInputRef.current.value = ''
    if (!file) return
    setError(null)
    setSaved(null)
    setPhotoBusy(true)
    try {
      setPhoto(await preparePhoto(file))
    } catch (e) {
      setError(e instanceof PhotoError ? e.message : 'Could not open that image.')
    } finally {
      setPhotoBusy(false)
    }
  }

  function onWhenChange(v: string) {
    setWhen(v)
    const t = new Date(v).getTime()
    if (!mealTouched && Number.isFinite(t)) setMeal(mealForTime(t))
  }

  async function analyze() {
    const input = text.trim()
    if (!input && !photo) return
    setError(null)
    setSaved(null)
    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const r = await runAnalyzeFood(
        photo
          ? { image: { mediaType: photo.mediaType, base64: photo.base64 }, caption: input }
          : input,
        ctrl.signal,
      )
      setDraft({
        // The photo isn't stored (size); rawText keeps exactly what the person typed.
        rawText: input,
        inputKind: photo ? 'photo' : 'text',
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
      rawText: d ? (d.rawText ? `${d.rawText}; ${fav.name}` : fav.name) : fav.name,
      ...(d?.inputKind ? { inputKind: d.inputKind } : {}),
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
      ...(draft.inputKind ? { inputKind: draft.inputKind } : {}),
    })
    setDraft(null)
    setText('')
    setPhoto(null)
    const t = sumItems(items)
    setSaved(`Saved to ${meal}: +${t.proteinG} g protein, ${t.kcal} kcal`)
  }

  async function saveFavorite(name: string, items: FoodItem[]) {
    await db.savedFoods.add({ id: newId(), name, items, createdAt: Date.now() })
  }

  return (
    <>
      <div className={`card composer${busy ? ' is-busy' : ''}`}>
        {!settings.anthropicApiKey && (
          <p className="err">
            Add your Anthropic API key in <Link to="/settings">Settings</Link> to analyze food.
          </p>
        )}

        {photo && (
          <div className={`photo-frame${busy ? ' scanning' : ''}`}>
            <img className="food-photo" src={photo.previewUrl} alt="Meal photo to analyze" />
            {!busy && (
              <button
                className="photo-remove"
                aria-label="Remove photo"
                onClick={() => setPhoto(null)}
              >
                ×
              </button>
            )}
          </div>
        )}

        <div className="field">
          <label htmlFor="food-text">
            {photo ? 'Anything to add? (optional)' : 'What did you eat?'}
          </label>
          <textarea
            id="food-text"
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) analyze()
            }}
            placeholder={
              photo
                ? 'e.g. cooked in 1 tbsp olive oil, ate about half the rice'
                : '6 oz chicken breast, a cup of rice and a protein shake'
            }
          />
        </div>

        <div className="composer-tools">
          <button
            className="secondary photo-button"
            onClick={() => photoInputRef.current?.click()}
            disabled={busy || photoBusy}
          >
            <span aria-hidden>📷</span>{' '}
            {photoBusy ? 'Opening…' : photo ? 'Change photo' : 'Add a photo'}
          </button>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            hidden
            data-testid="food-photo"
            onChange={(e) => onPhoto(e.target.files?.[0])}
          />
          <label className="when">
            <span className="sr-only">When</span>
            <input
              type="datetime-local"
              value={when}
              onChange={(e) => onWhenChange(e.target.value)}
            />
          </label>
        </div>

        <div className="meal-chips" role="radiogroup" aria-label="Meal">
          {MealSchema.options.map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={meal === m}
              className={meal === m ? 'meal-chip active' : 'meal-chip'}
              onClick={() => {
                setMeal(m)
                setMealTouched(true)
              }}
            >
              <span aria-hidden>{MEAL_ICON[m]}</span> {mealName(m)}
            </button>
          ))}
        </div>

        <div className="row">
          <button
            className="primary-wide"
            onClick={analyze}
            disabled={busy || photoBusy || (!text.trim() && !photo) || !settings.anthropicApiKey}
          >
            {busy ? 'Analyzing…' : 'Analyze'}
          </button>
          {busy && (
            <button className="secondary" onClick={() => abortRef.current?.abort()}>
              Cancel
            </button>
          )}
        </div>
        {!settings.fdcApiKey && settings.anthropicApiKey && (
          <p className="small">Using USDA&apos;s shared demo key. Add your own in Settings.</p>
        )}

        {favorites.length > 0 && (
          <div className="favorites">
            <span className="small">Quick add</span>
            <div className="chips" aria-label="Favorites">
              {favorites.map((f) => (
                <button key={f.id} className="chip" onClick={() => addFavorite(f.id)}>
                  + {f.name}
                </button>
              ))}
            </div>
          </div>
        )}
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
      </div>

      {busy && <Thinking photo={!!photo} />}

      {saved && (
        <div className="toast" role="status">
          <span>{saved}</span>
          <Link to="/">See today →</Link>
        </div>
      )}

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

const STEPS_TEXT = ['Reading your meal…', 'Finding foods in the USDA database…', 'Doing the math…']
const STEPS_PHOTO = [
  'Looking at your plate…',
  'Sizing up portions…',
  'Matching USDA foods…',
  'Doing the math…',
]

/** Skeleton card with rotating status lines while the AI works. */
function Thinking({ photo }: { photo: boolean }) {
  const steps = photo ? STEPS_PHOTO : STEPS_TEXT
  const [i, setI] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setI((n) => Math.min(n + 1, steps.length - 1)), 2200)
    return () => clearInterval(t)
  }, [steps.length])
  return (
    <div className="card thinking" aria-live="polite">
      <p className="thinking-line">
        <span className="spark" aria-hidden>
          ✦
        </span>{' '}
        {steps[i]}
      </p>
      <div className="skeleton" />
      <div className="skeleton short" />
      <div className="skeleton" />
    </div>
  )
}
