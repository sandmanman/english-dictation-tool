# DeepSeek OCR 替换实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 将现有 Tesseract.js 图片识别替换为 DeepSeek 专用 OCR，并通过本机 Vite 服务代理保护 API Key。

**Architecture:** 浏览器把旋转/裁剪后的图片以原始二进制 POST 到 `/api/ocr`；Vite 开发与预览服务内的 Node 代理校验请求、追加 `file` 和 `purpose=text_recognition` 后转发到 DeepSeek。前端解析分页结果、清理特殊标记并维护真实状态，不显示置信度或伪造百分比。

**Tech Stack:** Vue 3、TypeScript、Vite 8、Vitest 4、Node 内置 `http` / `fetch` / `FormData` / `Blob`。

**Spec:** `D:\workspace\english-dictation-tool-plan.md`

## Global Constraints

- OCR 唯一接口为 `POST https://api.deepseek.com/v1/tools/ocr`，`purpose` 固定为 `text_recognition`。
- `DEEPSEEK_API_KEY` 只从服务端环境读取，禁止使用 `VITE_` 前缀，禁止写入前端、JSON、备份或日志。
- 浏览器上传上限沿用 30 MB，代理再次校验，禁止成为任意文件上传或任意 URL 转发入口。
- 不展示 OCR 置信度，不使用假进度；停止等待不等于取消云端识别。
- 新资料来源为 `deepseek-ocr`；既有 `local-ocr` 资料继续可读、可筛选、可默写。
- 保留原始 OCR 输出用于校对查看，正式题目使用清理后的文本。
- `D:\workspace` 不是 Git 仓库，不创建提交；每个任务以测试或构建验证收口。
- 前端命令使用 Node `v25.7.0`。

---

### Task 1: 本机 OCR 代理与请求防护

**Files:**
- Create: `server/ocrProxy.ts`
- Create: `tests/ocrProxy.test.ts`
- Create: `.env.example`
- Create: `.gitignore`
- Modify: `vite.config.ts`
- Modify: `tsconfig.node.json`

**Interfaces:**
- Consumes: Node `IncomingMessage`、`ServerResponse`、全局 `fetch`、`FormData`、`Blob`。
- Produces:
  - `MAX_IMAGE_BYTES = 30 * 1024 * 1024`
  - `validateOcrRequest(meta): OcrRequestValidation`
  - `mapDeepSeekError(status, payload): OcrProxyError`
  - `createOcrProxyHandler(options): (req, res) => Promise<void>`
  - `/api/ocr` 成功时返回 DeepSeek 的 `pages` / `usage`，应用错误时返回 `{ error: { code, message, retryable } }`。

- [x] **Step 1: 写代理单元测试**

```ts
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
})

describe('mapDeepSeekError', () => {
  it('maps balance and rate-limit errors to actionable messages', () => {
    expect(mapDeepSeekError(402, null).code).toBe('insufficient_balance')
    expect(mapDeepSeekError(429, null).code).toBe('too_many_requests')
  })
})
```

- [x] **Step 2: 运行测试确认失败**

Run: `npm test -- tests/ocrProxy.test.ts`
Expected: FAIL，提示无法解析或找不到 `server/ocrProxy.ts`。

- [x] **Step 3: 实现代理**

代理要求：

- 校验 `POST`、`X-OCR-Client: english-dictation-tool`、回环地址 Origin。
- 仅允许 `image/png`、`image/jpeg`、`image/webp`、`image/gif`、`image/bmp`、`image/tiff`。
- 校验 `Content-Length` 并限制流式读取总量为 30 MB。
- 未配置 Key 时返回 HTTP 503，错误码 `missing_api_key`。
- 把图片缓冲转换为 `FormData`：`file` 使用根据 MIME 推导的文件名，`purpose` 为 `text_recognition`。
- 上游请求超时 185 秒；客户端断开时中止等待。
- 上游 2xx 时先发送代理响应头，让前端切到“正在识别”，再读取上游 JSON；保留 `pages`、`usage`。
- 上游非 2xx、无效 JSON、网络失败和超时均转换为 `{ error }`，不得记录图片、正文或 Key。

Vite 接入要求：

- `loadEnv(mode, process.cwd(), '')` 读取 `DEEPSEEK_API_KEY`。
- 使用一个插件同时接入 `configureServer` 和 `configurePreviewServer`，只处理 `/api/ocr`，其他请求交给 Vite。
- 不设置 CORS 响应头；跨站请求直接拒绝。
- `.env.example` 仅保留空的 `DEEPSEEK_API_KEY=`。
- `.gitignore` 忽略 `.env`、`.env.local`、`.env.*.local`、`node_modules/`、`dist/`。

- [x] **Step 4: 运行代理测试与构建**

Run: `npm test -- tests/ocrProxy.test.ts && npm run build`
Expected: 代理测试全部 PASS，TypeScript 构建通过。

---

### Task 2: DeepSeek 前端识别服务

**Files:**
- Modify: `src/services/ocr.ts`
- Create: `tests/ocr.test.ts`

**Interfaces:**
- Produces:
  - `type OcrStage = 'uploading' | 'recognizing'`
  - `interface OcrResult { text: string; rawText: string; pageCount: number; truncated: boolean }`
  - `cleanOcrText(raw: string): string`
  - `parseDeepSeekOcrPayload(payload): OcrResult`
  - `recognizeEnglishImage(image: Blob, options: { onStage?: (stage: OcrStage) => void; signal?: AbortSignal }): Promise<OcrResult>`

- [x] **Step 1: 写结果解析与请求行为测试**

```ts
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
})
```

- [x] **Step 2: 运行测试确认失败**

Run: `npm test -- tests/ocr.test.ts`
Expected: FAIL，旧服务不导出新函数，且 `OcrResult` 仍含 `confidence`。

- [x] **Step 3: 实现识别服务**

要求：

- 请求 `/api/ocr`，`Content-Type` 使用图片自身 MIME，附带 `X-OCR-Client`。
- 调用 `fetch` 前触发 `uploading`，响应头到达后触发 `recognizing`。
- 非 2xx 或 `payload.error` 转换为中文可读错误。
- `AbortError` 原样保留 `AbortError` 语义，由 UI 显示“已停止等待”。
- 网络错误提示检查本机服务是否启动。
- 清理特殊标记时去掉空行和行首尾空白，但不改变正常单词顺序。
- 原始文本保留在 `rawText`。

- [x] **Step 4: 运行测试**

Run: `npm test -- tests/ocr.test.ts`
Expected: PASS。

---

### Task 3: 首次上传同意、真实状态与来源兼容

**Files:**
- Modify: `src/types.ts`
- Create: `src/services/ocrConsent.ts`
- Create: `tests/ocrConsent.test.ts`
- Modify: `src/components/ImageImporter.vue`
- Modify: `src/components/NewDictationView.vue`
- Modify: `src/components/LibraryView.vue`
- Modify: `src/components/StorageGate.vue`
- Modify: `src/App.vue`
- Modify: `src/stores/appStore.ts`
- Modify: `src/styles.css`

**Interfaces:**
- Consumes: Task 2 的 `recognizeEnglishImage`、`OcrResult`。
- Produces:
  - `MaterialSource = 'manual' | 'local-ocr' | 'deepseek-ocr'`
  - `DictationMaterial.ocrRawText?: string`
  - `OcrImportPayload.rawText: string`
  - `hasDeepSeekUploadConsent(storage?)`、`grantDeepSeekUploadConsent(storage?)`

- [x] **Step 1: 写同意状态测试**

```ts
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
})
```

- [x] **Step 2: 运行测试确认失败**

Run: `npm test -- tests/ocrConsent.test.ts`
Expected: FAIL，模块不存在。

- [x] **Step 3: 实现 UI 与数据兼容**

ImageImporter 要求：

- 标题改为 `DEEPSEEK OCR`，说明图片会上传至 DeepSeek。
- 首次识别前显示上传同意区域；勾选并点击识别后才写入本地同意标记。
- 删除置信度徽标、低置信度提示和百分比进度。
- 状态显示“正在准备图片”“正在上传图片”“DeepSeek 正在识别”。
- 按钮改为“停止等待”；停止后提示云端可能继续处理并计费。
- 失败不覆盖用户已编辑的识别文本。
- 截断时显示警告。
- 成功后显示可折叠的原始 OCR 输出。
- 关闭/卸载时中止当前请求，不再终止 Worker。

NewDictationView、LibraryView、App、StorageGate 要求：

- 新图片资料来源写 `deepseek-ocr`。
- 图片识别入口文案明确图片上传 DeepSeek、业务数据仍保存本机。
- 资料库识别 `deepseek-ocr`，并继续显示旧 `local-ocr` 为“旧本地识别”。
- 页脚状态改为 `DeepSeek 图片识别 · 系统英文语音`，不再宣称图片不上传。

AppStore 要求：

- `NewMaterialInput` 增加可选 `ocrRawText`。
- 创建资料时保存到 `DictationMaterial.ocrRawText`，旧资料缺省该字段仍兼容。

样式要求：

- 复用现有设计变量，新增上传同意、状态文本、截断提示和原始文本折叠区域样式。
- 删除不再使用的置信度样式。

- [x] **Step 4: 运行测试与构建**

Run: `npm test -- tests/ocrConsent.test.ts tests/appStore.test.ts && npm run build`
Expected: PASS，构建无 TypeScript 错误。

---

### Task 4: 移除旧 OCR 并完成回归

**Files:**
- Delete: `src/services/ocrImage.ts`
- Delete: `tests/ocrImage.test.ts`
- Delete: `scripts/copy-ocr-assets.mjs`
- Delete: `public/tesseract/`、`public/tesseract-core/`、`public/tessdata/`
- Modify: `package.json`
- Modify: `package-lock.json`

- [x] **Step 1: 移除旧实现与资源**

- 删除 Tesseract 源码、测试、复制脚本和自托管 OCR 资源。
- 从 `package.json` 删除 `tesseract.js`、`@tesseract.js-data/eng` 和 `copy:ocr` 脚本。
- 通过 `npm uninstall tesseract.js @tesseract.js-data/eng` 同步锁文件和 `node_modules`。
- 全项目检索确认除兼容历史来源和方案说明外，不再引用 Tesseract。

- [x] **Step 2: 完整测试与构建**

Run: `npm test && npm run build`
Expected: 全部测试 PASS，生产构建成功。

- [x] **Step 3: 浏览器验证**

- 使用 Node `v25.7.0` 启动开发服务。
- 未配置 Key 时：图片导入、同意提示、上传动作和 `missing_api_key` 错误可见，手动录入不受影响。
- 若 `.env` 已配置有效 Key：使用真实样图验证成功路径、原始文本、截断提示和结果校对；不得把 Key 写入命令输出或截图。
- 检查浏览器网络请求只访问本机 `/api/ocr`，不直接访问 `api.deepseek.com`。

- [x] **Step 4: 文档状态**

- 若真实 API 尚未验证，明确记录“成功路径待有效 Key 验证”，不宣称识别准确率已验收。

## 执行记录（2026-11-16）

- 40 个测试全部通过，生产构建通过。
- 未配置 Key 的浏览器验证已完成：首次上传同意提示、`missing_api_key` 错误、手动录入不受影响；浏览器仅请求本机 `/api/ocr`。
- 成功路径与识别准确率**待有效 DEEPSEEK_API_KEY 验证**，尚未验收。
