import { describe, expect, it } from 'vitest'
import { selectEnglishVoice } from '../src/services/tts'

const voices = [
  { name: 'US Default', lang: 'en-US', voiceURI: 'us-default' },
  { name: 'US Premium', lang: 'en-US', voiceURI: 'us-premium' },
  { name: 'UK Default', lang: 'en_GB', voiceURI: 'uk-default' },
  { name: 'Chinese', lang: 'zh-CN', voiceURI: 'zh-default' },
] as SpeechSynthesisVoice[]

describe('selectEnglishVoice', () => {
  it('prefers the voice saved in settings', () => {
    expect(selectEnglishVoice(voices, 'us-premium', 'en-GB')?.voiceURI).toBe('us-premium')
  })

  it('falls back to the requested accent', () => {
    expect(selectEnglishVoice(voices, 'missing', 'en-GB')?.voiceURI).toBe('uk-default')
  })

  it('falls back to another English voice when the accent is absent', () => {
    const onlyUs = voices.filter((voice) => !voice.lang.startsWith('en_GB'))
    expect(selectEnglishVoice(onlyUs, 'missing', 'en-GB')?.voiceURI).toBe('us-default')
  })

  it('returns null when no English voice exists', () => {
    const chinese = voices.filter((voice) => voice.lang.startsWith('zh'))
    expect(selectEnglishVoice(chinese, '', 'en-US')).toBeNull()
  })
})
