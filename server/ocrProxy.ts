import type { IncomingMessage, ServerResponse } from 'node:http'

export const MAX_IMAGE_BYTES = 30 * 1024 * 1024
export const OCR_CLIENT_HEADER = 'x-ocr-client'
export const OCR_CLIENT_VALUE = 'english-dictation-tool'

const OCR_ENDPOINT = 'https://api.deepseek.com/v1/tools/ocr'
const UPSTREAM_TIMEOUT_MS = 185_000
const IMAGE_EXTENSIONS = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/bmp', 'bmp'],
  ['image/tiff', 'tiff'],
])
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export interface OcrRequestMeta {
  method: string
  origin: string | null
  clientHeader: string
  contentType: string
  contentLength: number | null
}

export type OcrRequestValidation =
  | { ok: true }
  | { ok: false; status: number; code: string; message: string }

export interface OcrProxyError {
  status: number
  code: string
  message: string
  retryable: boolean
}

export interface OcrProxyOptions {
  apiKey?: string
  fetchImpl?: typeof fetch
  endpoint?: string
  timeoutMs?: number
}

function normalizeContentType(value: string): string {
  return value.split(';', 1)[0].trim().toLowerCase()
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(origin).hostname)
  } catch {
    return false
  }
}

export function validateOcrRequest(meta: OcrRequestMeta): OcrRequestValidation {
  if (meta.method.toUpperCase() !== 'POST') {
    return { ok: false, status: 405, code: 'method_not_allowed', message: '图片识别只接受 POST 请求' }
  }
  if (meta.clientHeader !== OCR_CLIENT_VALUE) {
    return { ok: false, status: 403, code: 'invalid_client', message: '请求来源不是英文默写工具' }
  }
  if (meta.origin && !isLoopbackOrigin(meta.origin)) {
    return { ok: false, status: 403, code: 'invalid_origin', message: '图片识别只允许本机页面访问' }
  }
  if (!IMAGE_EXTENSIONS.has(normalizeContentType(meta.contentType))) {
    return { ok: false, status: 415, code: 'unsupported_image', message: '仅支持 PNG、JPG、WebP、GIF、BMP 或 TIFF 图片' }
  }
  if (meta.contentLength !== null && meta.contentLength <= 0) {
    return { ok: false, status: 400, code: 'empty_image', message: '图片内容为空，请重新选择图片' }
  }
  if (meta.contentLength !== null && meta.contentLength > MAX_IMAGE_BYTES) {
    return { ok: false, status: 413, code: 'image_too_large', message: '图片不能超过 30 MB，请压缩或裁剪后重试' }
  }
  return { ok: true }
}

export function mapDeepSeekError(status: number, _payload: unknown): OcrProxyError {
  const mapped: Record<number, Omit<OcrProxyError, 'status'>> = {
    400: { code: 'invalid_request', message: 'DeepSeek 无法处理这张图片，请裁剪后重试', retryable: false },
    401: { code: 'invalid_api_key', message: 'DeepSeek API Key 无效，请检查本机配置', retryable: false },
    402: { code: 'insufficient_balance', message: 'DeepSeek 账户余额不足，请充值后重试', retryable: false },
    408: { code: 'upload_timeout', message: '图片上传超时，请检查网络后重试', retryable: true },
    413: { code: 'image_too_large', message: '图片超过 DeepSeek 限制，请压缩或裁剪后重试', retryable: false },
    429: { code: 'too_many_requests', message: 'DeepSeek 识别任务过多，请稍后重试', retryable: true },
    500: { code: 'upstream_error', message: 'DeepSeek 识别服务出错，请稍后重试', retryable: true },
    503: { code: 'service_unavailable', message: 'DeepSeek 服务繁忙，请稍后重试', retryable: true },
    504: { code: 'recognition_timeout', message: 'DeepSeek 识别超时，请缩小识别范围后重试', retryable: true },
  }
  const result = mapped[status] ?? {
    code: 'upstream_error',
    message: 'DeepSeek 识别失败，请稍后重试',
    retryable: status >= 500,
  }
  return { status, ...result }
}

class ImageTooLargeError extends Error {}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let tooLarge = false

    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > MAX_IMAGE_BYTES) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) reject(new ImageTooLargeError())
      else resolve(Buffer.concat(chunks))
    })
    req.on('error', reject)
  })
}

function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function errorPayload(error: Pick<OcrProxyError, 'code' | 'message' | 'retryable'>) {
  return {
    error: {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
    },
  }
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
): void {
  if (res.destroyed) return
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.end(JSON.stringify(payload))
}

function sendProxyError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  retryable = false,
): void {
  sendJson(res, status, errorPayload({ code, message, retryable }))
}

function requestMeta(req: IncomingMessage): OcrRequestMeta {
  const rawLength = req.headers['content-length']
  const contentLength = rawLength === undefined ? null : Number(rawLength)
  return {
    method: req.method ?? '',
    origin: typeof req.headers.origin === 'string' ? req.headers.origin : null,
    clientHeader: typeof req.headers[OCR_CLIENT_HEADER] === 'string'
      ? req.headers[OCR_CLIENT_HEADER]
      : '',
    contentType: typeof req.headers['content-type'] === 'string'
      ? req.headers['content-type']
      : '',
    contentLength: Number.isFinite(contentLength) ? contentLength : null,
  }
}

export function createOcrProxyHandler(options: OcrProxyOptions) {
  const fetchImpl = options.fetchImpl ?? fetch
  const endpoint = options.endpoint ?? OCR_ENDPOINT
  const timeoutMs = options.timeoutMs ?? UPSTREAM_TIMEOUT_MS

  return async function handleOcrProxy(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const validation = validateOcrRequest(requestMeta(req))
    if (!validation.ok) {
      sendProxyError(res, validation.status, validation.code, validation.message)
      return
    }

    const apiKey = options.apiKey?.trim()
    if (!apiKey) {
      sendProxyError(
        res,
        503,
        'missing_api_key',
        '未配置 DEEPSEEK_API_KEY，请在本机 .env 中设置后重启服务',
      )
      return
    }

    const contentType = normalizeContentType(String(req.headers['content-type'] ?? ''))
    let body: Buffer
    try {
      body = await readBody(req)
    } catch (error) {
      if (error instanceof ImageTooLargeError) {
        sendProxyError(res, 413, 'image_too_large', '图片不能超过 30 MB，请压缩或裁剪后重试')
        return
      }
      sendProxyError(res, 400, 'upload_failed', '图片上传失败，请重新选择图片')
      return
    }

    const extension = IMAGE_EXTENSIONS.get(contentType)
    if (!extension) {
      sendProxyError(res, 415, 'unsupported_image', '不支持这张图片的格式')
      return
    }

    const form = new FormData()
    form.append('purpose', 'text_recognition')
    form.append(
      'file',
      new Blob([new Uint8Array(body)], { type: contentType }),
      `dictation.${extension}`,
    )

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const abortOnClose = () => {
      if (!res.writableEnded) controller.abort()
    }
    res.once('close', abortOnClose)

    try {
      const upstream = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: controller.signal,
      })

      if (!upstream.ok) {
        const parsed = parseJsonText(await upstream.text())
        const mapped = mapDeepSeekError(upstream.status, parsed)
        sendProxyError(res, mapped.status, mapped.code, mapped.message, mapped.retryable)
        return
      }

      if (res.destroyed) return
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.flushHeaders()

      const upstreamText = await upstream.text()
      const parsed = parseJsonText(upstreamText)
      if (parsed === null) {
        res.end(JSON.stringify(errorPayload({
          code: 'invalid_upstream_response',
          message: 'DeepSeek 返回了无法解析的结果，请重试',
          retryable: true,
        })))
        return
      }
      res.end(JSON.stringify(parsed))
    } catch (error) {
      if (res.destroyed) return
      if (res.headersSent) {
        res.end(JSON.stringify(errorPayload({
          code: timedOut ? 'recognition_timeout' : 'network_error',
          message: timedOut
            ? 'DeepSeek 识别超时，请缩小识别范围后重试'
            : '本机代理无法连接 DeepSeek，请检查网络后重试',
          retryable: true,
        })))
        return
      }
      if (timedOut) {
        sendProxyError(res, 504, 'recognition_timeout', 'DeepSeek 识别超时，请缩小识别范围后重试', true)
      } else if (error instanceof Error && error.name === 'AbortError') {
        sendProxyError(res, 499, 'request_stopped', '已停止等待，DeepSeek 可能仍在处理并计费', true)
      } else {
        sendProxyError(res, 502, 'network_error', '本机代理无法连接 DeepSeek，请检查网络后重试', true)
      }
    } finally {
      clearTimeout(timer)
      res.off('close', abortOnClose)
    }
  }
}
