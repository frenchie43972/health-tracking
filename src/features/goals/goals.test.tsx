import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../db/db'
import { getProfile, saveProfile } from '../../db/profile'
import { routes } from '../../router'
import { __reloadSettings } from '../../settings/store'

function renderAt(path: string) {
  return render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

beforeEach(async () => {
  localStorage.clear()
  __reloadSettings()
  await db.delete()
  await db.open()
})

describe('Goals', () => {
  it('suggests a calorie target from the pace and saves goals in metric storage', async () => {
    const user = userEvent.setup()
    // Male, 180 cm, 36 y, 80 kg, moderate: BMR 1750, maintenance 2713.
    await saveProfile({
      heightCm: 180,
      birthYear: new Date().getFullYear() - 36,
      sex: 'male',
      activityLevel: 'moderate',
      unitSystem: 'imperial',
    })
    await db.weighIns.add({ id: 'k', timestamp: Date.now() - 3600e3, kg: 80, source: 'manual' })
    renderAt('/goals')

    const pace = await screen.findByLabelText('Weight goal pace', {}, { timeout: 10000 })
    // 1 lb/week = 0.4536 kg → −499 kcal/day
    await user.selectOptions(pace, screen.getByRole('option', { name: 'Lose 1 lb/week' }))
    expect(screen.getByLabelText('Calorie suggestion')).toHaveTextContent(
      /~2210 kcal\/day \(maintenance ~2713 − 499 kcal\/day\)/,
    )
    expect(screen.getByText(/roughly 112–160 g of protein a day/)).toBeInTheDocument()
    // 2 lb/week (0.91 kg) is over 1% of 80 kg a week: offered but disabled.
    expect(
      screen.getByRole('option', { name: 'Lose 2 lb/week (faster than recommended)' }),
    ).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Use 2210' }))
    await user.type(screen.getByLabelText('Daily protein target (g)'), '150')
    await user.type(screen.getByLabelText('Workouts per week'), '4')
    await user.type(screen.getByLabelText('Target weight (lb)'), '165')
    await user.click(screen.getByRole('button', { name: 'Save goals' }))

    await waitFor(async () =>
      expect((await getProfile()).goals).toEqual({
        dailyKcal: 2210,
        dailyProteinG: 150,
        workoutsPerWeek: 4,
        targetWeightKg: 74.84,
        weeklyChangeKg: -0.4536,
      }),
    )
    const weight = await screen.findByLabelText('Weight goal', {}, { timeout: 5000 })
    expect(weight).toHaveTextContent(/176.4 lb/) // latest weigh-in (no 7-day average needed)
    expect(weight).toHaveTextContent(/11.4 lb to lose/)
    expect(screen.getByLabelText('Workouts goal')).toHaveTextContent(/0\s*\/ 4 this week/)
  }, 20000)

  it('shows nudges on Today and hides a dismissed one until tomorrow', async () => {
    const user = userEvent.setup()
    await saveProfile({ goals: { workoutsPerWeek: 1 } })
    await db.workouts.add({
      id: 'w',
      timestamp: Date.now() - 60_000,
      rawText: 'x',
      kind: 'resistance',
      durationMin: 30,
      exercises: [],
      intensity: 'moderate',
      met: 5,
      kcalLow: 100,
      kcalHigh: 150,
      assumptions: [],
    })
    const { unmount } = renderAt('/')
    const coaching = await screen.findByLabelText('Coaching', {}, { timeout: 10000 })
    expect(within(coaching).getByText('Weekly workout goal reached: 1 of 1.')).toBeInTheDocument()

    await user.click(within(coaching).getByRole('button', { name: /Dismiss: Weekly workout/ }))
    await waitFor(() => expect(screen.queryByLabelText('Coaching')).not.toBeInTheDocument())
    unmount()

    renderAt('/')
    await screen.findByRole('heading', { name: 'Today' })
    expect(screen.queryByText('Weekly workout goal reached: 1 of 1.')).not.toBeInTheDocument()
  }, 20000)

  it('warns about a target below BMI 18.5 and snaps a metric pace to imperial options', async () => {
    await saveProfile({
      heightCm: 180,
      unitSystem: 'imperial',
      goals: { weeklyChangeKg: -0.5 }, // saved while in metric
    })
    renderAt('/goals')
    const pace = (await screen.findByLabelText(
      'Weight goal pace',
      {},
      { timeout: 10000 },
    )) as HTMLSelectElement
    expect(pace.selectedOptions[0]!.textContent).toBe('Lose 1 lb/week') // nearest to 0.5 kg
    await userEvent.setup().type(screen.getByLabelText('Target weight (lb)'), '125') // BMI 17.5
    expect(screen.getByText(/below a BMI of 18.5/)).toBeInTheDocument()
  }, 20000)
})
