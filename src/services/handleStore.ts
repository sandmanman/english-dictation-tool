import { getDesktopBridge } from '../desktop/bridge'
import { desktopRootOf, rememberedDesktopFolder, rememberDesktopFolder } from '../desktop/folderHandles'

const DATABASE_NAME = 'english-dictation-tool'
const STORE_NAME = 'folder-handles'
const FOLDER_HANDLE_KEY = 'data-folder'

function openHandleDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('无法打开目录授权数据库'))
  })
}

export async function getSavedFolderHandle(): Promise<FileSystemDirectoryHandle | null> {
  // 桌面版由主进程记住文件夹路径，无需 IndexedDB 存句柄。
  if (getDesktopBridge()) return rememberedDesktopFolder()

  try {
    const database = await openHandleDatabase()
    return await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly')
      const request = transaction.objectStore(STORE_NAME).get(FOLDER_HANDLE_KEY)
      request.onsuccess = () => resolve((request.result as FileSystemDirectoryHandle | undefined) ?? null)
      request.onerror = () => reject(request.error)
      transaction.oncomplete = () => database.close()
    })
  } catch {
    return null
  }
}

export async function saveFolderHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const desktopRoot = desktopRootOf(handle)
  if (desktopRoot) {
    await rememberDesktopFolder(desktopRoot)
    return
  }

  try {
    const database = await openHandleDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(handle, FOLDER_HANDLE_KEY)
      transaction.oncomplete = () => {
        database.close()
        resolve()
      }
      transaction.onerror = () => reject(transaction.error)
    })
  } catch {
    // The folder remains usable for this session even if the handle cannot be remembered.
  }
}

export async function clearSavedFolderHandle(): Promise<void> {
  try {
    const database = await openHandleDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).delete(FOLDER_HANDLE_KEY)
      transaction.oncomplete = () => {
        database.close()
        resolve()
      }
      transaction.onerror = () => reject(transaction.error)
    })
  } catch {
    // Nothing to clear if browser storage is unavailable.
  }
}
