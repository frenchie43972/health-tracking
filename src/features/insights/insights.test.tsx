import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { startOfDay } from '../../calc/trends'
import { db } from '../../db/db'
import { routes } from '../../router'
import { __reloadSettings, updateSettings } from '../../settings/store'
import { runWeeklySummary } from './summaryService'
// Compile the lazy route (and Recharts) while the file loads, not inside a test's timeout.
import './InsightsPage'

vi.mock('./summaryService', () => ({
  runWeeklySummary: vi.fn(async (weekStart: number) => {
    await db.weeklySummaries.put({
      id: 's1',
      weekStart,
      createdAt: Date.now(),
      headline: 'A steady week.',
      wins: ['Protein on target 5 of 7 days'],
      watchouts: [],
      suggestions: ['Add one walk'],
      input: {},
      modelId: 'claude-sonnet-5-5',
      promptVersion: 'insights-v1',
    })
  }),
}))

function renderAt(path: string) {
  return render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

const item = (kcal: number, proteinG: number) => ({
  name: 'meal',
  quantity: 1,
  unit: 'serving',
  grams: 300,
  kcal,
  proteinG,
  carbsG: 0,
  fatG: 0,
  fiberG: 0,
  sodiumMg: 0,
  source: 'llm-estimate' as const,
  confidence: 'medium' as const,
  assumptions: [],
})

beforeEach(async () => {
  localStorage.clear()
  __reloadSettings()
  updateSettings({ anthropicApiKey: 'test-key-not-real' })
  await db.delete()
  await db.open()
  const today = startOfDay(Date.now()) + 12 * 3600e3
  await db.foodEntries.bulkAdd([
    { id: 'a', timestamp: today, meal: 'lunch', rawText: 'x', items: [item(2000, 120)] },
    { id: 'b', timestamp: today - 86400e3, meal: 'lunch', rawText: 'y', items: [item(2400, 140)] },
  ])
})

describe('Insights', { timeout: 15000 }, () => {
  it('averages logged days only', async () => {
    renderAt('/insights')
    expect(
      await screen.findByText('2 of 28 days logged', {}, { timeout: 10000 }),
    ).toBeInTheDocument()
    const tile = (label: string) => within(screen.getByText(label).closest('.stat') as HTMLElement)
    expect(tile('Avg calories').getByText('2200')).toBeInTheDocument()
    expect(tile('Avg protein').getByText('130')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Calories eaten chart' })).toBeInTheDocument()
  })

  it('writes a weekly summary on request and shows it', async () => {
    const user = userEvent.setup()
    renderAt('/insights')
    await user.click(
      await screen.findByRole('button', { name: 'Write summary' }, { timeout: 10000 }),
    )
    expect(await screen.findByText('A steady week.')).toBeInTheDocument()
    expect(screen.getByText('Add one walk')).toBeInTheDocument()
    expect(screen.getByText(/Written .* not medical advice/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled())
    expect(runWeeklySummary).toHaveBeenCalledTimes(1)
  })
})
