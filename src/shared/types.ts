export type Attention = 'unknown' | 'screen' | 'down' | 'away' | 'phone' | 'absent'
export type Verdict = 'on_task' | 'neutral' | 'off_task'
export type Phase = 'focused' | 'yellow' | 'red' | 'recovering'
export type ReasonKind = 'screen' | 'stalling' | 'photo' | 'phone' | 'down' | 'away' | 'absent'
export type Level = 1 | 2 | 3
export type Strictness = 'chill' | 'normal' | 'strict'

export type Warning =
  | { id: string; kind: 'speech'; text: string }
  | {
      id: string
      kind: 'clip'
      name: string
      file: string
      mime: string
      /** Set on lines a friend sent. */
      from?: string
      /** A friend's line stays a surprise until it has gone off once. */
      unheard?: boolean
    }

export interface Settings {
  warnings: Record<Level, Warning[]>
  strictness: Strictness
  /** Send occasional webcam stills to Claude. Off unless the user opts in. */
  photoCheck: boolean
  paperNotes: boolean
  volume: number
  lastGoals: string
  /** Shown to friends on the recording page. */
  myName: string
}

/** Warnings are left out because friends' lines can arrive at any time. They change one at a time instead. */
export type Preferences = Omit<Settings, 'warnings'>

export interface InviteView {
  id: string
  url: string
  expiresAt: number
}

export interface SettingsView extends Settings {
  invites: InviteView[]
  /** False on a Mac until the user has let the app use the camera. */
  cameraAllowed: boolean
  /** macOS won't let the app read window titles until the user allows it. */
  needsScreenAccess: boolean
  /** A newer version to download by hand. Only on a Mac, since Windows updates itself. */
  newVersion: string | null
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
  saveSettings(patch: Partial<Preferences>): Promise<SettingsView>
  addSpeech(level: Level, text: string): Promise<SettingsView>
  addClip(level: Level, name: string, mime: string, bytes: Uint8Array): Promise<SettingsView>
  removeWarning(id: string): Promise<SettingsView>
  markHeard(id: string): Promise<SettingsView>
  readClip(file: string): Promise<Uint8Array>
  createInvite(myName: string): Promise<SettingsView>
  copyInvite(id: string): Promise<void>
  cancelInvite(id: string): Promise<SettingsView>
  /** Asks for the camera if macOS hasn't asked yet, and says whether the app may use it. */
  askForCamera(): Promise<boolean>
  /** Opens the macOS page where the user can let the app read window titles. */
  openScreenAccess(): Promise<void>
  start(goals: string): Promise<void>
  stop(): Promise<void>
  setPaused(paused: boolean): Promise<void>
  allowCurrentWindow(): Promise<void>
  reportAttention(report: AttentionReport): void
  sendPhoto(jpegBase64: string): void
  setOverlayInteractive(on: boolean): void
  onSettings(cb: (s: SettingsView) => void): () => void
  onState(cb: (s: SessionState) => void): () => void
  onWarn(cb: (level: Level) => void): () => void
  onWantPhoto(cb: () => void): () => void
}
