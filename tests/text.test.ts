import { describe, expect, it } from 'vitest'
import { parseTextToItems } from '../src/domain/text'

describe('parseTextToItems', () => {
  it('keeps one non-empty line per item and preserves order', () => {
    expect(parseTextToItems(' apple \n\n pear\r\n  orange  ').map((item) => item.text))
      .toEqual(['apple', 'pear', 'orange'])
  })

  it('preserves duplicate lines', () => {
    expect(parseTextToItems('apple\napple').map((item) => item.text))
      .toEqual(['apple', 'apple'])
  })

  it('returns no items for blank input', () => {
    expect(parseTextToItems(' \n\r\n ')).toEqual([])
  })
})
