/**
 * 在 Electron 渲染进程里补齐 File System Access API 的最小实现。
 *
 * 应用的存储层（`DirectoryFolderStorage`）只用到少数几个句柄方法，
 * 这里用 IPC 把它们映射到主进程的文件系统操作，因此存储、备份、图片逻辑
 * 无需为桌面版重写一份。选中的文件夹路径由主进程记住，下次启动直接恢复。
 */

import {
  getDesktopBridge,
  type DesktopBridge,
  type DesktopDirEntry,
  type DesktopFileStat,
  type DesktopFolderInfo,
  type DesktopFsError,
  type DesktopFsOp,
} from './bridge'

const IMAGE_MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
}

const PASSTHROUGH_ERROR_NAMES = new Set([
  'NotFoundError',
  'NotAllowedError',
  'SecurityError',
  'InvalidStateError',
  'TypeMismatchError',
])

function toDomException(error: DesktopFsError): DOMException {
  const name = PASSTHROUGH_ERROR_NAMES.has(error.name) ? error.name : 'UnknownError'
  return new DOMException(error.message || '文件操作失败', name)
}

function extensionOf(fileName: string): string {
  const index = fileName.lastIndexOf('.')
  return index < 0 ? '' : fileName.slice(index + 1).toLowerCase()
}

function joinRelative(base: string, name: string): string {
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    throw new DOMException(`文件名无效：${name}`, 'TypeError')
  }
  return base ? `${base}/${name}` : name
}

interface DesktopHandleBase {
  readonly desktopRoot: string
}

class DesktopFileHandle implements DesktopHandleBase {
  readonly kind = 'file' as const
  readonly name: string
  readonly desktopRoot: string

  constructor(
    private readonly bridge: DesktopBridge,
    root: string,
    name: string,
    private readonly relPath: string,
  ) {
    this.desktopRoot = root
    this.name = name
  }

  private call<T>(op: DesktopFsOp, data?: string | Uint8Array) {
    return this.bridge.fsCall<T>({
      root: this.desktopRoot,
      relPath: this.relPath,
      op,
      ...(data === undefined ? {} : { data }),
    })
  }

  async getFile(): Promise<File> {
    const [read, stat] = await Promise.all([
      this.call<Uint8Array>('read'),
      this.call<DesktopFileStat>('stat'),
    ])
    if (!read.ok) throw toDomException(read.error)
    if (!stat.ok) throw toDomException(stat.error)

    const bytes = new Uint8Array(read.value)
    const type = IMAGE_MIME_TYPES[extensionOf(this.name)] ?? ''
    return new File([bytes], this.name, {
      type,
      lastModified: stat.value.mtimeMs ?? Date.now(),
    })
  }

  async createWritable(): Promise<unknown> {
    const chunks: BlobPart[] = []
    let state: 'open' | 'closed' | 'aborted' = 'open'

    const write = async (chunk: unknown): Promise<void> => {
      if (state !== 'open') throw new DOMException('文件写入流已关闭', 'InvalidStateError')
      if (typeof chunk === 'string') {
        chunks.push(chunk)
        return
      }
      if (chunk instanceof Blob) {
        chunks.push(chunk)
        return
      }
      if (chunk instanceof ArrayBuffer) {
        const copy = new Uint8Array(chunk.byteLength)
        copy.set(new Uint8Array(chunk))
        chunks.push(copy)
        return
      }
      if (ArrayBuffer.isView(chunk)) {
        const view = chunk as ArrayBufferView
        const copy = new Uint8Array(view.byteLength)
        copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength))
        chunks.push(copy)
        return
      }
      throw new DOMException('不支持的文件写入内容', 'TypeError')
    }

    const close = async (): Promise<void> => {
      if (state !== 'open') return
      state = 'closed'
      const buffer = new Uint8Array(await new Blob(chunks).arrayBuffer())
      const result = await this.call<null>('write', buffer)
      if (!result.ok) {
        state = 'open'
        throw toDomException(result.error)
      }
    }

    const abort = async (): Promise<void> => {
      state = 'aborted'
      chunks.length = 0
    }

    return { write, close, abort, seek: async () => undefined, truncate: async () => undefined }
  }
}

class DesktopDirectoryHandle implements DesktopHandleBase {
  readonly kind = 'directory' as const
  readonly name: string
  readonly desktopRoot: string

  constructor(
    private readonly bridge: DesktopBridge,
    root: string,
    name: string,
    private readonly relPath: string,
  ) {
    this.desktopRoot = root
    this.name = name
  }

  private call<T>(op: DesktopFsOp, relPath: string, data?: string | Uint8Array) {
    return this.bridge.fsCall<T>({
      root: this.desktopRoot,
      relPath,
      op,
      ...(data === undefined ? {} : { data }),
    })
  }

  async queryPermission(): Promise<PermissionState> {
    return 'granted'
  }

  async requestPermission(): Promise<PermissionState> {
    return 'granted'
  }

  async isSameEntry(other: unknown): Promise<boolean> {
    return other === this
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<unknown> {
    const relPath = joinRelative(this.relPath, name)
    if (options?.create === true) {
      const created = await this.call<null>('mkdir', relPath)
      if (!created.ok) throw toDomException(created.error)
    } else {
      const stat = await this.call<DesktopFileStat>('stat', relPath)
      if (!stat.ok) throw toDomException(stat.error)
      if (!stat.value.exists) throw new DOMException(`文件夹不存在：${name}`, 'NotFoundError')
      if (!stat.value.isDirectory) throw new DOMException(`不是文件夹：${name}`, 'TypeMismatchError')
    }
    return new DesktopDirectoryHandle(this.bridge, this.desktopRoot, name, relPath)
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<unknown> {
    const relPath = joinRelative(this.relPath, name)
    const stat = await this.call<DesktopFileStat>('stat', relPath)
    if (!stat.ok) throw toDomException(stat.error)
    if (!stat.value.exists && options?.create !== true) {
      throw new DOMException(`文件不存在：${name}`, 'NotFoundError')
    }
    if (stat.value.exists && stat.value.isDirectory) {
      throw new DOMException(`不是文件：${name}`, 'TypeMismatchError')
    }
    return new DesktopFileHandle(this.bridge, this.desktopRoot, name, relPath)
  }

  async removeEntry(name: string): Promise<void> {
    const relPath = joinRelative(this.relPath, name)
    const result = await this.call<null>('remove', relPath)
    if (!result.ok) throw toDomException(result.error)
  }

  async *entries(): AsyncGenerator<[string, unknown]> {
    const listed = await this.call<DesktopDirEntry[]>('list', this.relPath)
    if (!listed.ok) throw toDomException(listed.error)
    for (const entry of listed.value) {
      const relPath = joinRelative(this.relPath, entry.name)
      if (entry.kind === 'directory') {
        yield [entry.name, new DesktopDirectoryHandle(this.bridge, this.desktopRoot, entry.name, relPath)]
      } else {
        yield [entry.name, new DesktopFileHandle(this.bridge, this.desktopRoot, entry.name, relPath)]
      }
    }
  }
}

export function createDesktopDirectoryHandle(
  bridge: DesktopBridge,
  info: DesktopFolderInfo,
): FileSystemDirectoryHandle {
  const handle = new DesktopDirectoryHandle(bridge, info.root, info.name, '')
  return handle as unknown as FileSystemDirectoryHandle
}

/** 桌面版用原生对话框选择文件夹，并立即记住它。 */
export function installDesktopFolderPicker(): void {
  const bridge = getDesktopBridge()
  if (!bridge || typeof window === 'undefined') return

  Object.defineProperty(window, 'showDirectoryPicker', {
    configurable: true,
    enumerable: false,
    writable: true,
    value: async (): Promise<FileSystemDirectoryHandle> => {
      const info = await bridge.pickDataFolder()
      if (!info) throw new DOMException('已取消选择数据文件夹', 'AbortError')
      return createDesktopDirectoryHandle(bridge, info)
    },
  })
}

/** 恢复上次使用的数据文件夹。 */
export async function rememberedDesktopFolder(): Promise<FileSystemDirectoryHandle | null> {
  const bridge = getDesktopBridge()
  if (!bridge) return null
  const info = await bridge.getRememberedFolder()
  return info ? createDesktopDirectoryHandle(bridge, info) : null
}

/** 从桌面版句柄上取回真实文件夹路径。 */
export function desktopRootOf(handle: FileSystemDirectoryHandle): string | null {
  const candidate = handle as unknown as { desktopRoot?: unknown }
  return typeof candidate.desktopRoot === 'string' ? candidate.desktopRoot : null
}

export async function rememberDesktopFolder(root: string): Promise<void> {
  const bridge = getDesktopBridge()
  if (!bridge) return
  await bridge.rememberFolder(root)
}
