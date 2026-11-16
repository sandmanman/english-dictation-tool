const CONSENT_KEY = 'english-dictation-tool:deepseek-ocr-consent:v1'

interface ConsentStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function browserStorage(): ConsentStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function hasDeepSeekUploadConsent(
  storage: ConsentStorage | null = browserStorage(),
): boolean {
  return storage?.getItem(CONSENT_KEY) === 'accepted'
}

export function grantDeepSeekUploadConsent(
  storage: ConsentStorage | null = browserStorage(),
): void {
  storage?.setItem(CONSENT_KEY, 'accepted')
}
