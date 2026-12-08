import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../../db/db'
import { routes } from '../../router'
import { __reloadSettings, updateSettings } from '../../settings/store'
import type { AnalyzeWorkoutResult } from '../../workouts/analyzeWorkout'

const result: AnalyzeWorkoutResult = {
  modelId: 'claude-haiku-5-5',
  promptVersion: 'workout-v1',
  note: null,
  drafts: [
    {
      label: 'Push day',
      activity: 'resistance',
      intensity: 'moderate',
      durationMin: 50,
      durationStated: true,
      exercises: [
        {
          name: 'Bench press',
          muscleGroups: ['chest'],
          sets: Array.from({ length: 4 }, () => ({ reps: 8, loadKg: 83.9 })),
        },
      ],
      assumptions: [],
    },
  ],
}

vi.mock('./workoutService', () => ({
  runAnalyzeWorkout: vi.fn(async () => result),
}))

function renderAt(path: string) {
  return render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

beforeEach(async () => {
  localStorage.clear()
  __reloadSettings()
  updateSettings({ anthropicApiKey: 'test-key-not-real' })
  await db.delete()
  await db.open()
})

describe('workout logging', () => {
  it('asks for weight, shows the burn range, saves, and shows it on Today', async () => {
    const user = userEvent.setup()
    const { unmount } = renderAt('/log')
    await user.click(await screen.findByRole('tab', { name: 'Workout' }, { timeout: 5000 }))
    await user.type(screen.getByLabelText('What did you do?'), 'push day')
    await user.click(screen.getByRole('button', { name: 'Analyze' }))

    expect(await screen.findByText('Check before saving')).toBeInTheDocument()
    expect(screen.getByText(/4×8 @ 185 lb/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save workout' })).toBeDisabled()

    // 176 lb = 79.83 kg; moderate lifting MET 5: 4 × 79.83 × 50/60 = 266 → 200–335 (±25%)
    await user.type(screen.getByLabelText('Your weight (lb)'), '176')
    await user.click(screen.getByRole('button', { name: 'Log weight' }))
    expect(await screen.findByText(/≈ 200–335 kcal burned \(MET 5/)).toBeInTheDocument()

    // vigorous: MET 6 → 5 × 79.83 × 50/60 = 332.6 → 250–415
    await user.selectOptions(screen.getByLabelText('Push day intensity'), 'vigorous')
    expect(screen.getByText(/≈ 250–415 kcal burned \(MET 6/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save workout' }))
    await waitFor(async () => expect(await db.workouts.count()).toBe(1))
    const [w] = await db.workouts.toArray()
    expect(w).toMatchObject({
      rawText: 'push day',
      kind: 'resistance',
      intensity: 'vigorous',
      met: 6,
      kcalLow: 250,
      kcalHigh: 415,
      modelId: 'claude-haiku-5-5',
      promptVersion: 'workout-v1',
    })
    expect(w!.weightKg).toBeCloseTo(79.83, 2)

    unmount()
    renderAt('/')
    expect(await screen.findByText('Workouts today')).toBeInTheDocument()
    expect(screen.getByLabelText('Net calories').textContent).toMatch(/250–415 kcal burned/)
  }, 15000)
})
