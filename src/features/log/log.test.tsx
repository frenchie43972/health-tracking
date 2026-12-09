import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../../router'
import { db } from '../../db/db'
import { __reloadSettings, updateSettings } from '../../settings/store'
import type { AnalyzeFoodResult } from '../../nutrition/analyzeFood'

const result: AnalyzeFoodResult = {
  modelId: 'claude-sonnet-5-5',
  promptVersion: 'food-v1',
  note: null,
  items: [
    {
      name: 'chicken breast, grilled',
      quantity: 6,
      unit: 'oz',
      grams: 170,
      kcal: 281,
      proteinG: 52.7,
      carbsG: 0,
      fatG: 6.1,
      fiberG: 0,
      sodiumMg: 126,
      source: 'usda',
      fdcId: 171477,
      fdcDescription: 'Chicken, broilers or fryers, breast, meat only, cooked, roasted',
      confidence: 'high',
      assumptions: ['Cooked weight'],
    },
  ],
}

vi.mock('./foodService', () => ({
  runAnalyzeFood: vi.fn(async () => result),
}))
// jsdom has no image decoding; the real downscaler is exercised in the browser.
vi.mock('./photo', () => ({
  PhotoError: class extends Error {},
  preparePhoto: vi.fn(async () => ({
    mediaType: 'image/jpeg',
    base64: 'AAAA',
    previewUrl: 'data:image/jpeg;base64,AAAA',
  })),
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

describe('food logging', () => {
  it('analyzes, lets me edit grams, saves, and shows totals on Today', async () => {
    const user = userEvent.setup()
    const { unmount } = renderAt('/log')
    await user.type(
      await screen.findByLabelText('What did you eat?', {}, { timeout: 5000 }),
      '6 oz grilled chicken',
    )
    await user.click(screen.getByRole('button', { name: 'Analyze' }))

    expect(await screen.findByText('Check before saving')).toBeInTheDocument()
    expect(screen.getByText('USDA')).toBeInTheDocument()
    expect(screen.getByText(/cooked, roasted/)).toBeInTheDocument()

    // Roughly halve the portion (86 g avoids an x.5 rounding boundary).
    // Nutrients rescale from USDA density.
    const grams = screen.getByLabelText('chicken breast, grilled grams')
    await user.clear(grams)
    await user.type(grams, '86')
    expect(screen.getByText(/Total:/).closest('p')!.textContent).toMatch(
      /142 kcal · 26\.7 g protein/,
    )

    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    await waitFor(async () => expect(await db.foodEntries.count()).toBe(1))
    const [entry] = await db.foodEntries.toArray()
    expect(entry).toMatchObject({ rawText: '6 oz grilled chicken', modelId: 'claude-sonnet-5-5' })
    expect(entry!.items[0]).toMatchObject({ grams: 86, kcal: 142, source: 'usda' })

    unmount()
    renderAt('/')
    expect(await screen.findByRole('img', { name: /Protein: 27 g/ })).toBeInTheDocument()
    expect(screen.getAllByText(/142/).length).toBeGreaterThan(0)
  }, 15000) // full UI flow; slow under parallel load on first lazy-route compile

  it('saves a favorite and adds it without calling the AI', async () => {
    const user = userEvent.setup()
    const { runAnalyzeFood } = await import('./foodService')
    renderAt('/log')
    await user.type(
      await screen.findByLabelText('What did you eat?', {}, { timeout: 5000 }),
      'chicken',
    )
    await user.click(screen.getByRole('button', { name: 'Analyze' }))
    await user.click(await screen.findByRole('button', { name: 'Save as favorite' }))
    const name = screen.getByLabelText('Favorite name')
    await user.clear(name)
    await user.type(name, 'Chicken lunch')
    await user.click(screen.getByRole('button', { name: 'Save favorite' }))
    await user.click(screen.getByRole('button', { name: 'Discard' }))

    vi.mocked(runAnalyzeFood).mockClear()
    await user.click(await screen.findByRole('button', { name: '+ Chicken lunch' }))
    expect(await screen.findByText('Favorite')).toBeInTheDocument()
    expect(runAnalyzeFood).not.toHaveBeenCalled()
  })

  it('analyzes a photo with an optional caption and saves what the AI saw', async () => {
    const { runAnalyzeFood } = await import('./foodService')
    const user = userEvent.setup()
    renderAt('/log')
    await user.upload(
      await screen.findByTestId('food-photo', {}, { timeout: 5000 }),
      new File(['x'], 'meal.jpg', { type: 'image/jpeg' }),
    )
    expect(await screen.findByAltText('Meal photo to analyze')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Anything to add? (optional)'), 'no oil')
    await user.click(screen.getByRole('button', { name: 'Analyze' }))
    expect(vi.mocked(runAnalyzeFood)).toHaveBeenLastCalledWith(
      { image: { mediaType: 'image/jpeg', base64: 'AAAA' }, caption: 'no oil' },
      expect.anything(),
    )
    await user.click(await screen.findByRole('button', { name: 'Save entry' }))
    await waitFor(async () => expect(await db.foodEntries.count()).toBe(1))
    const [entry] = await db.foodEntries.toArray()
    expect(entry).toMatchObject({ rawText: 'no oil', inputKind: 'photo' })
    expect(screen.queryByAltText('Meal photo to analyze')).toBeNull()
  })
})
