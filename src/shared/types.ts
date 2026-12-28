export type Attention = 'unknown' | 'screen' | 'down' | 'away' | 'phone' | 'absent'
export type Verdict = 'on_task' | 'neutral' | 'off_task'
export type Phase = 'focused' | 'yellow' | 'red' | 'recovering'
export type ReasonKind = 'screen' | 'photo' | 'phone' | 'down' | 'away' | 'absent'
export type Level = 1 | 2 | 3
export type Strictness = 'chill' | 'normal' | 'strict'

export type Warning =
  | { id: string; kind: 'speech'; text: string }
  | { id: string; kind: 'clip'; name: string; file: string; mime: string }

export interface Settings {
  warnings: Record<Level, Warning[]>
  strictness: Strictness
  /** Send occasional webcam stills to Claude. Off unless the user opts in. */
  photoCheck: boolean
  paperNotes: boolean
  volume: number
  lastGoals: string
}

export interface SettingsView extends Settings {
  hasApiKey: boolean
}

export interface GoalPlan {
  summary: string
  countsAsWork: string[]
  distractions: string[]
}

export interface AttentionReport {
  attention: Attention
  bookVisible: boolean
}

export interface SessionState {
  running: boolean
  paused: boolean
  phase: Phase
  /** How long the current distraction has lasted. */
  distractedMs: number
  reason: { kind: ReasonKind; label: string } | null
  window: { app: string; title: string; verdict: Verdict | 'checking' } | null
  attention: Attention
  plan: GoalPlan | null
  focusedMs: number
  totalDistractedMs: number
  alerts: number
  /** Something the user should know, such as Claude being unreachable. */
  notice: string | null
}

export interface Api {
  getSettings(): Promise<SettingsView>
  saveSettings(patch: Partial<Settings>): Promise<SettingsView>
  setApiKey(key: string): Promise<SettingsView>
  saveClip(name: string, mime: string, bytes: Uint8Array): Promise<Warning>
  readClip(file: string): Promise<Uint8Array>
  start(goals: string): Promise<void>
  stop(): Promise<void>
  setPaused(paused: boolean): Promise<void>
  allowCurrentWindow(): Promise<void>
  reportAttention(report: AttentionReport): void
  sendPhoto(jpegBase64: string): void
  setOverlayInteractive(on: boolean): void
  onState(cb: (s: SessionState) => void): () => void
  onWarn(cb: (level: Level) => void): () => void
  onWantPhoto(cb: () => void): () => void
}
