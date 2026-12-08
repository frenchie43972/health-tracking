import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolOutcome } from '../../ai/chat/tools'
import { db } from '../../db/db'
import { routes } from '../../router'
import { __reloadSettings, updateSettings } from '../../settings/store'
import { askChat } from './chatService'

vi.mock('./chatService', () => ({
  askChat: vi.fn(async (_h: unknown, q: string, onToolCall: (c: ToolOutcome) => void) => {
    onToolCall({
      name: 'get_nutrition_summary',
      label: 'Nutrition summary',
      input: { start: '2026-11-01', end: '2026-11-30', days_filter: 'resistance_days' },
      range: { start: '2026-11-01', end: '2026-11-30' },
      content: '{}',
      isError: false,
    })
    return {
      messages: [
        { role: 'user', content: q },
        { role: 'assistant', content: 'About 150 g a day.' },
      ],
      answer: 'Nov 1–30: about 150 g protein a day on lifting days (12 of 13 days logged).',
      toolCalls: [],
      model: 'claude-sonnet-5-5',
      hitStepLimit: false,
    }
  }),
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

describe('Chat', () => {
  it('asks, shows the lookups with their date ranges, and keeps history for follow-ups', async () => {
    const user = userEvent.setup()
    renderAt('/chat')
    const box = await screen.findByLabelText('Your question', {}, { timeout: 10000 })
    await user.type(box, 'Protein on lifting days in November?{Enter}')

    expect(await screen.findByText(/about 150 g protein a day on lifting days/)).toBeInTheDocument()
    expect(screen.getByLabelText('Lookups')).toHaveTextContent(
      /Nutrition summary.*Nov 1, 2026 – Nov 30, 2026 · lifting days/,
    )

    await user.type(screen.getByLabelText('Your question'), 'And in October?{Enter}')
    await screen.findAllByText(/about 150 g protein/)
    const calls = vi.mocked(askChat).mock.calls
    expect(calls[1]![0]).toHaveLength(2) // the first exchange is passed back as context
    expect(calls[1]![1]).toBe('And in October?')
  }, 15000)

  it('asks for a key when none is set', async () => {
    updateSettings({ anthropicApiKey: '' })
    renderAt('/chat')
    expect(await screen.findByText(/to use chat/, {}, { timeout: 10000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled()
  })
})
