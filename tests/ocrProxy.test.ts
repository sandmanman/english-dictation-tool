import { describe, expect, it } from 'vitest'
import {
  MAX_IMAGE_BYTES,
  mapDeepSeekError,
  validateOcrRequest,
} from '../server/ocrProxy'

const valid = {
  method: 'POST',
  origin: 'http://127.0.0.1:5174',
  clientHeader: 'english-dictation-tool',
  contentType: 'image/png',
  contentLength: 1024,
}

describe('validateOcrRequest', () => {
  it('accepts a same-machine image request', () => {
    expect(validateOcrRequest(valid)).toEqual({ ok: true })
  })

  it('rejects cross-site and unmarked requests', () => {
    expect(validateOcrRequest({ ...valid, origin: 'https://evil.example' }).ok).toBe(false)
    expect(validateOcrRequest({ ...valid, clientHeader: '' }).ok).toBe(false)
  })

  it('rejects unsupported or oversized files', () => {
    expect(validateOcrRequest({ ...valid, contentType: 'text/html' }).ok).toBe(false)
    expect(validateOcrRequest({ ...valid, contentLength: MAX_IMAGE_BYTES + 1 }).ok).toBe(false)
  })

  it('rejects non-POST requests', () => {
    expect(validateOcrRequest({ ...valid, method: 'GET' }).ok).toBe(false)
  })
})

describe('mapDeepSeekError', () => {
  it('maps balance and rate-limit errors to actionable messages', () => {
    expect(mapDeepSeekError(402, null).code).toBe('insufficient_balance')
    expect(mapDeepSeekError(429, null).code).toBe('too_many_requests')
  })

  it('keeps a safe upstream message when available', () => {
    const mapped = mapDeepSeekError(503, {
      error: { message: 'The OCR service is temporarily unavailable.' },
    })

    expect(mapped.status).toBe(503)
    expect(mapped.retryable).toBe(true)
    expect(mapped.message).toContain('DeepSeek')
  })
})
