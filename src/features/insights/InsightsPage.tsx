import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { describeAiError } from '../../ai/client'
import {
  addDays,
  dailySeries,
  lastDays,
  meanOf,
  muscleGroupTotals,
  rollingMean,
  startOfWeek,
  weightSeries,
} from '../../calc/trends'
import { kgToLb, round } from '../../calc/units'
import { db } from '../../db/db'
import { getProfile } from '../../db/profile'
import type { WeeklySummaryRecord } from '../../schemas/records'
import { useSettings } from '../../settings/store'
import { runWeeklySummary } from './summaryService'

const RANGES = [
  { days: 28, label: '4 weeks' },
  { days: 84, label: '12 weeks' },
]

const shortDate = (t: number) =>
  new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

const AXIS = { fontSize: 11, fill: 'var(--muted)' }
const TOOLTIP = {
  contentStyle: {
    background: 'var(--surface)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    fontSize: 12,
    color: 'var(--text)',
  },
  labelStyle: { color: 'var(--text)', fontWeight: 600 },
  cursor: { fill: 'var(--grid)' },
}

export function InsightsPage() {
  const profile = useLiveQuery(() => getProfile(), [])
  const [rangeDays, setRangeDays] = useState(28)
  // Captured once per visit; the page re-mounts when you navigate back to it.
  const [now] = useState(() => Date.now())
  const days = lastDays(now, rangeDays)
  const from = days[0]!
  const to = addDays(days[days.length - 1]!, 1)
  const data = useLiveQuery(async () => {
    const [food, workouts, weighIns] = await Promise.all([
      db.foodEntries.where('timestamp').between(from, to, true, false).toArray(),
      db.workouts.where('timestamp').between(from, to, true, false).toArray(),
      // a week earlier too, so the first days of the weight average have history
      db.weighIns.where('timestamp').between(addDays(from, -7), to, true, false).toArray(),
    ])
    return { food, workouts, weighIns }
  }, [from, to])

  if (!profile || !data) return null
  const units = profile.unitSystem
  const goals = profile.goals

  const daily = dailySeries(days, data.food, data.workouts)
  const kcalAvg = rollingMean(daily.map((d) => d.kcal))
  const proteinAvg = rollingMean(daily.map((d) => d.proteinG))
  const toUnits = (kg: number | null) =>
    kg === null ? null : units === 'metric' ? round(kg, 1) : round(kgToLb(kg), 1)
  const extDays = lastDays(now, rangeDays + 7)
  const weight = weightSeries(extDays, data.weighIns)
    .slice(7)
    .map((w) => ({ day: w.day, w: toUnits(w.kg), avg: toUnits(w.avgKg) }))
  const chartRows = daily.map((d, i) => ({
    day: d.day,
    label: shortDate(d.day),
    kcal: d.kcal,
    kcalAvg: kcalAvg[i],
    protein: d.proteinG,
    proteinAvg: proteinAvg[i],
    burn: d.burnMid,
    weight: weight[i]?.w ?? null,
    weightAvg: weight[i]?.avg ?? null,
  }))
  const muscles = Object.entries(muscleGroupTotals(data.workouts).sets)
    .map(([group, sets]) => ({ group, sets }))
    .sort((a, b) => b.sets - a.sets)

  const logged = daily.filter((d) => d.kcal !== null).length
  const weights = weight.filter((w) => w.avg !== null)
  const weightChange =
    weights.length >= 2 ? round(weights[weights.length - 1]!.avg! - weights[0]!.avg!, 1) : null
  const wUnit = units === 'metric' ? 'kg' : 'lb'
  const hasFood = logged > 0
  const hasWeight = weight.some((w) => w.w !== null)

  return (
    <section>
      <h1>Insights</h1>
      <div className="segmented" role="group" aria-label="Range">
        {RANGES.map((r) => (
          <button
            key={r.days}
            className={rangeDays === r.days ? 'active' : ''}
            onClick={() => setRangeDays(r.days)}
          >
            {r.label}
          </button>
        ))}
      </div>

      <WeeklySummaryCard />

      <div className="card">
        <div className="stat-tiles">
          <Tile
            label="Avg calories"
            value={roundOrNull(meanOf(daily.map((d) => d.kcal)))}
            unit="kcal"
            note={`${logged} of ${rangeDays} days logged`}
          />
          <Tile label="Avg protein" value={meanOf(daily.map((d) => d.proteinG))} unit="g" />
          <Tile
            label="Workouts / week"
            value={round((data.workouts.length / rangeDays) * 7, 1)}
            unit=""
          />
          <Tile
            label="Weight change"
            value={weightChange}
            unit={wUnit}
            signed
            note="7-day average, start to end"
          />
        </div>
        <p className="small">Averages use logged days only. Calories are estimates.</p>
      </div>

      <ChartCard
        title="Calories eaten"
        empty={!hasFood && 'Log food to see calories over time.'}
        legend={[
          { label: 'Daily', color: 'var(--series-1)' },
          { label: '7-day average', color: 'var(--series-2)', line: true },
          ...(goals.dailyKcal
            ? [{ label: `Target ${goals.dailyKcal}`, color: 'var(--muted)', line: true }]
            : []),
        ]}
        table={
          <DataTable
            head={['Day', 'Eaten (kcal)', '7-day avg', 'Workouts (kcal, mid)']}
            rows={chartRows.map((r) => [r.label, r.kcal, r.kcalAvg, r.burn || null])}
          />
        }
      >
        <ComposedChart data={chartRows} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={48} />
          <Tooltip {...TOOLTIP} />
          {goals.dailyKcal && (
            <ReferenceLine y={goals.dailyKcal} stroke="var(--muted)" strokeDasharray="4 4" />
          )}
          <Bar
            dataKey="kcal"
            name="Eaten"
            fill="var(--series-1)"
            radius={[4, 4, 0, 0]}
            maxBarSize={18}
          />
          <Line
            dataKey="kcalAvg"
            name="7-day avg"
            stroke="var(--series-2)"
            strokeWidth={2}
            dot={false}
            connectNulls
          />
        </ComposedChart>
      </ChartCard>

      <ChartCard
        title="Protein"
        empty={!hasFood && 'Log food to see protein over time.'}
        legend={[
          { label: 'Daily (g)', color: 'var(--series-1)' },
          { label: '7-day average', color: 'var(--series-2)', line: true },
          ...(goals.dailyProteinG
            ? [{ label: `Target ${goals.dailyProteinG} g`, color: 'var(--muted)', line: true }]
            : []),
        ]}
        table={
          <DataTable
            head={['Day', 'Protein (g)', '7-day avg']}
            rows={chartRows.map((r) => [r.label, r.protein, r.proteinAvg])}
          />
        }
      >
        <ComposedChart data={chartRows} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={48} />
          <Tooltip {...TOOLTIP} />
          {goals.dailyProteinG && (
            <ReferenceLine y={goals.dailyProteinG} stroke="var(--muted)" strokeDasharray="4 4" />
          )}
          <Bar
            dataKey="protein"
            name="Protein (g)"
            fill="var(--series-1)"
            radius={[4, 4, 0, 0]}
            maxBarSize={18}
          />
          <Line
            dataKey="proteinAvg"
            name="7-day avg"
            stroke="var(--series-2)"
            strokeWidth={2}
            dot={false}
            connectNulls
          />
        </ComposedChart>
      </ChartCard>

      <ChartCard
        title={`Weight (${wUnit})`}
        empty={!hasWeight && 'Log weigh-ins in Settings to see your weight trend.'}
        legend={[
          { label: 'Weigh-in', color: 'var(--series-1)' },
          { label: '7-day average', color: 'var(--series-2)', line: true },
        ]}
        table={
          <DataTable
            head={['Day', `Weigh-in (${wUnit})`, '7-day avg']}
            rows={chartRows
              .filter((r) => r.weight !== null)
              .map((r) => [r.label, r.weight, r.weightAvg])}
          />
        }
      >
        <ComposedChart data={chartRows} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
          <YAxis
            tick={AXIS}
            tickLine={false}
            axisLine={false}
            width={48}
            // Even bounds so recharts' 4 ticks land on evenly spaced whole numbers.
            domain={([lo, hi]: readonly number[]) => [
              2 * Math.floor((lo! - 1) / 2),
              2 * Math.ceil((hi! + 1) / 2),
            ]}
            tickCount={4}
            allowDecimals={false}
          />
          <Tooltip {...TOOLTIP} cursor={{ stroke: 'var(--border)' }} />
          <Line
            dataKey="weight"
            name="Weigh-in"
            stroke="none"
            dot={{ r: 4, fill: 'var(--series-1)', stroke: 'var(--surface)', strokeWidth: 2 }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
          <Line
            dataKey="weightAvg"
            name="7-day avg"
            stroke="var(--series-2)"
            strokeWidth={2}
            dot={false}
            connectNulls
          />
        </ComposedChart>
      </ChartCard>

      <ChartCard
        title="Sets per muscle group"
        subtitle={`Working sets in the last ${RANGES.find((r) => r.days === rangeDays)!.label}`}
        empty={muscles.length === 0 && 'Log lifting workouts to see training balance.'}
        height={Math.max(160, muscles.length * 26 + 30)}
        table={
          <DataTable head={['Muscle group', 'Sets']} rows={muscles.map((m) => [m.group, m.sets])} />
        }
      >
        <BarChart
          data={muscles}
          layout="vertical"
          margin={{ top: 4, right: 16, bottom: 0, left: 8 }}
        >
          <CartesianGrid horizontal={false} stroke="var(--grid)" />
          <XAxis
            type="number"
            tick={AXIS}
            tickLine={false}
            axisLine={false}
            allowDecimals={false}
          />
          <YAxis
            type="category"
            dataKey="group"
            tick={AXIS}
            tickLine={false}
            axisLine={false}
            width={80}
          />
          <Tooltip {...TOOLTIP} />
          <Bar
            dataKey="sets"
            name="Sets"
            fill="var(--series-1)"
            radius={[0, 4, 4, 0]}
            maxBarSize={16}
          />
        </BarChart>
      </ChartCard>
    </section>
  )
}

const roundOrNull = (x: number | null) => (x === null ? null : Math.round(x))

function Tile({
  label,
  value,
  unit,
  note,
  signed,
}: {
  label: string
  value: number | null
  unit: string
  note?: string
  signed?: boolean
}) {
  const text = value === null ? '–' : `${signed && value > 0 ? '+' : ''}${value}`
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        {text}
        {value !== null && unit && <small> {unit}</small>}
      </span>
      {note && <span className="small">{note}</span>}
    </div>
  )
}

function ChartCard({
  title,
  subtitle,
  legend,
  empty,
  table,
  height = 220,
  children,
}: {
  title: string
  subtitle?: string
  legend?: { label: string; color: string; line?: boolean }[]
  empty?: string | false
  table: ReactNode
  height?: number
  children: ReactElement
}) {
  return (
    <div className="card">
      <h2>{title}</h2>
      {subtitle && <p className="small">{subtitle}</p>}
      {empty ? (
        <p className="muted">{empty}</p>
      ) : (
        <>
          {legend && legend.length > 1 && (
            <p className="chart-legend">
              {legend.map((l) => (
                <span key={l.label}>
                  <i className={l.line ? 'line' : ''} style={{ background: l.color }} />
                  {l.label}
                </span>
              ))}
            </p>
          )}
          <div className="chart-box" style={{ height }} role="img" aria-label={`${title} chart`}>
            <ResponsiveContainer width="100%" height="100%">
              {children}
            </ResponsiveContainer>
          </div>
          <details>
            <summary>Show as table</summary>
            {table}
          </details>
        </>
      )}
    </div>
  )
}

function DataTable({
  head,
  rows,
}: {
  head: string[]
  rows: (string | number | null | undefined)[][]
}) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j}>{c ?? '–'}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function WeeklySummaryCard() {
  const settings = useSettings()
  const [thisWeek] = useState(() => startOfWeek(Date.now()))
  const lastWeek = addDays(thisWeek, -7)
  const [week, setWeek] = useState(lastWeek)
  const summary = useLiveQuery(
    () => db.weeklySummaries.where('weekStart').equals(week).last(),
    [week],
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  async function generate() {
    setError(null)
    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      await runWeeklySummary(week, ctrl.signal)
    } catch (e) {
      if (!ctrl.signal.aborted) setError(describeAiError(e))
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  const weekLabel = (start: number) => `${shortDate(start)} – ${shortDate(addDays(start, 6))}`

  return (
    <div className="card" aria-label="Weekly summary">
      <h2>Weekly check-in</h2>
      <div className="row">
        <select aria-label="Week" value={week} onChange={(e) => setWeek(Number(e.target.value))}>
          <option value={lastWeek}>Last week ({weekLabel(lastWeek)})</option>
          <option value={thisWeek}>This week so far ({weekLabel(thisWeek)})</option>
          <option value={addDays(lastWeek, -7)}>{weekLabel(addDays(lastWeek, -7))}</option>
          <option value={addDays(lastWeek, -14)}>{weekLabel(addDays(lastWeek, -14))}</option>
        </select>
        <button onClick={generate} disabled={busy || !settings.anthropicApiKey}>
          {busy ? 'Writing…' : summary ? 'Regenerate' : 'Write summary'}
        </button>
        {busy && (
          <button className="secondary" onClick={() => abortRef.current?.abort()}>
            Cancel
          </button>
        )}
      </div>
      {!settings.anthropicApiKey && (
        <p className="small">
          Add your Anthropic API key in <Link to="/settings">Settings</Link> to write summaries.
        </p>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {summary ? (
        <SummaryView s={summary} />
      ) : (
        !busy && <p className="small">No summary for this week yet.</p>
      )}
    </div>
  )
}

function SummaryView({ s }: { s: WeeklySummaryRecord }) {
  const section = (title: string, items: string[]) =>
    items.length > 0 && (
      <>
        <h3>{title}</h3>
        <ul className="summary-list">
          {items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      </>
    )
  return (
    <div>
      <p>
        <strong>{s.headline}</strong>
      </p>
      {section('Going well', s.wins)}
      {section('Watch', s.watchouts)}
      {section('Try next week', s.suggestions)}
      <p className="small">
        Written {new Date(s.createdAt).toLocaleString()} from your logged numbers · general
        wellness, not medical advice · {s.modelId}
      </p>
    </div>
  )
}
