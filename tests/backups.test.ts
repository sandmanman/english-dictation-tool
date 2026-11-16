import { describe, expect, it } from 'vitest'
import {
  backupFileName,
  createEmptySnapshot,
  parseSnapshotFile,
} from '../src/domain/backups'
import { DEFAULT_SETTINGS } from '../src/domain/defaults'

describe('backupFileName', () => {
  it('creates a filesystem-safe timestamped name', () => {
    expect(backupFileName('library.json', new Date('2026-11-16T08:09:10')))
      .toBe('library-20261116-080910.json')
  })
})

describe('parseSnapshotFile', () => {
  it('rejects unknown data versions', () => {
    expect(() => parseSnapshotFile('library.json', { version: 99, materials: [] }))
      .toThrow('不支持的数据版本')
  })

  it('rejects a malformed settings file', () => {
    expect(() => parseSnapshotFile('settings.json', {
      version: 1,
      settings: { accent: 'fr-FR' },
    })).toThrow('settings.json 数据格式无效')
  })
})

describe('createEmptySnapshot', () => {
  it('creates an empty versioned snapshot', () => {
    const snapshot = createEmptySnapshot(DEFAULT_SETTINGS)
    expect(snapshot.version).toBe(1)
    expect(snapshot.materials).toEqual([])
    expect(snapshot.sessions).toEqual([])
    expect(snapshot.settings).toEqual(DEFAULT_SETTINGS)
  })
})
