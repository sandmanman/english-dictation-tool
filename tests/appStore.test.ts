import { describe, expect, it } from 'vitest'
import { createAppStore } from '../src/stores/appStore'
import type { FolderStorage } from '../src/services/fsStorage'
import type {
  BackupInfo,
  DataSnapshot,
  DictationMaterial,
  DictationSettings,
} from '../src/types'
import { DEFAULT_SETTINGS } from '../src/domain/defaults'

class FakeStorage implements FolderStorage {
  folderName = 'EnglishDictationData'
  failWrites = false
  snapshot: DataSnapshot = {
    version: 1,
    materials: [],
    sessions: [],
    settings: { ...DEFAULT_SETTINGS },
  }

  savedMaterials: DictationMaterial[][] = []
  savedSessions = 0

  async ensurePermission(): Promise<boolean> {
    return true
  }

  async initialize(): Promise<void> {}

  async loadSnapshot(): Promise<DataSnapshot> {
    return structuredClone(this.snapshot)
  }

  async saveMaterials(materials: DictationMaterial[]): Promise<void> {
    if (this.failWrites) throw new Error('磁盘写入失败')
    this.savedMaterials.push(structuredClone(materials))
  }

  async saveSessions(): Promise<void> {
    if (this.failWrites) throw new Error('磁盘写入失败')
    this.savedSessions += 1
  }

  async saveSettings(settings: DictationSettings): Promise<void> {
    if (this.failWrites) throw new Error('磁盘写入失败')
    this.snapshot.settings = { ...settings }
  }

  async saveImage(): Promise<string> {
    return 'images/test.png'
  }

  async readImage(): Promise<Blob> {
    return new Blob(['image'])
  }

  async backupNow(): Promise<string> {
    return '20261116-090000'
  }

  async listBackups(): Promise<BackupInfo[]> {
    return []
  }

  async restoreLatestBackup(): Promise<DataSnapshot> {
    return structuredClone(this.snapshot)
  }
}

function makeMaterial(id = 'material-1'): DictationMaterial {
  return {
    id,
    title: 'Unit 3',
    source: 'manual',
    ocrText: '',
    text: 'apple\npear',
    items: [
      { id: `${id}-item-1`, text: 'apple' },
      { id: `${id}-item-2`, text: 'pear' },
    ],
    imagePath: null,
    createdAt: '2026-11-16T08:00:00.000Z',
    updatedAt: '2026-11-16T08:00:00.000Z',
    useCount: 0,
    lastUsedAt: null,
  }
}

function createFakeStore(storage = new FakeStorage()) {
  return {
    storage,
    store: createAppStore({
      selectFolder: async () => storage,
      getRememberedFolder: async () => null,
      now: () => new Date('2026-11-16T09:00:00.000Z'),
    }),
  }
}

describe('appStore', () => {
  it('loads existing data after choosing a folder', async () => {
    const { storage, store } = createFakeStore()
    storage.snapshot.materials = [makeMaterial()]

    expect(await store.chooseFolder()).toBe(true)
    expect(store.state.folderReady).toBe(true)
    expect(store.state.materials).toHaveLength(1)
    expect(store.state.folderName).toBe('EnglishDictationData')
  })

  it('creates a material and persists parsed items', async () => {
    const { storage, store } = createFakeStore()
    await store.chooseFolder()

    const material = await store.createMaterial({
      title: 'Unit 5',
      text: 'orange\n\ngrape',
      source: 'manual',
      ocrText: '',
      saveImage: false,
    })

    expect(material?.items.map((item) => item.text)).toEqual(['orange', 'grape'])
    expect(store.state.materials).toHaveLength(1)
    expect(storage.savedMaterials.at(-1)?.[0].title).toBe('Unit 5')
  })

  it('keeps the DeepSeek source and raw OCR output', async () => {
    const { storage, store } = createFakeStore()
    await store.chooseFolder()

    const material = await store.createMaterial({
      title: 'Unit 6',
      text: 'cloud\nrain',
      source: 'deepseek-ocr',
      ocrText: 'cloud\nrain',
      ocrRawText: '<｜ref｜>cloud<｜/ref｜>\nrain',
      saveImage: false,
    })

    expect(material?.source).toBe('deepseek-ocr')
    expect(material?.ocrRawText).toBe('<｜ref｜>cloud<｜/ref｜>\nrain')
    expect(storage.savedMaterials.at(-1)?.[0].ocrRawText).toContain('<｜ref｜>')
  })

  it('starts a session and snapshots the current material', async () => {
    const { storage, store } = createFakeStore()
    storage.snapshot.materials = [makeMaterial()]
    await store.chooseFolder()

    const session = await store.startSession('material-1')

    expect(session?.items).toHaveLength(2)
    expect(store.state.sessions).toHaveLength(1)
    expect(store.state.activeSessionId).toBe(session?.id)
    expect(store.state.materials[0].useCount).toBe(1)
    expect(storage.savedSessions).toBe(1)
  })

  it('keeps in-memory changes and exposes save errors', async () => {
    const { storage, store } = createFakeStore()
    await store.chooseFolder()
    storage.failWrites = true

    const saved = await store.saveMaterial(makeMaterial())

    expect(saved).toBe(false)
    expect(store.state.materials).toHaveLength(1)
    expect(store.state.saveState).toBe('error')
    expect(store.state.errorMessage).toContain('磁盘写入失败')
  })
})
