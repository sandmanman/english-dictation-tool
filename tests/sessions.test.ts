import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/domain/defaults'
import {
  collectWrongWords,
  completeDictation,
  completeGrading,
  createSession,
  scoreSession,
  setItemStatus,
} from '../src/domain/sessions'
import type { DictationMaterial, DictationSession } from '../src/types'

function makeMaterial(): DictationMaterial {
  return {
    id: 'material-1',
    title: 'Unit 3',
    source: 'manual',
    ocrText: '',
    text: 'apple\npear',
    items: [
      { id: 'item-1', text: 'apple' },
      { id: 'item-2', text: 'pear' },
    ],
    imagePath: null,
    createdAt: '2026-11-16T08:00:00.000Z',
    updatedAt: '2026-11-16T08:00:00.000Z',
    useCount: 0,
    lastUsedAt: null,
  }
}

function makeSession(
  id: string,
  title: string,
  statuses: Array<'correct' | 'wrong' | 'unmarked'>,
): DictationSession {
  return {
    id,
    materialId: `material-${id}`,
    materialTitle: title,
    items: statuses.map((status, index) => ({
      itemId: `item-${index}`,
      text: index === 0 ? 'Apple' : 'pear',
      status,
    })),
    settings: { ...DEFAULT_SETTINGS },
    startedAt: '2026-11-16T08:00:00.000Z',
    dictationCompletedAt: '2026-11-16T08:10:00.000Z',
    gradedAt: null,
    state: 'grading',
    currentIndex: 1,
  }
}

describe('createSession', () => {
  it('copies settings and item snapshots', () => {
    const material = makeMaterial()
    const settings = { ...DEFAULT_SETTINGS }
    const session = createSession(material, settings, new Date('2026-11-16T09:00:00.000Z'))

    material.items[0].text = 'changed'
    settings.rate = 1.2

    expect(session.items.map((item) => item.text)).toEqual(['apple', 'pear'])
    expect(session.settings.rate).toBe(0.8)
    expect(session.state).toBe('in-progress')
    expect(session.startedAt).toBe('2026-11-16T09:00:00.000Z')
  })
})

describe('scoreSession', () => {
  it('uses graded items as the accuracy denominator', () => {
    const session = makeSession('1', 'Unit 3', ['correct', 'wrong', 'unmarked'])
    expect(scoreSession(session)).toEqual({
      total: 3,
      graded: 2,
      correct: 1,
      wrong: 1,
      unmarked: 1,
      accuracy: 0.5,
    })
  })

  it('returns no accuracy before grading', () => {
    const session = makeSession('1', 'Unit 3', ['unmarked', 'unmarked'])
    expect(scoreSession(session).accuracy).toBeNull()
  })
})

describe('setItemStatus', () => {
  it('returns a new session without mutating the original', () => {
    const session = makeSession('1', 'Unit 3', ['unmarked', 'unmarked'])
    const updated = setItemStatus(session, 'item-0', 'correct')

    expect(session.items[0].status).toBe('unmarked')
    expect(updated.items[0].status).toBe('correct')
  })
})

describe('session completion', () => {
  it('moves through grading and completed states', () => {
    const session = makeSession('1', 'Unit 3', ['correct', 'wrong'])
    const grading = completeDictation(session, new Date('2026-11-16T09:10:00.000Z'))
    const completed = completeGrading(grading, new Date('2026-11-16T09:15:00.000Z'))

    expect(grading.state).toBe('grading')
    expect(grading.dictationCompletedAt).toBe('2026-11-16T09:10:00.000Z')
    expect(completed.state).toBe('completed')
    expect(completed.gradedAt).toBe('2026-11-16T09:15:00.000Z')
  })
})

describe('collectWrongWords', () => {
  it('aggregates wrong items case-insensitively across sessions', () => {
    const first = makeSession('1', 'Unit 3', ['wrong', 'wrong'])
    const second = makeSession('2', 'Unit 4', ['wrong', 'correct'])
    second.startedAt = '2026-11-17T08:00:00.000Z'
    second.dictationCompletedAt = '2026-11-17T08:10:00.000Z'

    const words = collectWrongWords([first, second])
    const apple = words.find((word) => word.key === 'apple')
    const pear = words.find((word) => word.key === 'pear')

    expect(apple).toMatchObject({
      text: 'Apple',
      attempts: 2,
      wrongCount: 2,
      lastWrongAt: '2026-11-17T08:10:00.000Z',
    })
    expect(apple?.materialTitles).toEqual(['Unit 3', 'Unit 4'])
    expect(pear).toMatchObject({ attempts: 2, wrongCount: 1 })
  })

  it('only returns items that were wrong at least once', () => {
    const session = makeSession('1', 'Unit 3', ['correct'])
    expect(collectWrongWords([session])).toEqual([])
  })
})
