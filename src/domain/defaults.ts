import type { DictationSettings } from '../types'

export const DEFAULT_SETTINGS: DictationSettings = {
  accent: 'en-US',
  voiceURI: '',
  rate: 0.8,
  repeats: 2,
  repeatGapSeconds: 1.5,
  writeSeconds: 5,
  order: 'sequential',
}
