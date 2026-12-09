import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../../db/db'
import { saveProfile } from '../../db/profile'
import { routes } from '../../router'
import type { FoodEntry, FoodItem } from '../../schemas/records'
import { __reloadSettings, updateSettings } from '../../settings/store'

// Synthetic data only.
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

vi.mock('../log/foodService', () => ({
  runAnalyzeFood: vi.fn(async () => ({
    modelId: 'claude-sonnet-5-5',
    promptVersion: 'food-v2',
    note: null,
    items: [{ ...egg, grams: 150, kcal: 215, proteinG: 18.9 }],
  })),
}))

function renderAt(path: string) {
  return render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

const now = Date.now()
const food: FoodEntry = {
  id: 'f1',
  timestamp: now - 60_000,
  meal: 'breakfast',
  rawText: 'two eggs',
  items: [egg],
}
const photoEntry: FoodEntry = {
  id: 'f2',
  timestamp: now - 120_000,
  meal: 'lunch',
  rawText: '',
  inputKind: 'photo',
  items: [{ ...egg, name: 'rice, white, cooked', proteinG: 4, kcal: 200 }],
}

beforeEach(async () => {
  localStorage.clear()
  __reloadSettings()
  updateSettings({ anthropicApiKey: 'test-key-not-real' })
  await db.delete()
  await db.open()
  await db.foodEntries.bulkAdd([food, photoEntry])
  await saveProfile({ goals: { dailyProteinG: 15 } })
})
afterEach(() => vi.restoreAllMocks())

describe('History', () => {
  it('summarizes protein and calories and lists entries', async () => {
    renderAt('/history')
    expect(await screen.findByText('two eggs', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText(/📷 rice/)).toBeInTheDocument()
    // Today: 12.6 + 4 = 16.6 g protein → one logged day, at or above the 15 g target.
    expect(screen.getByLabelText('Last 7 days')).toHaveTextContent(/Avg protein17/)
    expect(screen.getByLabelText('Last 7 days')).toHaveTextContent(/1of 1 days/)
    expect(screen.getByRole('img', { name: 'Protein per day, last 7 days' })).toBeInTheDocument()
    // No re-parse for a photo entry (the photo isn't stored).
    expect(screen.queryByRole('button', { name: 'Re-parse 📷 rice' })).toBeNull()
  })

  it('edits an entry in place', async () => {
    const user = userEvent.setup()
    renderAt('/history')
    await user.click(
      await screen.findByRole('button', { name: 'Edit two eggs' }, { timeout: 5000 }),
    )
    const kcal = screen.getByLabelText('egg kcal')
    await user.clear(kcal)
    await user.type(kcal, '150')
    await user.click(screen.getByRole('button', { name: 'Update entry' }))
    await waitFor(async () => expect((await db.foodEntries.get('f1'))!.items[0]!.kcal).toBe(150))
    expect(await screen.findByText('Entry updated.')).toBeInTheDocument()
  })

  it('re-parses a text entry and records the new model and version', async () => {
    const user = userEvent.setup()
    renderAt('/history')
    await user.click(
      await screen.findByRole('button', { name: 'Re-parse two eggs' }, { timeout: 5000 }),
    )
    await user.click(await screen.findByRole('button', { name: 'Update entry' }))
    await waitFor(async () =>
      expect(await db.foodEntries.get('f1')).toMatchObject({
        rawText: 'two eggs',
        modelId: 'claude-sonnet-5-5',
        promptVersion: 'food-v2',
        items: [{ grams: 150, proteinG: 18.9 }],
      }),
    )
  })

  it('deletes only after confirmation', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    renderAt('/history')
    const del = await screen.findByRole('button', { name: 'Delete two eggs' }, { timeout: 5000 })
    await user.click(del)
    expect(await db.foodEntries.count()).toBe(2)
    await user.click(del)
    await waitFor(async () => expect(await db.foodEntries.count()).toBe(1))
    expect(confirm).toHaveBeenCalledTimes(2)
  })
})
