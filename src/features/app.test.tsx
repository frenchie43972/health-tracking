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
  it('shows the setup checklist on Today', async () => {
    renderAt('/')
    expect(await screen.findByText('Finish setup')).toBeInTheDocument()
    expect(screen.getByText(/Anthropic API key/)).toBeInTheDocument()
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

  it('saves profile and logs weight in imperial units', async () => {
    const user = userEvent.setup()
    renderAt('/settings')
    await user.type(await screen.findByLabelText('Feet', {}, { timeout: 5000 }), '5')
    await user.type(screen.getByLabelText('Inches'), '10')
    await user.type(screen.getByLabelText('Birth year'), '1985')
    await user.click(screen.getByRole('button', { name: 'Save profile' }))
    // The form remounts after a save (keyed on updatedAt), so query inside waitFor.
    await waitFor(() => expect(screen.getByText('Profile saved.')).toBeInTheDocument())
    expect((await db.profile.get('me'))?.heightCm).toBeCloseTo(177.8, 1)

    await user.type(screen.getByLabelText('Weight in lb'), '185')
    await user.click(screen.getByRole('button', { name: 'Log weight' }))
    expect(await screen.findByText('Weight logged.')).toBeInTheDocument()
    const w = await db.weighIns.toArray()
    expect(w[0]?.kg).toBeCloseTo(83.91, 2)
  })
})
