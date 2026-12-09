/**
 * 桌面版（Electron）与主进程之间的窄接口定义。
 * 浏览器环境里 `window.desktopBridge` 不存在，所有调用点都会回退到浏览器实现。
 */

export interface DesktopFolderInfo {
  root: string
  name: string
}

export interface DesktopFsError {
  name: string
  message: string
}

export type DesktopFsResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: DesktopFsError }

export interface DesktopDirEntry {
  name: string
  kind: 'file' | 'directory'
}

export interface DesktopFileStat {
  exists: boolean
  isDirectory?: boolean
  isFile?: boolean
  size?: number
  mtimeMs?: number
}

export type DesktopFsOp = 'stat' | 'list' | 'mkdir' | 'read' | 'write' | 'remove'

export interface DesktopFsRequest {
  root: string
  relPath: string
  op: DesktopFsOp
  data?: string | Uint8Array
}

export interface DesktopAppInfo {
  version: string
  electron: string
  chrome: string
  platform: string
}

export interface DesktopBridge {
  readonly isDesktop: true
  appInfo(): Promise<DesktopAppInfo>
  pickDataFolder(): Promise<DesktopFolderInfo | null>
  getRememberedFolder(): Promise<DesktopFolderInfo | null>
  rememberFolder(root: string): Promise<boolean>
  fsCall<T>(request: DesktopFsRequest): Promise<DesktopFsResult<T>>
}

declare global {
  interface Window {
    desktopBridge?: DesktopBridge
  }
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null
  return window.desktopBridge ?? null
}

export function isDesktopApp(): boolean {
  return getDesktopBridge() !== null
}
