export type MaterialSource = 'manual' | 'local-ocr' | 'deepseek-ocr'
export type GradeStatus = 'correct' | 'wrong' | 'unmarked'
export type SessionState = 'in-progress' | 'grading' | 'completed'
export type Accent = 'en-US' | 'en-GB'
export type PlayOrder = 'sequential' | 'random'

export interface MaterialItem {
  id: string
  text: string
}

export interface DictationMaterial {
  id: string
  title: string
  source: MaterialSource
  ocrText: string
  ocrRawText?: string
  text: string
  items: MaterialItem[]
  imagePath: string | null
  createdAt: string
  updatedAt: string
  useCount: number
  lastUsedAt: string | null
}

export interface DictationSettings {
  accent: Accent
  voiceURI: string
  rate: number
  repeats: number
  repeatGapSeconds: number
  writeSeconds: number
  order: PlayOrder
}

export interface SessionResult {
  itemId: string
  text: string
  status: GradeStatus
}

export interface DictationSession {
  id: string
  materialId: string
  materialTitle: string
  items: SessionResult[]
  settings: DictationSettings
  startedAt: string
  dictationCompletedAt: string | null
  gradedAt: string | null
  state: SessionState
  currentIndex: number
}

export interface ScoreSummary {
  total: number
  graded: number
  correct: number
  wrong: number
  unmarked: number
  accuracy: number | null
}

export interface WrongWord {
  key: string
  text: string
  attempts: number
  wrongCount: number
  lastWrongAt: string
  materialTitles: string[]
}

export interface DataSnapshot {
  version: 1
  materials: DictationMaterial[]
  sessions: DictationSession[]
  settings: DictationSettings
}

export interface BackupInfo {
  name: string
  createdAt: string
}

export interface OcrImportPayload {
  text: string
  rawText: string
  imageFile: File
  originalPreview: string
}

export type AppView =
  | 'new'
  | 'library'
  | 'sessions'
  | 'wrong-words'
  | 'settings'
  | 'dictation'
  | 'grading'
