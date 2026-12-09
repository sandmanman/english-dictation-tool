import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  DesktopBridge,
  DesktopDirEntry,
  DesktopFileStat,
  DesktopFsRequest,
  DesktopFsResult,
} from '../src/desktop/bridge'
import { createDesktopDirectoryHandle } from '../src/desktop/folderHandles'
import { DirectoryFolderStorage } from '../src/services/fsStorage'
import type { DataSnapshot, DictationMaterial, DictationSettings } from '../src/types'

type FakeEntry =
  | { kind: 'file'; bytes: Uint8Array; mtimeMs: number }
  | { kind: 'dir' }

const SETTINGS: DictationSettings = {
  accent: 'en-US',
  voiceURI: '',
  rate: 1,
  repeats: 2,
  repeatGapSeconds: 1.5,
  writeSeconds: 6,
  order: 'sequential',
}

function material(id: string, title: string): DictationMaterial {
  return {
    id,
    title,
    source: 'manual',
    ocrText: '',
    text: `${title} apple`,
    items: [{ id: `${id}-item`, text: `${title} apple` }],
    imagePath: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    useCount: 0,
    lastUsedAt: null,
  }
}

/** 用内存 Map 模拟主进程的文件系统，验证渲染进程这侧的句柄适配层。 */
function createFakeBridge() {
  const entries = new Map<string, FakeEntry>([['', { kind: 'dir' }]])
  const normalize = (value: string): string => value.split('/').filter(Boolean).join('/')

  const ensureParents = (path: string): void => {
    const parts = normalize(path).split('/').filter(Boolean)
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join('/')
      if (!entries.has(parent)) entries.set(parent, { kind: 'dir' })
    }
  }

  const bridge: DesktopBridge = {
    isDesktop: true,
    appInfo: async () => ({ version: 'test', electron: 'test', chrome: 'test', platform: 'win32' }),
    pickDataFolder: async () => ({ root: 'C:/fake', name: 'fake' }),
    getRememberedFolder: async () => ({ root: 'C:/fake', name: 'fake' }),
    rememberFolder: async () => true,
    async fsCall<T>(request: DesktopFsRequest): Promise<DesktopFsResult<T>> {
      const path = normalize(request.relPath)
      const current = entries.get(path)
      const wrap = (value: unknown) => value as T
      const notFound = (message: string): DesktopFsResult<T> => ({
        ok: false,
        error: { name: 'NotFoundError', message },
      })

      switch (request.op) {
        case 'stat': {
          if (!current) return { ok: true, value: wrap({ exists: false } satisfies DesktopFileStat) }
          return {
            ok: true,
            value: wrap({
              exists: true,
              isDirectory: current.kind === 'dir',
              isFile: current.kind === 'file',
              size: current.kind === 'file' ? current.bytes.length : 0,
              mtimeMs: current.kind === 'file' ? current.mtimeMs : Date.now(),
            } satisfies DesktopFileStat),
          }
        }
        case 'mkdir': {
          ensureParents(path)
          if (!entries.has(path)) entries.set(path, { kind: 'dir' })
          return { ok: true, value: wrap(null) }
        }
        case 'list': {
          if (!current || current.kind !== 'dir') return notFound('目录不存在')
          const prefix = path ? `${path}/` : ''
          const children: DesktopDirEntry[] = []
          for (const [entryPath, entry] of entries) {
            if (entryPath === path || !entryPath.startsWith(prefix)) continue
            const rest = entryPath.slice(prefix.length)
            if (rest.includes('/')) continue
            children.push({ name: rest, kind: entry.kind === 'dir' ? 'directory' : 'file' })
          }
          return { ok: true, value: wrap(children) }
        }
        case 'read': {
          if (!current || current.kind !== 'file') return notFound('文件不存在')
          return { ok: true, value: wrap(current.bytes.slice()) }
        }
        case 'write': {
          const data = request.data
          const bytes = typeof data === 'string'
            ? new TextEncoder().encode(data)
            : new Uint8Array(data ?? new Uint8Array())
          ensureParents(path)
          entries.set(path, { kind: 'file', bytes, mtimeMs: Date.now() })
          return { ok: true, value: wrap(null) }
        }
        case 'remove': {
          entries.delete(path)
          return { ok: true, value: wrap(null) }
        }
        default:
          return { ok: false, error: { name: 'UnknownError', message: '不支持的操作' } }
      }
    },
  }

  return { bridge, entries }
}

function createStorage() {
  const { bridge, entries } = createFakeBridge()
  const handle = createDesktopDirectoryHandle(bridge, { root: 'C:/fake', name: 'fake' })
  return { storage: new DirectoryFolderStorage(handle), entries, handle }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('desktop folder handles', () => {
  it('initializes the data folder with readable JSON files', async () => {
    const { storage, entries } = createStorage()

    await storage.initialize(SETTINGS)

    expect(storage.folderName).toBe('fake')
    expect(entries.has('images')).toBe(true)
    expect(entries.has('backups')).toBe(true)
    for (const name of ['library.json', 'sessions.json', 'settings.json']) {
      expect(entries.has(name)).toBe(true)
    }

    const snapshot = await storage.loadSnapshot()
    expect(snapshot.materials).toEqual([])
    expect(snapshot.sessions).toEqual([])
    expect(snapshot.settings).toEqual(SETTINGS)
  })

  it('saves materials, keeps a backup and reloads them', async () => {
    const { storage } = createStorage()
    await storage.initialize(SETTINGS)

    await storage.saveMaterials([material('m1', 'Unit 1')])
    await storage.saveMaterials([material('m1', 'Unit 1'), material('m2', 'Unit 2')])

    const snapshot = await storage.loadSnapshot()
    expect(snapshot.materials.map((item) => item.title)).toEqual(['Unit 1', 'Unit 2'])

    const backups = await storage.listBackups()
    expect(backups.some((backup) => backup.name.startsWith('library-'))).toBe(true)
  })

  it('round-trips image blobs through the images folder', async () => {
    const { storage } = createStorage()
    await storage.initialize(SETTINGS)

    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3])
    const path = await storage.saveImage(new Blob([bytes], { type: 'image/png' }), 'png')

    expect(path).toMatch(/^images\/[0-9a-f-]+\.png$/)
    const loaded = await storage.readImage(path)
    expect(new Uint8Array(await loaded.arrayBuffer())).toEqual(bytes)
    expect(loaded.type).toBe('image/png')
  })

  it('creates a complete backup batch that can be restored', async () => {
    vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') })
    const { storage } = createStorage()
    await storage.initialize(SETTINGS)
    await storage.saveMaterials([material('m1', 'Unit 1')])

    const batch = await storage.backupNow({
      version: 1,
      materials: [material('m1', 'Unit 1')],
      sessions: [],
      settings: SETTINGS,
    } satisfies DataSnapshot)
    expect(batch).toMatch(/^\d{8}-\d{6}$/)

    vi.setSystemTime(new Date('2026-01-01T00:00:30Z'))
    await storage.saveMaterials([material('m9', 'Unit 9')])
    expect((await storage.loadSnapshot()).materials[0].title).toBe('Unit 9')

    vi.setSystemTime(new Date('2026-01-01T00:01:00Z'))
    const restored = await storage.restoreLatestBackup()
    expect(restored.materials[0].title).toBe('Unit 1')
    expect(restored.settings).toEqual(SETTINGS)
  })

  it('reports a missing file as NotFoundError, like the browser API', async () => {
    const { handle } = createStorage()
    const directory = handle as unknown as {
      getFileHandle: (name: string) => Promise<unknown>
    }

    await expect(directory.getFileHandle('missing.json')).rejects.toMatchObject({
      name: 'NotFoundError',
    })
    await expect(directory.getFileHandle('missing.json')).rejects.toBeInstanceOf(DOMException)
  })
})
