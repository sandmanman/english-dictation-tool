import {
  DATA_VERSION,
  backupBatchName,
  backupFileName,
  parseSnapshotFile,
} from '../domain/backups'
import { DEFAULT_SETTINGS } from '../domain/defaults'
import type {
  BackupInfo,
  DataSnapshot,
  DictationMaterial,
  DictationSession,
  DictationSettings,
} from '../types'
import { getSavedFolderHandle, saveFolderHandle } from './handleStore'

const BACKUP_LIMIT = 10
const DATA_FILES = ['library.json', 'sessions.json', 'settings.json'] as const
type DataFile = typeof DATA_FILES[number]

export interface FolderStorage {
  folderName: string
  ensurePermission(request: boolean): Promise<boolean>
  initialize(settings?: DictationSettings): Promise<void>
  loadSnapshot(): Promise<DataSnapshot>
  saveMaterials(materials: DictationMaterial[]): Promise<void>
  saveSessions(sessions: DictationSession[]): Promise<void>
  saveSettings(settings: DictationSettings): Promise<void>
  saveImage(blob: Blob, extension: string): Promise<string>
  readImage(imagePath: string): Promise<Blob>
  backupNow(snapshot: DataSnapshot): Promise<string>
  listBackups(): Promise<BackupInfo[]>
  restoreLatestBackup(excludeBatch?: string): Promise<DataSnapshot>
}

export function supportsFolderStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

async function permissionGranted(
  handle: FileSystemDirectoryHandle,
  request: boolean,
): Promise<boolean> {
  const descriptor: FileSystemHandlePermissionDescriptor = { mode: 'readwrite' }
  if (typeof handle.queryPermission !== 'function') return true

  const current = await handle.queryPermission(descriptor)
  if (current === 'granted') return true
  if (!request || typeof handle.requestPermission !== 'function') return false
  return (await handle.requestPermission(descriptor)) === 'granted'
}

function isNotFound(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError'
}

export class DirectoryFolderStorage implements FolderStorage {
  readonly folderName: string

  constructor(private readonly root: FileSystemDirectoryHandle) {
    this.folderName = root.name
  }

  private async ensureDirectory(name: string): Promise<FileSystemDirectoryHandle> {
    return this.root.getDirectoryHandle(name, { create: true })
  }

  async ensurePermission(request: boolean): Promise<boolean> {
    return permissionGranted(this.root, request)
  }

  async initialize(settings: DictationSettings = DEFAULT_SETTINGS): Promise<void> {
    if (!(await this.ensurePermission(false))) {
      throw new Error('数据文件夹尚未授权，请重新授权后继续')
    }

    await this.ensureDirectory('images')
    await this.ensureDirectory('backups')

    for (const fileName of DATA_FILES) {
      try {
        await this.root.getFileHandle(fileName)
      } catch (error) {
        if (!isNotFound(error)) throw error
        const initial = fileName === 'settings.json'
          ? { version: DATA_VERSION, settings: { ...settings } }
          : fileName === 'library.json'
            ? { version: DATA_VERSION, materials: [] }
            : { version: DATA_VERSION, sessions: [] }
        await this.writeText(fileName, JSON.stringify(initial, null, 2))
      }
    }
  }

  private async readText(fileName: DataFile): Promise<string | null> {
    try {
      const fileHandle = await this.root.getFileHandle(fileName)
      return await (await fileHandle.getFile()).text()
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
  }

  private async writeText(
    fileName: string,
    text: string,
    directory: FileSystemDirectoryHandle = this.root,
  ): Promise<void> {
    const fileHandle = await directory.getFileHandle(fileName, { create: true })
    const writable = await fileHandle.createWritable()
    try {
      await writable.write(text)
      await writable.close()
    } catch (error) {
      await writable.abort().catch(() => undefined)
      throw error
    }
  }

  private async readJson(fileName: DataFile): Promise<unknown | null> {
    const text = await this.readText(fileName)
    if (text === null) return null
    try {
      return parseSnapshotFile(fileName, JSON.parse(text))
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误'
      throw new Error(`${fileName} 无法读取：${message}`)
    }
  }

  async loadSnapshot(): Promise<DataSnapshot> {
    const library = await this.readJson('library.json') as { materials?: DictationMaterial[] } | null
    const sessions = await this.readJson('sessions.json') as { sessions?: DictationSession[] } | null
    const settings = await this.readJson('settings.json') as { settings?: DictationSettings } | null

    return {
      version: DATA_VERSION,
      materials: library?.materials ?? [],
      sessions: sessions?.sessions ?? [],
      settings: settings?.settings ?? { ...DEFAULT_SETTINGS },
    }
  }

  private async backupExisting(fileName: DataFile, now = new Date()): Promise<void> {
    const existing = await this.readText(fileName)
    if (existing === null) return

    const backupDirectory = await this.ensureDirectory('backups')
    await this.writeText(
      backupFileName(fileName, now),
      existing,
      backupDirectory,
    )
    await this.trimBackups(fileName)
  }

  private async getBackupEntries(): Promise<Array<[string, FileSystemFileHandle]>> {
    const backupDirectory = await this.ensureDirectory('backups')
    const entries: Array<[string, FileSystemFileHandle]> = []
    for await (const [name, handle] of backupDirectory.entries()) {
      if (handle.kind === 'file' && name.endsWith('.json')) {
        entries.push([name, handle as FileSystemFileHandle])
      }
    }
    return entries
  }

  private async trimBackups(fileName: DataFile): Promise<void> {
    const backupDirectory = await this.ensureDirectory('backups')
    const prefix = fileName.replace(/\.json$/, '-')
    const matches = (await this.getBackupEntries())
      .map(([name]) => name)
      .filter((name) => name.startsWith(prefix))
      .sort()
      .reverse()

    for (const name of matches.slice(BACKUP_LIMIT)) {
      await backupDirectory.removeEntry(name)
    }
  }

  private async writeDataFile(fileName: DataFile, payload: unknown): Promise<void> {
    await this.backupExisting(fileName)
    await this.writeText(fileName, JSON.stringify(payload, null, 2))
  }

  async saveMaterials(materials: DictationMaterial[]): Promise<void> {
    await this.writeDataFile('library.json', { version: DATA_VERSION, materials })
  }

  async saveSessions(sessions: DictationSession[]): Promise<void> {
    await this.writeDataFile('sessions.json', { version: DATA_VERSION, sessions })
  }

  async saveSettings(settings: DictationSettings): Promise<void> {
    await this.writeDataFile('settings.json', { version: DATA_VERSION, settings })
  }

  async saveImage(blob: Blob, extension: string): Promise<string> {
    const safeExtension = extension.toLowerCase().replace(/[^a-z0-9]/g, '') || 'png'
    const imageName = `${crypto.randomUUID()}.${safeExtension}`
    const imageDirectory = await this.ensureDirectory('images')
    const fileHandle = await imageDirectory.getFileHandle(imageName, { create: true })
    const writable = await fileHandle.createWritable()
    try {
      await writable.write(blob)
      await writable.close()
    } catch (error) {
      await writable.abort().catch(() => undefined)
      throw error
    }
    return `images/${imageName}`
  }

  async readImage(imagePath: string): Promise<Blob> {
    const [directoryName, fileName] = imagePath.split('/')
    if (directoryName !== 'images' || !fileName) {
      throw new Error('原图路径无效')
    }
    const imageDirectory = await this.root.getDirectoryHandle('images')
    const fileHandle = await imageDirectory.getFileHandle(fileName)
    return (await fileHandle.getFile()) as Blob
  }

  async backupNow(snapshot: DataSnapshot): Promise<string> {
    const now = new Date()
    const batchName = backupBatchName(now)
    const backupDirectory = await this.ensureDirectory('backups')
    const payloads: Array<[DataFile, unknown]> = [
      ['library.json', { version: DATA_VERSION, materials: snapshot.materials }],
      ['sessions.json', { version: DATA_VERSION, sessions: snapshot.sessions }],
      ['settings.json', { version: DATA_VERSION, settings: snapshot.settings }],
    ]
    for (const [fileName, payload] of payloads) {
      await this.writeText(
        backupFileName(fileName, now),
        JSON.stringify(payload, null, 2),
        backupDirectory,
      )
      await this.trimBackups(fileName)
    }
    return batchName
  }

  async listBackups(): Promise<BackupInfo[]> {
    const entries = await this.getBackupEntries()
    const backups = await Promise.all(entries.map(async ([name, handle]) => {
      const file = await handle.getFile()
      return {
        name,
        createdAt: new Date(file.lastModified).toISOString(),
      }
    }))
    return backups.sort((left, right) => right.name.localeCompare(left.name))
  }

  private async readBackup(fileName: DataFile, backupName: string): Promise<unknown> {
    const backupDirectory = await this.ensureDirectory('backups')
    const fileHandle = await backupDirectory.getFileHandle(backupName)
    const text = await (await fileHandle.getFile()).text()
    return parseSnapshotFile(fileName, JSON.parse(text))
  }

  async restoreLatestBackup(excludeBatch?: string): Promise<DataSnapshot> {
    const backups = await this.listBackups()
    const batches = new Map<string, Map<DataFile, string>>()

    for (const backup of backups) {
      const match = backup.name.match(/^(library|sessions|settings)-(\d{8}-\d{6})\.json$/)
      if (!match) continue
      const [, baseName, batchName] = match
      if (batchName === excludeBatch) continue
      const fileName = `${baseName}.json` as DataFile
      const batch = batches.get(batchName) ?? new Map<DataFile, string>()
      batch.set(fileName, backup.name)
      batches.set(batchName, batch)
    }

    const completeBatches = [...batches.entries()]
      .filter(([, files]) => DATA_FILES.every((fileName) => files.has(fileName)))
      .sort(([left], [right]) => right.localeCompare(left))

    if (completeBatches.length === 0) {
      throw new Error('没有完整且可读取的备份')
    }

    let lastError: Error | null = null
    for (const [, files] of completeBatches) {
      try {
        const library = await this.readBackup(
          'library.json',
          files.get('library.json') as string,
        ) as { materials: DictationMaterial[] }
        const sessions = await this.readBackup(
          'sessions.json',
          files.get('sessions.json') as string,
        ) as { sessions: DictationSession[] }
        const settings = await this.readBackup(
          'settings.json',
          files.get('settings.json') as string,
        ) as { settings: DictationSettings }

        return {
          version: DATA_VERSION,
          materials: library.materials,
          sessions: sessions.sessions,
          settings: settings.settings,
        }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error('备份读取失败')
      }
    }

    throw lastError ?? new Error('没有完整且可读取的备份')
  }
}

export async function chooseDataFolder(): Promise<FolderStorage> {
  if (!supportsFolderStorage() || !window.showDirectoryPicker) {
    throw new Error('当前浏览器不支持保存到指定文件夹，请使用最新版 Edge 或 Chrome')
  }

  const handle = await window.showDirectoryPicker({
    id: 'english-dictation-data',
    mode: 'readwrite',
  })
  if (!(await permissionGranted(handle, true))) {
    throw new Error('未获得数据文件夹的读写权限')
  }

  const storage = new DirectoryFolderStorage(handle)
  await storage.initialize()
  await saveFolderHandle(handle)
  return storage
}

export async function getRememberedFolder(): Promise<FolderStorage | null> {
  const handle = await getSavedFolderHandle()
  return handle ? new DirectoryFolderStorage(handle) : null
}
