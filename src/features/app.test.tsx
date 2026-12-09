import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { routes } from '../router'
import { __reloadSettings, getSettings } from '../settings/store'
import { db } from '../db/db'

function renderAt(path: string) {
  const r = createMemoryRouter(routes, { initialEntries: [path] })
  return render(<RouterProvider router={r} />)
}

beforeEach(async () => {
  localStorage.clear()
  __reloadSettings()
  await db.delete()
  await db.open()
})

describe('app shell', () => {
  it('shows setup on Today until an API key is added', async () => {
    renderAt('/')
    expect(await screen.findByText('Finish setup')).toBeInTheDocument()
    expect(screen.getByText(/Anthropic API key/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Log a meal/ })).toHaveAttribute('href', '/log')
  })

  it('has only the food-focused pages in the nav', async () => {
    renderAt('/')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(nav).toHaveTextContent('Today')
    expect(nav).toHaveTextContent('Log food')
    expect(nav).toHaveTextContent('History')
    expect(nav).toHaveTextContent('Settings')
    expect(nav).not.toHaveTextContent(/Workout|Insights|Chat|Goals/)
  })

  it('saves an API key from Settings to localStorage only', async () => {
    const user = userEvent.setup()
    renderAt('/settings')
    await user.type(
      await screen.findByLabelText('Anthropic API key', {}, { timeout: 5000 }),
      'test-key-not-real',
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(getSettings().anthropicApiKey).toBe('test-key-not-real')
    expect(localStorage.getItem('ht.settings.v1')).toContain('test-key-not-real')
  })

  it('saves daily targets and shows progress rings on Today', async () => {
    const user = userEvent.setup()
    const { unmount } = renderAt('/settings')
    await user.type(await screen.findByLabelText('Protein (g)', {}, { timeout: 5000 }), '150')
    await user.type(screen.getByLabelText('Calories (kcal)'), '2200')
    await user.click(screen.getByRole('button', { name: 'Save targets' }))
    // The form remounts after a save (keyed on updatedAt), so query inside waitFor.
    await waitFor(() => expect(screen.getByText('Targets saved.')).toBeInTheDocument())
    expect((await db.profile.get('me'))?.goals).toEqual({ dailyProteinG: 150, dailyKcal: 2200 })
    unmount()

    renderAt('/')
    expect(
      await screen.findByRole('img', { name: 'Protein: 0 g of 150 g. 150 g to go' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Calories: 0 kcal of 2200 kcal/ })).toBeInTheDocument()
  })

  it('rejects nonsense targets', async () => {
    const user = userEvent.setup()
    renderAt('/settings')
    await user.type(await screen.findByLabelText('Protein (g)', {}, { timeout: 5000 }), 'lots')
    await user.click(screen.getByRole('button', { name: 'Save targets' }))
    expect(await screen.findByText(/Enter whole numbers/)).toBeInTheDocument()
  })
})
