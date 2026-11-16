import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/domain/defaults'

describe('DEFAULT_SETTINGS', () => {
  it('uses the approved dictation defaults', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      accent: 'en-US',
      rate: 0.8,
      repeats: 2,
      repeatGapSeconds: 1.5,
      writeSeconds: 5,
      order: 'sequential',
    })
  })
})
