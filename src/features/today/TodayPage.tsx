import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { localDayBounds, sumItems } from '../../calc/nutrition'
import { dailyTotals, lastDays } from '../../calc/trends'
import { db } from '../../db/db'
import { getProfile } from '../../db/profile'
import { MealSchema, foodEntryLabel, type FoodEntry } from '../../schemas/records'
import { useSettings } from '../../settings/store'
import { DayBars } from '../ui/DayBars'
import { MEAL_ICON, mealName } from '../ui/meals'
import { Ring } from '../ui/Ring'

function greeting(t = new Date()) {
  const h = t.getHours()
  return h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export function TodayPage() {
  const settings = useSettings()
  const profile = useLiveQuery(() => getProfile(), [])
  const [start, end] = useToday()
  const entries = useLiveQuery(
    () => db.foodEntries.where('timestamp').between(start, end, true, false).sortBy('timestamp'),
    [start, end],
  )
  const week = useLiveQuery(async () => {
    const days = lastDays(start, 7)
    const food = await db.foodEntries
      .where('timestamp')
      .between(days[0]!, end, true, false)
      .toArray()
    return dailyTotals(days, food)
  }, [start, end])

  const totals = sumItems((entries ?? []).flatMap((e) => e.items))
  const goals = profile?.goals ?? {}
  const noTargets = profile && !goals.dailyKcal && !goals.dailyProteinG

  return (
    <section className="today">
      <header className="hero">
        <p className="eyebrow">
          {new Date(start).toLocaleDateString(undefined, {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}
        </p>
        <h1>{greeting()}</h1>
      </header>

      {!settings.anthropicApiKey && (
        <div className="card setup">
          <h2>Finish setup</h2>
          <p>
            Add your Anthropic API key so the AI can read your meals. A free USDA key makes the
            nutrition more accurate.
          </p>
          <Link to="/settings" className="button">
            Open Settings
          </Link>
        </div>
      )}

      <div className="card rings-card">
        <div className="rings">
          <Ring
            label="Protein"
            value={totals.proteinG}
            target={goals.dailyProteinG}
            unit="g"
            tone="var(--protein)"
            goodWhenOver
          />
          <Ring
            label="Calories"
            value={totals.kcal}
            target={goals.dailyKcal}
            unit="kcal"
            tone="var(--kcal)"
          />
        </div>
        <div className="macro-pills" aria-label="Other nutrients today">
          <span>Carbs {totals.carbsG} g</span>
          <span>Fat {totals.fatG} g</span>
          <span>Fiber {totals.fiberG} g</span>
        </div>
        {noTargets && (
          <p className="small center">
            <Link to="/settings">Set your daily protein and calorie targets</Link> to see progress.
          </p>
        )}
      </div>

      <Link to="/log" className="cta">
        <span className="cta-plus" aria-hidden>
          +
        </span>
        <span>
          <strong>Log a meal</strong>
          <small>Type it or snap a photo</small>
        </span>
      </Link>

      {entries && entries.length > 0 ? (
        <Meals entries={entries} />
      ) : (
        entries && (
          <div className="card empty">
            <span className="empty-art" aria-hidden>
              🍽️
            </span>
            <p>Nothing logged yet today.</p>
          </div>
        )
      )}

      {week && week.some((d) => d.proteinG !== null) && (
        <div className="card">
          <div className="card-head">
            <h2>Protein this week</h2>
            <Link to="/history" className="small">
              History →
            </Link>
          </div>
          <DayBars
            days={week}
            metric="proteinG"
            unit="g"
            target={goals.dailyProteinG}
            tone="var(--protein)"
            title="Protein per day, last 7 days"
          />
        </div>
      )}
    </section>
  )
}

function Meals({ entries }: { entries: FoodEntry[] }) {
  return (
    <div className="meals">
      {MealSchema.options.map((meal) => {
        const list = entries.filter((e) => e.meal === meal)
        if (list.length === 0) return null
        const t = sumItems(list.flatMap((e) => e.items))
        return (
          <div key={meal} className="card meal-card">
            <div className="meal-head">
              <span className="meal-icon" aria-hidden>
                {MEAL_ICON[meal]}
              </span>
              <h2>{mealName(meal)}</h2>
              <span className="chip-stat protein">{t.proteinG} g protein</span>
              <span className="chip-stat kcal">{t.kcal} kcal</span>
            </div>
            <ul className="entry-list">
              {list.map((e) => {
                const et = sumItems(e.items)
                return (
                  <li key={e.id}>
                    <span className="entry-name">
                      {e.inputKind === 'photo' && <span aria-label="from a photo">📷 </span>}
                      {e.items.map((i) => i.name.split(',')[0]).join(', ')}
                    </span>
                    <span className="entry-nums">
                      {et.proteinG} g · {et.kcal} kcal
                    </span>
                    <button
                      className="icon-button"
                      aria-label={`Delete ${foodEntryLabel(e)}`}
                      onClick={() => {
                        if (confirm('Delete this entry?')) db.foodEntries.delete(e.id)
                      }}
                    >
                      ×
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

function useToday(): [number, number] {
  const [bounds, setBounds] = useState(() => localDayBounds())
  useEffect(() => {
    const refresh = () => {
      const next = localDayBounds()
      setBounds((cur) => (cur[0] === next[0] ? cur : next))
    }
    // Timers can be throttled or paused in background tabs, so also check on visibility.
    const timer = setTimeout(refresh, Math.max(1000, bounds[1] - Date.now() + 1000))
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [bounds])
  return bounds
}
