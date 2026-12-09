import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { describeAiError } from '../../ai/client'
import { sumItems } from '../../calc/nutrition'
import {
  addDays,
  averageLogged,
  dailyTotals,
  daysAtOrAbove,
  lastDays,
  startOfDay,
} from '../../calc/trends'
import { db } from '../../db/db'
import { getProfile } from '../../db/profile'
import { foodEntryLabel, type FoodEntry, type FoodItem } from '../../schemas/records'
import { FoodPreview } from '../log/FoodPreview'
import { runAnalyzeFood } from '../log/foodService'
import { DayBars } from '../ui/DayBars'
import { MEAL_ICON } from '../ui/meals'

const PAGE_DAYS = 30

interface Editing {
  entry: FoodEntry
  items: FoodItem[]
  reparsed?: { modelId: string; promptVersion: string; note: string | null; warning?: string }
}

export function HistoryPage() {
  const profile = useLiveQuery(() => getProfile(), [])
  const goals = profile?.goals ?? {}
  const [range, setRange] = useState<7 | 30>(7)
  const [listDays, setListDays] = useState(PAGE_DAYS)
  const [today] = useState(() => startOfDay(Date.now()))
  const since = addDays(today, -(Math.max(listDays, range) - 1))
  const food = useLiveQuery(
    () => db.foodEntries.where('timestamp').aboveOrEqual(since).reverse().sortBy('timestamp'),
    [since],
  )
  const olderCount = useLiveQuery(
    () =>
      db.foodEntries
        .where('timestamp')
        .below(addDays(today, -(listDays - 1)))
        .count(),
    [today, listDays],
  )
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  if (!food) return null

  const chartDays = dailyTotals(lastDays(today, range), food)
  const protein = chartDays.map((d) => d.proteinG)
  const kcal = chartDays.map((d) => d.kcal)
  const logged = protein.filter((v) => v !== null).length

  // Group the list by local day, newest first.
  const listSince = addDays(today, -(listDays - 1))
  const groups = new Map<number, FoodEntry[]>()
  for (const e of food) {
    if (e.timestamp < listSince) continue
    const d = startOfDay(e.timestamp)
    groups.set(d, [...(groups.get(d) ?? []), e])
  }
  const dayList = [...groups.keys()].sort((a, b) => b - a)

  async function reparse(entry: FoodEntry) {
    setError(null)
    setBusyId(entry.id)
    try {
      const r = await runAnalyzeFood(entry.rawText)
      setEditing({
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

  async function save(items: FoodItem[]) {
    if (!editing) return
    const { entry, reparsed } = editing
    await db.foodEntries.update(entry.id, {
      items,
      ...(reparsed ? { modelId: reparsed.modelId, promptVersion: reparsed.promptVersion } : {}),
    })
    setEditing(null)
    setStatus('Entry updated.')
  }

  return (
    <section>
      <div className="page-head">
        <h1>History</h1>
        <div className="segmented" role="tablist" aria-label="Chart range">
          {([7, 30] as const).map((n) => (
            <button
              key={n}
              role="tab"
              aria-selected={range === n}
              className={range === n ? 'active' : ''}
              onClick={() => setRange(n)}
            >
              {n} days
            </button>
          ))}
        </div>
      </div>

      <div className="stat-tiles" aria-label={`Last ${range} days`}>
        <Tile label="Avg protein" value={averageLogged(protein)} unit="g" tone="protein" />
        <Tile label="Avg calories" value={averageLogged(kcal)} unit="kcal" tone="kcal" />
        <Tile
          label="Protein target hit"
          value={goals.dailyProteinG ? daysAtOrAbove(protein, goals.dailyProteinG) : null}
          unit={`of ${logged} days`}
          tone="protein"
        />
      </div>
      <p className="small">Averages count only days you logged.</p>

      <div className="card">
        <h2>Protein per day</h2>
        <DayBars
          days={chartDays}
          metric="proteinG"
          unit="g"
          target={goals.dailyProteinG}
          tone="var(--protein)"
          title={`Protein per day, last ${range} days`}
        />
      </div>
      <div className="card">
        <h2>Calories per day</h2>
        <DayBars
          days={chartDays}
          metric="kcal"
          unit="kcal"
          target={goals.dailyKcal}
          tone="var(--kcal)"
          title={`Calories per day, last ${range} days`}
        />
      </div>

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
        <div className="card empty">
          <p>Nothing logged in the last {listDays} days.</p>
        </div>
      )}
      {dayList.map((day) => {
        const list = groups.get(day)!
        const t = sumItems(list.flatMap((e) => e.items))
        return (
          <div className="card" key={day}>
            <div className="meal-head">
              <h2>
                {new Date(day).toLocaleDateString(undefined, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                })}
              </h2>
              <span className="chip-stat protein">{t.proteinG} g protein</span>
              <span className="chip-stat kcal">{t.kcal} kcal</span>
            </div>
            <ul className="entry-list">
              {list.map((e) => {
                const et = sumItems(e.items)
                return (
                  <li key={e.id} className="history-row">
                    <div className="history-line">
                      <span className="entry-name">
                        <span aria-label={e.meal} title={e.meal}>
                          {MEAL_ICON[e.meal]}
                        </span>{' '}
                        {foodEntryLabel(e)}
                      </span>
                      <span className="entry-nums">
                        {et.proteinG} g · {et.kcal} kcal
                      </span>
                      <span className="row-actions">
                        <button
                          className="link"
                          aria-label={`Edit ${foodEntryLabel(e)}`}
                          onClick={() => setEditing({ entry: e, items: e.items })}
                        >
                          Edit
                        </button>
                        {/* Photo entries: the photo isn't kept, so there's nothing to re-read. */}
                        {e.inputKind !== 'photo' && (
                          <button
                            className="link"
                            aria-label={`Re-parse ${foodEntryLabel(e)}`}
                            onClick={() => reparse(e)}
                            disabled={busyId === e.id}
                          >
                            {busyId === e.id ? 'Re-parsing…' : 'Re-parse'}
                          </button>
                        )}
                        <button
                          className="link danger-text"
                          aria-label={`Delete ${foodEntryLabel(e)}`}
                          onClick={() => {
                            if (confirm('Delete this entry?')) db.foodEntries.delete(e.id)
                          }}
                        >
                          Delete
                        </button>
                      </span>
                    </div>
                    {editing?.entry.id === e.id && (
                      <FoodPreview
                        key={editing.reparsed ? 'reparsed' : 'edit'}
                        initialItems={editing.items}
                        note={editing.reparsed?.note ?? null}
                        warning={editing.reparsed?.warning}
                        saveLabel="Update entry"
                        onSave={save}
                        onDiscard={() => setEditing(null)}
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
      {(olderCount ?? 0) > 0 && (
        <button className="secondary" onClick={() => setListDays((d) => d + PAGE_DAYS)}>
          Show older ({olderCount} more)
        </button>
      )}
    </section>
  )
}

function Tile({
  label,
  value,
  unit,
  tone,
}: {
  label: string
  value: number | null
  unit: string
  tone: 'protein' | 'kcal'
}) {
  return (
    <div className={`tile tile-${tone}`}>
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value === null ? '–' : value}</span>
      <span className="tile-unit">{value === null ? 'no data' : unit}</span>
    </div>
  )
}
