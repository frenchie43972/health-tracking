import { describe, expect, it } from 'vitest'
import { foodEntryLabel } from '../../schemas/records'
import { targetSize } from './photo'

describe('targetSize', () => {
  it('caps both the long edge and total pixels, keeping the aspect ratio', () => {
    const { w, h } = targetSize(4032, 3024) // 12 MP phone photo
    expect(w * h).toBeLessThanOrEqual(1_150_000)
    expect(Math.max(w, h)).toBeLessThanOrEqual(1568)
    expect(w / h).toBeCloseTo(4 / 3, 2)
    expect(targetSize(8000, 1000).w).toBe(1568) // long panorama: edge limit wins
    expect(targetSize(640, 480)).toEqual({ w: 640, h: 480 }) // never upscaled
  })
})

describe('foodEntryLabel', () => {
  const item = { name: 'rice, white, cooked' } as never
  it('labels photo entries by their items and caption', () => {
    expect(foodEntryLabel({ rawText: 'half eaten', items: [item], inputKind: 'photo' })).toBe(
      '📷 rice (half eaten)',
    )
    expect(foodEntryLabel({ rawText: '', items: [], inputKind: 'photo' })).toBe('📷 Meal photo')
    expect(foodEntryLabel({ rawText: '1 cup rice', items: [item] })).toBe('1 cup rice')
  })
})
