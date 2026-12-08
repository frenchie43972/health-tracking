import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../../db/db'
import { routes } from '../../router'
import type { FoodEntry, FoodItem, Workout } from '../../schemas/records'
import { __reloadSettings, updateSettings } from '../../settings/store'
import type { AnalyzeWorkoutResult } from '../../workouts/analyzeWorkout'

const egg: FoodItem = {
  name: 'egg',
  quantity: 2,
  unit: 'large',
  grams: 100,
  kcal: 143,
  proteinG: 12.6,
  carbsG: 0.7,
  fatG: 9.5,
  fiberG: 0,
  sodiumMg: 142,
  source: 'usda',
  confidence: 'high',
  assumptions: [],
}

const reparsed: AnalyzeWorkoutResult = {
  modelId: 'claude-haiku-5-5',
  promptVersion: 'workout-v1',
  note: null,
  drafts: [
    {
      label: 'Easy run',
      activity: 'running',
      intensity: 'light',
      durationMin: 30,
      durationStated: true,
      exercises: [],
      assumptions: [],
    },
  ],
}

vi.mock('../log/foodService', () => ({ runAnalyzeFood: vi.fn() }))
vi.mock('../log/workoutService', () => ({ runAnalyzeWorkout: vi.fn(async () => reparsed) }))

function renderAt(path: string) {
  return render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

const now = Date.now()
const food: FoodEntry = {
  id: 'f1',
  timestamp: now - 3600e3,
  meal: 'breakfast',
  rawText: 'two eggs',
  items: [egg],
}
const workout: Workout = {
  id: 'w1',
  timestamp: now - 2 * 3600e3,
  rawText: 'ran 30 min',
  kind: 'cardio',
  activity: 'running',
  label: 'Run',
  durationMin: 30,
  durationStated: true,
  exercises: [],
  intensity: 'moderate',
  met: 8.3,
  kcalLow: 260,
  kcalHigh: 350,
  weightKg: 80,
  assumptions: [],
}

beforeEach(async () => {
  localStorage.clear()
  __reloadSettings()
  updateSettings({ anthropicApiKey: 'test-key-not-real' })
  await db.delete()
  await db.open()
  await db.foodEntries.add(food)
  await db.workouts.add(workout)
})
afterEach(() => vi.restoreAllMocks())

describe('History', () => {
  it('lists entries by day and edits a food entry in place', async () => {
    const user = userEvent.setup()
    renderAt('/history')
    expect(await screen.findByText(/two eggs/, {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText(/30 min · ≈ 260–350 kcal/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Edit two eggs' }))
    const kcal = screen.getByLabelText('egg kcal')
    await user.clear(kcal)
    await user.type(kcal, '150')
    await user.click(screen.getByRole('button', { name: 'Update entry' }))

    await waitFor(async () => expect((await db.foodEntries.get('f1'))!.items[0]!.kcal).toBe(150))
    expect(await db.foodEntries.count()).toBe(1)
    expect(await screen.findByRole('status')).toHaveTextContent('Entry updated.')
  })

  it('deletes only after confirmation', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    renderAt('/history')
    const del = await screen.findByRole('button', { name: 'Delete Run' }, { timeout: 5000 })
    await user.click(del)
    expect(await db.workouts.count()).toBe(1)
    await user.click(del)
    await waitFor(async () => expect(await db.workouts.count()).toBe(0))
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('re-parses a workout, recomputes the burn with the stored weight, and keeps the id', async () => {
    const user = userEvent.setup()
    renderAt('/history')
    await user.click(await screen.findByRole('button', { name: 'Re-parse Run' }, { timeout: 5000 }))
    const preview = await screen.findByLabelText('Preview')
    expect(within(preview).getByDisplayValue('Easy run')).toBeInTheDocument()
    await user.click(within(preview).getByRole('button', { name: 'Update workout' }))

    await waitFor(async () => expect((await db.workouts.get('w1'))?.label).toBe('Easy run'))
    const w = (await db.workouts.get('w1'))!
    expect(w).toMatchObject({
      rawText: 'ran 30 min',
      timestamp: workout.timestamp,
      intensity: 'light',
      weightKg: 80,
      modelId: 'claude-haiku-5-5',
      promptVersion: 'workout-v1',
    })
    expect(w.met).not.toBe(8.3)
    expect(await db.workouts.count()).toBe(1)
  })
})
