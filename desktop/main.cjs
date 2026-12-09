'use strict'

/**
 * Electron 主进程。
 *
 * 打包后的应用不再有 Vite 开发服务器，因此这里：
 *  1. 在 127.0.0.1 上启动一个仅本机可访问的静态服务，托管 dist/ 中的前端；
 *  2. 在同一个服务上挂载 /api/ocr，复用 server/ocrProxy.ts 的代理逻辑；
 *  3. 通过 IPC 为渲染进程提供数据文件夹的读写能力（替代 File System Access API）。
 */

const { app, BrowserWindow, Menu, dialog, ipcMain, screen, shell } = require('electron')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')

const APP_TITLE = '英文默写工具'
const APP_ID = 'com.englishdictation.desktop'
const DIST_DIR = path.join(__dirname, '..', 'dist')
const ASSETS_DIR = path.join(__dirname, 'assets')

let mainWindow = null
let httpServer = null
let baseUrl = ''

// 固定用户数据目录：开发版与安装版共用同一份「上次使用的数据文件夹」。
app.setPath('userData', path.join(app.getPath('appData'), 'EnglishDictation'))

/* ------------------------------------------------------------------ 状态文件 */

function stateFilePath() {
  return path.join(app.getPath('userData'), 'desktop-state.json')
}

async function readState() {
  try {
    const text = (await fsp.readFile(stateFilePath(), 'utf8')).replace(/^\uFEFF/, '')
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

async function writeState(patch) {
  const next = { ...(await readState()), ...patch }
  const target = stateFilePath()
  await fsp.mkdir(path.dirname(target), { recursive: true })
  await fsp.writeFile(target, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  return next
}

/** DeepSeek 密钥：环境变量 > 用户配置 > 随包内置配置。 */
async function resolveApiKey() {
  const fromEnv = (process.env.DEEPSEEK_API_KEY ?? '').trim()
  if (fromEnv) return fromEnv

  const state = await readState()
  if (typeof state.apiKey === 'string' && state.apiKey.trim()) return state.apiKey.trim()

  for (const file of [
    path.join(app.getPath('userData'), 'config.json'),
    path.join(__dirname, 'config.json'),
  ]) {
    try {
      const parsed = JSON.parse(await fsp.readFile(file, 'utf8'))
      if (typeof parsed?.apiKey === 'string' && parsed.apiKey.trim()) return parsed.apiKey.trim()
    } catch {
      // 配置文件不存在或格式不正确时继续尝试下一个来源。
    }
  }
  return ''
}

/* ---------------------------------------------------------------- 静态服务 */

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
])

function resolveInside(rootDir, requestPath) {
  let decoded
  try {
    decoded = decodeURIComponent(requestPath)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null
  const relative = path.normalize(decoded).replace(/^([/\\])+/, '')
  const target = path.join(rootDir, relative)
  const root = path.resolve(rootDir)
  const resolved = path.resolve(target)
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null
  return resolved
}

async function serveStatic(requestPath, res, headOnly) {
  let target = resolveInside(DIST_DIR, requestPath === '/' ? 'index.html' : requestPath)
  let stat = null
  if (target) {
    stat = await fsp.stat(target).catch(() => null)
    if (stat && stat.isDirectory()) {
      target = path.join(target, 'index.html')
      stat = await fsp.stat(target).catch(() => null)
    }
  }

  if (!target || !stat) {
    // 单页应用：未命中的路径回落到 index.html。
    target = path.join(DIST_DIR, 'index.html')
    stat = await fsp.stat(target).catch(() => null)
    if (!stat) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('前端资源缺失，请先执行 npm run build:desktop')
      return
    }
  }

  const extension = path.extname(target).toLowerCase()
  const headers = {
    'content-type': MIME_TYPES.get(extension) ?? 'application/octet-stream',
    'cache-control': extension === '.html' ? 'no-store' : 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  }
  res.writeHead(200, headers)
  if (headOnly) {
    res.end()
    return
  }
  fs.createReadStream(target).on('error', () => res.destroy()).pipe(res)
}

async function startLocalServer(apiKey) {
  let createOcrProxyHandler
  try {
    ;({ createOcrProxyHandler } = require('./build/ocrProxy.cjs'))
  } catch {
    throw new Error('缺少 desktop/build/ocrProxy.cjs，请先执行 npm run build:proxy')
  }
  const handleOcr = createOcrProxyHandler({ apiKey })

  httpServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/api/ocr') {
      void handleOcr(req, res).catch(() => {
        if (res.destroyed) return
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({
          error: { code: 'proxy_error', message: '本机 OCR 代理处理失败，请稍后重试', retryable: false },
        }))
      })
      return
    }
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ ok: true, app: APP_TITLE, version: app.getVersion() }))
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' })
      res.end()
      return
    }
    void serveStatic(url.pathname, res, req.method === 'HEAD')
  })

  httpServer.keepAliveTimeout = 5_000

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(0, '127.0.0.1', () => {
      httpServer.off('error', reject)
      resolve()
    })
  })

  const { port } = httpServer.address()
  return `http://127.0.0.1:${port}`
}

/* ------------------------------------------------------------ 文件夹桥接 IPC */

async function describeFolder(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) return null
  const stat = await fsp.stat(root).catch(() => null)
  if (!stat || !stat.isDirectory()) return null
  return { root, name: path.basename(root) || root }
}

function resolveUserPath(root, relativePath) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('数据文件夹路径无效')
  if (typeof relativePath !== 'string' || relativePath.includes('\0')) throw new Error('文件路径无效')
  const rootResolved = path.resolve(root)
  const target = path.resolve(rootResolved, relativePath)
  if (target !== rootResolved && !target.startsWith(rootResolved + path.sep)) {
    throw new Error('文件路径超出数据文件夹范围')
  }
  return target
}

function toErrorPayload(error) {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String(error.code)
    const name = code === 'ENOENT'
      ? 'NotFoundError'
      : code === 'EACCES' || code === 'EPERM' ? 'NotAllowedError' : 'UnknownError'
    return { name, message: error.message ?? code }
  }
  return { name: 'UnknownError', message: error?.message ?? String(error) }
}

async function handleFsCall(payload) {
  const op = payload?.op
  const relativePath = typeof payload?.relPath === 'string' ? payload.relPath : ''

  try {
    const target = resolveUserPath(payload?.root, relativePath)

    switch (op) {
      case 'stat': {
        const stat = await fsp.stat(target).catch(() => null)
        if (!stat) return { ok: true, value: { exists: false } }
        return {
          ok: true,
          value: {
            exists: true,
            isDirectory: stat.isDirectory(),
            isFile: stat.isFile(),
            size: stat.size,
            mtimeMs: stat.mtimeMs,
          },
        }
      }
      case 'list': {
        const entries = await fsp.readdir(target, { withFileTypes: true })
        return {
          ok: true,
          value: entries.map((entry) => ({
            name: entry.name,
            kind: entry.isDirectory() ? 'directory' : 'file',
          })),
        }
      }
      case 'mkdir': {
        await fsp.mkdir(target, { recursive: true })
        return { ok: true, value: null }
      }
      case 'read': {
        const buffer = await fsp.readFile(target)
        return { ok: true, value: new Uint8Array(buffer) }
      }
      case 'write': {
        const data = payload?.data
        const buffer = typeof data === 'string'
          ? Buffer.from(data, 'utf8')
          : Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(0))
        await fsp.mkdir(path.dirname(target), { recursive: true })
        await fsp.writeFile(target, buffer)
        return { ok: true, value: null }
      }
      case 'remove': {
        await fsp.rm(target, { force: true, recursive: true })
        return { ok: true, value: null }
      }
      default:
        return { ok: false, error: { name: 'UnknownError', message: `不支持的文件操作：${String(op)}` } }
    }
  } catch (error) {
    return { ok: false, error: toErrorPayload(error) }
  }
}

function registerIpcHandlers() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform,
  }))

  ipcMain.handle('storage:pick', async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
    const result = await dialog.showOpenDialog(owner, {
      title: '选择数据文件夹',
      buttonLabel: '使用这个文件夹',
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const info = await describeFolder(result.filePaths[0])
    if (info) await writeState({ dataFolder: info.root })
    return info
  })

  ipcMain.handle('storage:remembered', async () => {
    const state = await readState()
    if (typeof state.dataFolder !== 'string') return null
    const info = await describeFolder(state.dataFolder)
    return info
  })

  ipcMain.handle('storage:remember', async (_event, root) => {
    const info = await describeFolder(root)
    if (!info) return false
    await writeState({ dataFolder: info.root })
    return true
  })

  ipcMain.handle('fs:call', (_event, payload) => handleFsCall(payload))
}

/* --------------------------------------------------------------------- 窗口 */

function restoreBounds(state) {
  // Electron 的 display 尺寸是 DIP，与 BrowserWindow 的尺寸单位一致；
  // 默认尺寸按可用区域收缩，避免在小屏 / 高缩放的笔记本上超出屏幕。
  const display = screen.getPrimaryDisplay()
  const workWidth = display.workAreaSize.width
  const workHeight = display.workAreaSize.height
  if (process.env.DSH_DESKTOP_DEBUG) {
    console.log('[desktop] display', JSON.stringify({
      scaleFactor: display.scaleFactor,
      size: display.size,
      workAreaSize: display.workAreaSize,
    }))
  }

  const fallback = {
    width: Math.min(1180, Math.round(workWidth * 0.94)),
    height: Math.min(830, Math.round(workHeight * 0.94)),
  }
  const saved = state.windowBounds
  if (!saved || !Number.isFinite(saved.width) || !Number.isFinite(saved.height)) return fallback

  const width = Math.max(880, Math.min(Math.round(saved.width), Math.round(workWidth)))
  const height = Math.max(620, Math.min(Math.round(saved.height), Math.round(workHeight)))

  if (!Number.isFinite(saved.x) || !Number.isFinite(saved.y)) {
    return { width, height }
  }

  const point = { x: Math.round(saved.x), y: Math.round(saved.y) }
  const bounds = { width, height }
  const displayBounds = display.workArea
  const onScreen = point.x >= displayBounds.x - 40
    && point.y >= displayBounds.y - 40
    && point.x + 120 < displayBounds.x + displayBounds.width
    && point.y + 80 < displayBounds.y + displayBounds.height
  if (onScreen) {
    bounds.x = point.x
    bounds.y = point.y
  }
  return bounds
}

function rememberBounds(win) {
  if (!win || win.isDestroyed() || win.isMinimized() || win.isMaximized()) return
  const { x, y, width, height } = win.getNormalBounds()
  void writeState({ windowBounds: { x, y, width, height } }).catch(() => undefined)
}

async function createWindow() {
  const state = await readState()
  const iconPath = path.join(ASSETS_DIR, 'icon.png')

  mainWindow = new BrowserWindow({
    ...restoreBounds(state),
    minWidth: 900,
    minHeight: 620,
    show: false,
    title: APP_TITLE,
    backgroundColor: '#f7f3ea',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.on('close', () => rememberBounds(mainWindow))
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (baseUrl && url.startsWith(baseUrl)) return
    event.preventDefault()
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
  })

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[desktop] 渲染进程退出：', details.reason)
  })

  await mainWindow.loadURL(`${baseUrl}/`)
}

async function openDataFolder() {
  const state = await readState()
  if (typeof state.dataFolder !== 'string') {
    await dialog.showMessageBox({ title: APP_TITLE, message: '尚未选择数据文件夹。', buttons: ['好'] })
    return
  }
  const error = await shell.openPath(state.dataFolder)
  if (error) {
    await dialog.showMessageBox({ title: APP_TITLE, message: `无法打开文件夹：${error}`, buttons: ['好'] })
  }
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '打开数据文件夹', click: () => void openDataFolder() },
        { type: 'separator' },
        { label: '退出', role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '重新加载', role: 'reload' },
        { label: '强制重新加载', role: 'forceReload' },
        { type: 'separator' },
        { label: '放大', role: 'zoomIn' },
        { label: '缩小', role: 'zoomOut' },
        { label: '恢复默认缩放', role: 'resetZoom' },
        { type: 'separator' },
        { label: '开发者工具', role: 'toggleDevTools' },
        { label: '全屏', role: 'togglefullscreen' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: `关于 ${APP_TITLE}`,
          click: () => {
            void dialog.showMessageBox(mainWindow ?? undefined, {
              type: 'info',
              title: `关于 ${APP_TITLE}`,
              message: `${APP_TITLE} ${app.getVersion()}`,
              detail: `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}\n`
                + '学习数据保存在你选择的本地文件夹，图片识别仅在你确认后上传。',
              buttons: ['好'],
            })
          },
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/* --------------------------------------------------------------------- 启动 */

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.setAppUserModelId(APP_ID)

  app.whenReady().then(async () => {
    try {
      const apiKey = await resolveApiKey()
      if (!apiKey) console.warn('[desktop] 未配置 DEEPSEEK_API_KEY，图片识别将不可用。')
      baseUrl = await startLocalServer(apiKey)
      registerIpcHandlers()
      buildMenu()
      await createWindow()
    } catch (error) {
      console.error('[desktop] 启动失败：', error)
      await dialog.showMessageBox({
        type: 'error',
        title: APP_TITLE,
        message: '应用启动失败',
        detail: error instanceof Error ? error.message : String(error),
        buttons: ['退出'],
      })
      app.quit()
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    if (httpServer) {
      httpServer.close()
      httpServer = null
    }
  })
}
