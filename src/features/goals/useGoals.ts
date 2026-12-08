import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { goalProgress } from '../../calc/goals'
import { addDays, dayKey, startOfWeek } from '../../calc/trends'
import { nudges } from '../../coaching/nudges'
import { db } from '../../db/db'
import { getProfile } from '../../db/profile'

/** Current time, refreshed every few minutes and when the tab comes back into view. */
export function useNow(intervalMs = 5 * 60_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = setInterval(tick, intervalMs)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [intervalMs])
  return now
}

const DISMISSED_KEY = 'health.dismissedNudges'

function readDismissed(day: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? 'null') as {
      day: string
      ids: string[]
    } | null
    return v?.day === day && Array.isArray(v.ids) ? v.ids : []
  } catch {
    return []
  }
}

/** Goal progress and today's nudges (minus any dismissed today). */
export function useGoals() {
  const now = useNow()
  const profile = useLiveQuery(() => getProfile(), [])
  // The current week plus the 4 before it (for recent-weeks counts).
  const since = addDays(startOfWeek(now), -28)
  const food = useLiveQuery(
    () => db.foodEntries.where('timestamp').aboveOrEqual(since).toArray(),
    [since],
  )
  const workouts = useLiveQuery(
    () => db.workouts.where('timestamp').aboveOrEqual(since).toArray(),
    [since],
  )
  const weighIns = useLiveQuery(() => db.weighIns.toArray(), [])
  const day = dayKey(now)
  // Bumped on dismiss; the day change re-reads storage on its own.
  const [version, setVersion] = useState(0)
  const dismissed = useMemo(() => readDismissed(day), [day, version]) // eslint-disable-line react-hooks/exhaustive-deps

  const progress = useMemo(
    () =>
      profile && food && workouts && weighIns
        ? goalProgress(
            now,
            profile.goals,
            { food, workouts, weighIns },
            { heightCm: profile.heightCm },
          )
        : undefined,
    [now, profile, food, workouts, weighIns],
  )
  const units = profile?.unitSystem ?? 'imperial'
  const list = useMemo(
    () => (progress ? nudges(progress, units, now).filter((n) => !dismissed.includes(n.id)) : []),
    [progress, units, now, dismissed],
  )
  const dismiss = useCallback(
    (id: string) => {
      const ids = [...readDismissed(day), id]
      localStorage.setItem(DISMISSED_KEY, JSON.stringify({ day, ids }))
      setVersion((v) => v + 1)
    },
    [day],
  )
  return { profile, progress, nudges: list, dismiss, units, now }
}
