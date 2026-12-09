import { computed, markRaw, reactive } from 'vue'
import { DEFAULT_SETTINGS } from '../domain/defaults'
import { collectWrongWords, completeDictation, completeGrading, createSession } from '../domain/sessions'
import { parseTextToItems } from '../domain/text'
import {
  chooseDataFolder,
  getRememberedFolder,
  type FolderStorage,
} from '../services/fsStorage'
import type {
  AppView,
  BackupInfo,
  DataSnapshot,
  DictationMaterial,
  DictationSession,
  DictationSettings,
  MaterialSource,
  WrongWord,
} from '../types'

export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

interface AppStoreDependencies {
  selectFolder: () => Promise<FolderStorage>
  getRememberedFolder: () => Promise<FolderStorage | null>
  now: () => Date
}

export interface NewMaterialInput {
  title: string
  text: string
  source: MaterialSource
  ocrText: string
  ocrRawText?: string
  image?: Blob
  saveImage: boolean
}

const defaultDependencies: AppStoreDependencies = {
  selectFolder: chooseDataFolder,
  getRememberedFolder,
  now: () => new Date(),
}

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 用户在选择文件夹的对话框里点了取消，不算出错。 */
function isCancelError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function formatTitle(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} `
    + `${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function extensionFor(blob: Blob): string {
  const type = blob.type.toLowerCase()
  if (type === 'image/jpeg') return 'jpg'
  if (type === 'image/webp') return 'webp'
  return 'png'
}

export function createAppStore(overrides: Partial<AppStoreDependencies> = {}) {
  const dependencies: AppStoreDependencies = { ...defaultDependencies, ...overrides }
  const state = reactive({
    initializing: true,
    storage: null as FolderStorage | null,
    folderReady: false,
    needsPermission: false,
    folderName: '',
    materials: [] as DictationMaterial[],
    sessions: [] as DictationSession[],
    settings: { ...DEFAULT_SETTINGS } as DictationSettings,
    activeSessionId: null as string | null,
    currentView: 'new' as AppView,
    saveState: 'idle' as SaveState,
    errorMessage: '',
    lastSavedAt: null as string | null,
    backups: [] as BackupInfo[],
    lastBackupBatch: '',
  })

  const activeSession = computed(() => (
    state.sessions.find((session) => session.id === state.activeSessionId) ?? null
  ))
  const wrongWords = computed(() => collectWrongWords(state.sessions))

  function setSaving(): void {
    state.saveState = 'saving'
    state.errorMessage = ''
  }

  function setSaved(): void {
    state.saveState = 'saved'
    state.lastSavedAt = dependencies.now().toISOString()
    state.errorMessage = ''
  }

  function setError(error: unknown): void {
    state.saveState = 'error'
    state.errorMessage = messageFrom(error)
    if (
      error instanceof DOMException
      && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
    ) {
      state.needsPermission = true
    }
  }

  function requireStorage(): FolderStorage {
    if (!state.storage) throw new Error('尚未选择数据文件夹')
    if (!state.folderReady) throw new Error('数据文件夹尚未授权')
    return state.storage
  }

  function currentSnapshot(): DataSnapshot {
    return {
      version: 1,
      materials: plain(state.materials),
      sessions: plain(state.sessions),
      settings: { ...state.settings },
    }
  }

  async function refreshBackups(): Promise<void> {
    if (!state.storage || !state.folderReady) return
    try {
      state.backups = await state.storage.listBackups()
    } catch (error) {
      setError(error)
    }
  }

  async function connect(storage: FolderStorage, requestPermission: boolean): Promise<boolean> {
    state.storage = markRaw(storage)
    state.folderName = storage.folderName
    try {
      setSaving()
      const granted = await storage.ensurePermission(requestPermission)
      state.needsPermission = !granted
      if (!granted) {
        state.folderReady = false
        state.saveState = 'idle'
        return false
      }

      await storage.initialize(DEFAULT_SETTINGS)
      const snapshot = await storage.loadSnapshot()
      state.materials = snapshot.materials
      state.sessions = snapshot.sessions
      state.settings = snapshot.settings
      state.folderReady = true
      state.saveState = 'idle'
      state.errorMessage = ''
      await refreshBackups()
      return true
    } catch (error) {
      state.folderReady = false
      setError(error)
      return false
    }
  }

  async function initialize(): Promise<void> {
    state.initializing = true
    try {
      const storage = await dependencies.getRememberedFolder()
      if (storage) await connect(storage, false)
    } catch (error) {
      setError(error)
    } finally {
      state.initializing = false
    }
  }

  async function chooseFolder(): Promise<boolean> {
    try {
      const storage = await dependencies.selectFolder()
      return await connect(storage, true)
    } catch (error) {
      if (isCancelError(error)) return false
      setError(error)
      return false
    }
  }

  async function reconnect(): Promise<boolean> {
    if (!state.storage) return false
    return connect(state.storage, true)
  }

  async function saveMaterials(): Promise<boolean> {
    try {
      setSaving()
      await requireStorage().saveMaterials(plain(state.materials))
      setSaved()
      return true
    } catch (error) {
      setError(error)
      return false
    }
  }

  async function saveSessions(): Promise<boolean> {
    try {
      setSaving()
      await requireStorage().saveSessions(plain(state.sessions))
      setSaved()
      return true
    } catch (error) {
      setError(error)
      return false
    }
  }

  async function saveMaterial(material: DictationMaterial): Promise<boolean> {
    const existingIndex = state.materials.findIndex((item) => item.id === material.id)
    const updated = { ...material, updatedAt: dependencies.now().toISOString() }
    if (existingIndex >= 0) {
      state.materials.splice(existingIndex, 1, updated)
    } else {
      state.materials.unshift(updated)
    }
    return saveMaterials()
  }

  async function createMaterial(input: NewMaterialInput): Promise<DictationMaterial | null> {
    const items = parseTextToItems(input.text)
    if (items.length === 0) {
      setError(new Error('请至少输入一道有效题目'))
      return null
    }

    try {
      const storage = requireStorage()
      let imagePath: string | null = null
      if (input.saveImage && input.image) {
        setSaving()
        imagePath = await storage.saveImage(input.image, extensionFor(input.image))
      }
      const now = dependencies.now().toISOString()
      const material: DictationMaterial = {
        id: crypto.randomUUID(),
        title: input.title.trim() || formatTitle(dependencies.now()),
        source: input.source,
        ocrText: input.ocrText,
        ocrRawText: input.ocrRawText?.trim() || undefined,
        text: input.text,
        items,
        imagePath,
        createdAt: now,
        updatedAt: now,
        useCount: 0,
        lastUsedAt: null,
      }
      state.materials.unshift(material)
      const saved = await saveMaterials()
      return saved ? material : null
    } catch (error) {
      setError(error)
      return null
    }
  }

  async function deleteMaterial(materialId: string): Promise<boolean> {
    state.materials = state.materials.filter((material) => material.id !== materialId)
    return saveMaterials()
  }

  async function duplicateMaterial(materialId: string): Promise<DictationMaterial | null> {
    const original = state.materials.find((material) => material.id === materialId)
    if (!original) return null
    const now = dependencies.now().toISOString()
    const copy: DictationMaterial = {
      ...original,
      id: crypto.randomUUID(),
      title: `${original.title} 副本`,
      items: original.items.map((item) => ({ ...item, id: crypto.randomUUID() })),
      createdAt: now,
      updatedAt: now,
      useCount: 0,
      lastUsedAt: null,
    }
    state.materials.unshift(copy)
    return (await saveMaterials()) ? copy : null
  }

  async function startSession(materialId: string): Promise<DictationSession | null> {
    const material = state.materials.find((item) => item.id === materialId)
    if (!material) {
      setError(new Error('找不到选中的默写资料'))
      return null
    }

    const now = dependencies.now()
    const session = createSession(material, state.settings, now)
    const updatedMaterial: DictationMaterial = {
      ...material,
      useCount: material.useCount + 1,
      lastUsedAt: now.toISOString(),
    }
    state.materials.splice(state.materials.indexOf(material), 1, updatedMaterial)
    state.sessions.unshift(session)
    state.activeSessionId = session.id
    state.currentView = 'dictation'

    try {
      setSaving()
      const storage = requireStorage()
      await storage.saveMaterials(plain(state.materials))
      await storage.saveSessions(plain(state.sessions))
      setSaved()
    } catch (error) {
      setError(error)
    }
    return session
  }

  async function saveSession(session: DictationSession): Promise<boolean> {
    const index = state.sessions.findIndex((item) => item.id === session.id)
    if (index >= 0) {
      state.sessions.splice(index, 1, session)
    } else {
      state.sessions.unshift(session)
    }
    return saveSessions()
  }

  async function finishDictation(session: DictationSession): Promise<DictationSession> {
    const updated = completeDictation(session, dependencies.now())
    state.activeSessionId = updated.id
    state.currentView = 'grading'
    await saveSession(updated)
    return updated
  }

  async function finishGrading(session: DictationSession): Promise<DictationSession> {
    const updated = completeGrading(session, dependencies.now())
    await saveSession(updated)
    return updated
  }

  function openSession(sessionId: string): void {
    const session = state.sessions.find((item) => item.id === sessionId)
    if (!session) return
    state.activeSessionId = session.id
    state.currentView = session.state === 'in-progress' ? 'dictation' : 'grading'
  }

  async function deleteSession(sessionId: string): Promise<boolean> {
    state.sessions = state.sessions.filter((session) => session.id !== sessionId)
    if (state.activeSessionId === sessionId) state.activeSessionId = null
    return saveSessions()
  }

  async function saveSettings(settings: DictationSettings): Promise<boolean> {
    state.settings = { ...settings }
    try {
      setSaving()
      await requireStorage().saveSettings(plain(state.settings))
      setSaved()
      return true
    } catch (error) {
      setError(error)
      return false
    }
  }

  async function createWrongWordSession(words: WrongWord[]): Promise<DictationSession | null> {
    if (words.length === 0) {
      setError(new Error('请至少选择一个错词'))
      return null
    }
    const material = await createMaterial({
      title: `错词默写 ${formatTitle(dependencies.now())}`,
      text: words.map((word) => word.text).join('\n'),
      source: 'manual',
      ocrText: '',
      saveImage: false,
    })
    if (!material) return null
    return startSession(material.id)
  }

  async function backupNow(): Promise<boolean> {
    try {
      setSaving()
      const storage = requireStorage()
      state.lastBackupBatch = await storage.backupNow(currentSnapshot())
      await refreshBackups()
      setSaved()
      return true
    } catch (error) {
      setError(error)
      return false
    }
  }

  async function restoreLatestBackup(): Promise<boolean> {
    try {
      setSaving()
      const storage = requireStorage()
      const safetyBatch = await storage.backupNow(currentSnapshot())
      const restored = await storage.restoreLatestBackup(safetyBatch)
      await storage.saveMaterials(restored.materials)
      await storage.saveSessions(restored.sessions)
      await storage.saveSettings(restored.settings)
      state.materials = restored.materials
      state.sessions = restored.sessions
      state.settings = restored.settings
      state.activeSessionId = null
      state.currentView = 'library'
      await refreshBackups()
      setSaved()
      return true
    } catch (error) {
      setError(error)
      return false
    }
  }

  function navigate(view: AppView): void {
    state.currentView = view
  }

  function clearError(): void {
    state.errorMessage = ''
    if (state.saveState === 'error') state.saveState = 'idle'
  }

  return {
    state,
    activeSession,
    wrongWords,
    initialize,
    chooseFolder,
    reconnect,
    saveMaterial,
    createMaterial,
    deleteMaterial,
    duplicateMaterial,
    startSession,
    saveSession,
    finishDictation,
    finishGrading,
    openSession,
    deleteSession,
    saveSettings,
    createWrongWordSession,
    backupNow,
    restoreLatestBackup,
    refreshBackups,
    navigate,
    clearError,
  }
}

const singletonStore = createAppStore()

export function useAppStore() {
  return singletonStore
}
