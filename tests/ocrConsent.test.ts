import { describe, expect, it } from 'vitest'
import {
  grantDeepSeekUploadConsent,
  hasDeepSeekUploadConsent,
} from '../src/services/ocrConsent'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

describe('DeepSeek upload consent', () => {
  it('requires an explicit grant', () => {
    const storage = memoryStorage()
    expect(hasDeepSeekUploadConsent(storage)).toBe(false)
    grantDeepSeekUploadConsent(storage)
    expect(hasDeepSeekUploadConsent(storage)).toBe(true)
  })

  it('fails closed when browser storage is unavailable', () => {
    expect(hasDeepSeekUploadConsent(null)).toBe(false)
  })
})
