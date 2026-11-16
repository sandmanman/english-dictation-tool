import type { DataSnapshot, DictationSettings } from '../types'

export const DATA_VERSION = 1 as const

type DataFileName = 'library.json' | 'sessions.json' | 'settings.json'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSettings(value: unknown): value is DictationSettings {
  if (!isRecord(value)) return false
  return (
    (value.accent === 'en-US' || value.accent === 'en-GB')
    && typeof value.voiceURI === 'string'
    && typeof value.rate === 'number'
    && Number.isFinite(value.rate)
    && typeof value.repeats === 'number'
    && Number.isInteger(value.repeats)
    && typeof value.repeatGapSeconds === 'number'
    && Number.isFinite(value.repeatGapSeconds)
    && typeof value.writeSeconds === 'number'
    && Number.isInteger(value.writeSeconds)
    && (value.order === 'sequential' || value.order === 'random')
  )
}

export function createEmptySnapshot(settings: DictationSettings): DataSnapshot {
  return {
    version: DATA_VERSION,
    materials: [],
    sessions: [],
    settings: { ...settings },
  }
}

export function parseSnapshotFile(
  fileName: DataFileName,
  value: unknown,
): unknown {
  if (!isRecord(value) || value.version !== DATA_VERSION) {
    throw new Error('不支持的数据版本')
  }

  if (fileName === 'library.json') {
    if (!Array.isArray(value.materials)) {
      throw new Error('library.json 数据格式无效')
    }
    return value
  }

  if (fileName === 'sessions.json') {
    if (!Array.isArray(value.sessions)) {
      throw new Error('sessions.json 数据格式无效')
    }
    return value
  }

  if (!isSettings(value.settings)) {
    throw new Error('settings.json 数据格式无效')
  }
  return value
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function backupBatchName(now: Date): string {
  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('')
}

export function backupFileName(fileName: string, now: Date): string {
  return fileName.replace(/\.json$/i, `-${backupBatchName(now)}.json`)
}
