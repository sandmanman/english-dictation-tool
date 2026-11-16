import { defineConfig } from 'vitest/config'
import { loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createOcrProxyHandler } from './server/ocrProxy.ts'

type Next = (error?: unknown) => void

function createOcrProxyPlugin(apiKey: string | undefined): Plugin {
  const handleOcr = createOcrProxyHandler({ apiKey })
  const middleware = (req: IncomingMessage, res: ServerResponse, next: Next) => {
    if ((req.url ?? '').split('?', 1)[0] !== '/api/ocr') {
      next()
      return
    }
    void handleOcr(req, res).catch(() => {
      if (res.destroyed) return
      if (!res.headersSent) res.statusCode = 500
      res.end(JSON.stringify({
        error: {
          code: 'proxy_error',
          message: '本机 OCR 代理处理失败，请查看启动窗口日志',
          retryable: false,
        },
      }))
    })
  }

  return {
    name: 'deepseek-ocr-proxy',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiKey = env.DEEPSEEK_API_KEY?.trim() || process.env.DEEPSEEK_API_KEY?.trim()

  return {
    plugins: [vue(), createOcrProxyPlugin(apiKey)],
    test: {
      environment: 'node',
    },
  }
})
