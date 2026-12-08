import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../../db/db'
import type { ScanResult } from '../../import/appleHealth'
import { AppleHealthScanner } from '../../import/appleHealth/scanner'
import { ImportSection } from './ImportSection'

// The file reader streams real files (covered in read.test.ts); here it returns the fixture.
const scan = vi.hoisted(() => ({ fn: null as null | (() => Promise<ScanResult>) }))
vi.mock('../../import/appleHealth', async (orig) => ({
  ...(await orig<typeof import('../../import/appleHealth')>()),
  readAppleHealthExport: () => scan.fn!(),
}))

function fixture(): ScanResult {
  const r: ScanResult = { weighIns: [], workouts: [] }
  const s = new AppleHealthScanner({
    weighIn: (w) => r.weighIns.push(w),
    workout: (w) => r.workouts.push(w),
  })
  s.push(readFileSync('tests/fixtures/apple-health-export.xml', 'utf8'))
  s.end()
  return r
}

beforeEach(async () => {
  localStorage.clear()
  await db.delete()
  await db.open()
  scan.fn = async () => fixture()
})

describe('Apple Health import', () => {
  it('previews, imports on confirm, then undoes', async () => {
    const user = userEvent.setup()
    render(<ImportSection />)
    await user.upload(screen.getByTestId('apple-health-file'), new File(['x'], 'export.zip'))

    const dialog = await screen.findByRole('dialog', { name: 'Confirm Apple Health import' })
    expect(dialog).toHaveTextContent('2 new weigh-ins')
    expect(dialog).toHaveTextContent('(skipped: 1 duplicate)')
    expect(dialog).toHaveTextContent(/4 new workouts: .*Running 1/)
    expect(await db.workouts.count()).toBe(0) // nothing written before confirming

    await user.click(within(dialog).getByRole('button', { name: 'Import' }))
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Imported 2 weigh-ins and 4 workouts.'),
    )
    expect(await db.workouts.count()).toBe(4)

    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Import undone.'))
    expect(await db.workouts.count()).toBe(0)
    expect(await db.weighIns.count()).toBe(0)
  })

  it('shows read errors', async () => {
    scan.fn = async () => {
      throw new Error("This doesn't look like an Apple Health export.")
    }
    const user = userEvent.setup()
    render(<ImportSection />)
    await user.upload(screen.getByTestId('apple-health-file'), new File(['x'], 'notes.xml'))
    expect(await screen.findByRole('status')).toHaveTextContent(/doesn't look like/)
  })
})
