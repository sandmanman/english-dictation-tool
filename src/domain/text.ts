import type { MaterialItem } from '../types'

export function parseTextToItems(text: string): MaterialItem[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({
      id: crypto.randomUUID(),
      text: line,
    }))
}
