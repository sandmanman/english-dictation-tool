import type {
  DictationMaterial,
  DictationSession,
  DictationSettings,
  GradeStatus,
  ScoreSummary,
  WrongWord,
} from '../types'

export function createSession(
  material: DictationMaterial,
  settings: DictationSettings,
  now: Date,
): DictationSession {
  const orderedItems = [...material.items]
  if (settings.order === 'random') {
    for (let index = orderedItems.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1))
      ;[orderedItems[index], orderedItems[swapIndex]] = [orderedItems[swapIndex], orderedItems[index]]
    }
  }

  return {
    id: crypto.randomUUID(),
    materialId: material.id,
    materialTitle: material.title,
    items: orderedItems.map((item) => ({
      itemId: item.id,
      text: item.text,
      status: 'unmarked',
    })),
    settings: { ...settings },
    startedAt: now.toISOString(),
    dictationCompletedAt: null,
    gradedAt: null,
    state: 'in-progress',
    currentIndex: 0,
  }
}

export function setItemStatus(
  session: DictationSession,
  itemId: string,
  status: GradeStatus,
): DictationSession {
  return {
    ...session,
    items: session.items.map((item) => (
      item.itemId === itemId ? { ...item, status } : item
    )),
  }
}

export function completeDictation(session: DictationSession, now: Date): DictationSession {
  return {
    ...session,
    state: 'grading',
    dictationCompletedAt: now.toISOString(),
  }
}

export function completeGrading(session: DictationSession, now: Date): DictationSession {
  return {
    ...session,
    state: 'completed',
    gradedAt: now.toISOString(),
  }
}

export function scoreSession(session: DictationSession): ScoreSummary {
  const correct = session.items.filter((item) => item.status === 'correct').length
  const wrong = session.items.filter((item) => item.status === 'wrong').length
  const unmarked = session.items.filter((item) => item.status === 'unmarked').length
  const graded = correct + wrong

  return {
    total: session.items.length,
    graded,
    correct,
    wrong,
    unmarked,
    accuracy: graded === 0 ? null : correct / graded,
  }
}

function normalizeWord(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function collectWrongWords(sessions: DictationSession[]): WrongWord[] {
  const words = new Map<string, WrongWord>()

  for (const session of sessions) {
    const occurredAt = session.dictationCompletedAt ?? session.startedAt
    for (const item of session.items) {
      const key = normalizeWord(item.text)
      if (!key) continue

      let word = words.get(key)
      if (!word) {
        word = {
          key,
          text: item.text.trim(),
          attempts: 0,
          wrongCount: 0,
          lastWrongAt: '',
          materialTitles: [],
        }
        words.set(key, word)
      }

      word.attempts += 1
      if (!word.materialTitles.includes(session.materialTitle)) {
        word.materialTitles.push(session.materialTitle)
      }
      if (item.status === 'wrong') {
        word.wrongCount += 1
        if (occurredAt > word.lastWrongAt) {
          word.lastWrongAt = occurredAt
        }
      }
    }
  }

  return [...words.values()]
    .filter((word) => word.wrongCount > 0)
    .sort((left, right) => (
      right.wrongCount - left.wrongCount
      || right.lastWrongAt.localeCompare(left.lastWrongAt)
      || left.text.localeCompare(right.text)
    ))
}
