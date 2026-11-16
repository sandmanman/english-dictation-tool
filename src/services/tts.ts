import type { Accent } from '../types'

export interface SpeakOptions {
  voiceURI: string
  rate: number
}

function isEnglish(voice: SpeechSynthesisVoice): boolean {
  return voice.lang.toLowerCase().replace('_', '-').startsWith('en')
}

function normalizeLanguage(language: string): string {
  return language.toLowerCase().replace('_', '-')
}

export function selectEnglishVoice(
  voices: SpeechSynthesisVoice[],
  preferredURI: string,
  accent: Accent,
): SpeechSynthesisVoice | null {
  const english = voices.filter(isEnglish)
  const normalizedAccent = normalizeLanguage(accent)
  return english.find((voice) => voice.voiceURI === preferredURI)
    ?? english.find((voice) => normalizeLanguage(voice.lang) === normalizedAccent)
    ?? english.find((voice) => normalizeLanguage(voice.lang).startsWith('en'))
    ?? null
}

export async function loadEnglishVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!('speechSynthesis' in window)) return []
  const available = (): SpeechSynthesisVoice[] => (
    window.speechSynthesis.getVoices().filter(isEnglish)
  )

  const immediate = available()
  if (immediate.length > 0) return immediate

  return new Promise((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      window.speechSynthesis.removeEventListener('voiceschanged', onVoicesChanged)
      resolve(available())
    }
    const onVoicesChanged = (): void => finish()
    const timer = window.setTimeout(finish, 2500)
    window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged)
  })
}

let cancelActiveSpeech: (() => void) | null = null

export function cancelSpeech(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
  try {
    window.speechSynthesis.cancel()
  } catch {
    // Some browsers throw when cancel is called before the engine is ready.
  }
  const cancel = cancelActiveSpeech
  cancelActiveSpeech = null
  cancel?.()
}

export function speak(text: string, options: SpeakOptions): Promise<void> {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    return Promise.reject(new Error('当前浏览器不支持英文朗读'))
  }

  cancelSpeech()

  return new Promise((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text)
    const voice = selectEnglishVoice(
      window.speechSynthesis.getVoices(),
      options.voiceURI,
      'en-US',
    )
    if (voice) {
      utterance.voice = voice
      utterance.lang = voice.lang
    }
    utterance.rate = Math.min(1.5, Math.max(0.5, options.rate))

    let settled = false
    const cleanup = (): void => {
      window.clearTimeout(watchdog)
      if (cancelActiveSpeech === cancel) cancelActiveSpeech = null
    }
    const succeed = (): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const cancel = (): void => succeed()

    utterance.onend = succeed
    utterance.onerror = (event) => {
      if (event.error === 'interrupted' || event.error === 'canceled') {
        succeed()
      } else {
        fail(new Error(`朗读失败：${event.error || '未知错误'}`))
      }
    }

    cancelActiveSpeech = cancel
    const watchdog = window.setTimeout(
      () => {
        try {
          window.speechSynthesis.cancel()
        } catch {
          // Ignore engine cancellation errors.
        }
        fail(new Error('朗读超时，请重试或更换系统英文语音'))
      },
      Math.max(10_000, text.length * 500),
    )

    try {
      window.speechSynthesis.speak(utterance)
    } catch (error) {
      fail(error instanceof Error ? error : new Error('无法开始朗读'))
    }
  })
}
