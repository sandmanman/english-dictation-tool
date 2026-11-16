export type OcrStage = 'uploading' | 'recognizing'

export interface OcrResult {
  text: string
  rawText: string
  pageCount: number
  truncated: boolean
}

export interface RecognizeOcrOptions {
  onStage?: (stage: OcrStage) => void
  signal?: AbortSignal
}

interface DeepSeekOcrPage {
  index: number
  text: string
  finishReason: string
}

const BOX_TOKEN = /<[|｜]\s*box\s*[|｜]>\s*\[\[[\d\s,.-]+\]\]\s*<[|｜]\s*\/\s*box\s*[|｜]>/gi
const REF_TOKEN = /<[|｜]\s*\/?\s*ref\s*[|｜]>/gi

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object'
    ? value as Record<string, unknown>
    : null
}

function payloadMessage(payload: unknown): string | null {
  const object = objectValue(payload)
  const error = objectValue(object?.error)
  return typeof error?.message === 'string' && error.message.trim()
    ? error.message.trim()
    : null
}

export function cleanOcrText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(BOX_TOKEN, '')
    .replace(REF_TOKEN, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
}

function readPages(payload: unknown): DeepSeekOcrPage[] {
  const object = objectValue(payload)
  const pages = object?.pages
  if (!Array.isArray(pages)) {
    throw new Error(payloadMessage(payload) ?? 'OCR 服务返回了无法读取的结果，请重试')
  }

  return pages.map((page, fallbackIndex) => {
    const value = objectValue(page)
    if (typeof value?.text !== 'string') {
      throw new Error('OCR 服务返回了无法读取的页面内容，请重试')
    }
    return {
      index: typeof value.index === 'number' ? value.index : fallbackIndex,
      text: value.text,
      finishReason: typeof value.finish_reason === 'string' ? value.finish_reason : '',
    }
  }).sort((left, right) => left.index - right.index)
}

export function parseDeepSeekOcrPayload(payload: unknown): OcrResult {
  const pages = readPages(payload)
  const rawText = pages.map((page) => page.text).join('\n')
  const text = pages
    .map((page) => cleanOcrText(page.text))
    .filter(Boolean)
    .join('\n')
  if (!text) {
    throw new Error('没有识别到英文文字，请调整图片方向或裁剪范围后重试')
  }
  return {
    text,
    rawText,
    pageCount: pages.length,
    truncated: pages.some((page) => page.finishReason === 'length'),
  }
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null
    && (error as { name?: unknown }).name === 'AbortError'
}

async function readResponseJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch (error) {
    if (isAbortError(error)) throw error
    throw new Error('OCR 服务返回了无法解析的结果，请重试')
  }
}

export async function recognizeEnglishImage(
  image: Blob,
  options: RecognizeOcrOptions = {},
): Promise<OcrResult> {
  options.onStage?.('uploading')

  let response: Response
  try {
    response = await fetch('/api/ocr', {
      method: 'POST',
      headers: {
        'Content-Type': image.type || 'image/png',
        'X-OCR-Client': 'english-dictation-tool',
      },
      body: image,
      signal: options.signal,
    })
  } catch (error) {
    if (isAbortError(error)) throw error
    throw new Error('无法连接本机 OCR 服务，请确认开发服务已启动后重试')
  }

  const payload = await readResponseJson(response)
  if (!response.ok) {
    throw new Error(payloadMessage(payload) ?? `图片识别失败，请稍后重试（HTTP ${response.status}）`)
  }
  options.onStage?.('recognizing')
  return parseDeepSeekOcrPayload(payload)
}
