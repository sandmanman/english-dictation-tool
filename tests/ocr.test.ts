import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanOcrText,
  parseDeepSeekOcrPayload,
  recognizeEnglishImage,
} from '../src/services/ocr'

describe('cleanOcrText', () => {
  it('removes ref and box tokens but keeps visible words', () => {
    const raw = '<｜ref｜>cloud<｜/ref｜><｜box｜>[[10, 20, 30, 40]]<｜/box｜>\n  rain  '
    expect(cleanOcrText(raw)).toBe('cloud\nrain')
  })

  it('removes ASCII token variants and blank lines', () => {
    expect(cleanOcrText('<|ref|>sea<|/ref|>\n\n   \nwater')).toBe('sea\nwater')
  })
})

describe('parseDeepSeekOcrPayload', () => {
  it('sorts pages, joins text and reports truncation', () => {
    const result = parseDeepSeekOcrPayload({
      pages: [
        { index: 1, text: 'second', finish_reason: 'length' },
        { index: 0, text: ' first ', finish_reason: 'stop' },
      ],
    })
    expect(result).toMatchObject({
      text: 'first\nsecond',
      rawText: ' first \nsecond',
      pageCount: 2,
      truncated: true,
    })
  })

  it('rejects an empty result', () => {
    expect(() => parseDeepSeekOcrPayload({ pages: [] })).toThrow('没有识别到英文文字')
  })

  it('surfaces an upstream error object', () => {
    expect(() => parseDeepSeekOcrPayload({
      error: { message: 'DeepSeek 识别服务繁忙' },
    })).toThrow('DeepSeek 识别服务繁忙')
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('recognizeEnglishImage', () => {
  it('posts the image and reports both stages', async () => {
    const stages: string[] = []
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      pages: [{ index: 0, text: 'apple', finish_reason: 'stop' }],
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await recognizeEnglishImage(new Blob(['img'], { type: 'image/png' }), {
      onStage: (stage) => stages.push(stage),
    })

    expect(result.text).toBe('apple')
    expect(stages).toEqual(['uploading', 'recognizing'])
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(new Headers(init.headers).get('x-ocr-client')).toBe('english-dictation-tool')
    expect(init.body).toBeInstanceOf(Blob)
  })

  it('maps a proxy error response to its Chinese message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      error: { message: 'DeepSeek 账户余额不足，请充值后重试' },
    }), { status: 402 })))

    await expect(recognizeEnglishImage(
      new Blob(['img'], { type: 'image/png' }),
      {},
    )).rejects.toThrow('余额不足')
  })

  it('preserves abort semantics', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn(async () => {
      controller.abort()
      throw new DOMException('aborted', 'AbortError')
    }))

    await expect(recognizeEnglishImage(
      new Blob(['img'], { type: 'image/png' }),
      { signal: controller.signal },
    )).rejects.toMatchObject({ name: 'AbortError' })
  })
})
