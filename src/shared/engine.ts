import type { Attention, Level, Phase, ReasonKind, Strictness, Verdict } from './types'

export interface EngineInput {
  attention: Attention
  bookVisible: boolean
  paperNotes: boolean
  screen: Verdict | 'checking' | null
  /** Claude's read of the latest webcam still, while it is still fresh. */
  photo: 'clear' | 'distracted' | null
}

export interface EngineOutput {
  phase: Phase
  distractedMs: number
  reason: ReasonKind | null
  warn: Level | null
}

/** How long each distraction is tolerated before the timer appears. */
const GRACE_MS: Record<ReasonKind, number> = {
  screen: 1_500,
  stalling: 0,
  photo: 500,
  phone: 3_000,
  away: 5_000,
  down: 10_000,
  absent: 15_000
}
const GRACE_SCALE: Record<Strictness, number> = { chill: 1.7, normal: 1, strict: 0.6 }

/** How long to put up with windows that are neither work nor clearly a distraction, such as email. */
const STALL_MS = 45_000

const RED_AFTER_MS = 10_000
const WARN_AT: [number, Level][] = [[0, 1], [12_000, 2], [26_000, 3]]
const WARN_REPEAT_MS = 15_000
const BACK_TO_WORK_MS = 1_200
const GREEN_FOR_MS = 3_000
const RELAPSE_MS = 800
/** Caps a tick so that a sleeping laptop is not counted as distraction. */
const MAX_TICK_MS = 1_000

export function findReason(i: EngineInput): ReasonKind | null {
  if (i.screen === 'off_task') return 'screen'
  if (i.photo === 'clear') return null
  if (i.photo === 'distracted') return 'photo'
  switch (i.attention) {
    case 'phone':
    case 'away':
    case 'absent':
      return i.attention
    case 'down':
      return i.paperNotes || i.bookVisible ? null : 'down'
    default:
      return null
  }
}

export class DistractionEngine {
  focusedMs = 0
  totalDistractedMs = 0
  alerts = 0

  private phase: Phase = 'focused'
  private reason: ReasonKind | null = null
  /** Builds while distracted and drains when not, so one flickering frame changes nothing. */
  private suspicionMs = 0
  private distractedMs = 0
  private alertMs = 0
  private calmMs = 0
  private relapseMs = 0
  private warningsGiven = 0
  /** Builds in neutral windows and drains twice as fast during real work. */
  private idleMs = 0
  private last: number | null = null

  constructor(private strictness: Strictness = 'normal') {}

  step(now: number, input: EngineInput): EngineOutput {
    const dt = this.last === null ? 0 : Math.min(Math.max(now - this.last, 0), MAX_TICK_MS)
    this.last = now
    const reason = this.reasonFor(input, dt)
    let warn: Level | null = null

    if (this.phase === 'focused') {
      this.suspicionMs = Math.max(0, this.suspicionMs + (reason ? dt : -2 * dt))
      if (reason) this.reason = reason
      if (reason && this.suspicionMs >= GRACE_MS[reason] * GRACE_SCALE[this.strictness]) {
        this.phase = reason === 'screen' ? 'red' : 'yellow'
        this.distractedMs = this.suspicionMs
        this.totalDistractedMs += this.suspicionMs
        this.focusedMs = Math.max(0, this.focusedMs - this.suspicionMs + dt)
        this.alertMs = this.calmMs = this.warningsGiven = 0
        this.alerts++
        warn = this.nextWarning()
      } else {
        this.focusedMs += dt
      }
    } else if (this.phase === 'recovering') {
      this.calmMs += dt
      this.focusedMs += dt
      this.relapseMs = reason ? this.relapseMs + dt : 0
      if (reason && this.relapseMs >= RELAPSE_MS) {
        // Same episode: the clock and the escalation carry on where they were.
        this.phase = reason === 'screen' || this.alertMs >= RED_AFTER_MS ? 'red' : 'yellow'
        this.reason = reason
        this.calmMs = 0
      } else if (!reason && this.calmMs >= GREEN_FOR_MS) {
        this.phase = 'focused'
        this.reason = null
        this.suspicionMs = this.distractedMs = 0
      }
    } else {
      this.alertMs += dt
      this.distractedMs += dt
      this.totalDistractedMs += dt
      if (reason) {
        this.calmMs = 0
        this.reason = reason
        if (reason === 'screen' || this.alertMs >= RED_AFTER_MS) this.phase = 'red'
        warn = this.nextWarning()
      } else {
        this.calmMs += dt
        if (this.calmMs >= BACK_TO_WORK_MS) {
          this.phase = 'recovering'
          this.calmMs = this.relapseMs = 0
        }
      }
    }

    return {
      phase: this.phase,
      distractedMs: this.distractedMs,
      reason: this.phase === 'focused' ? null : this.reason,
      warn
    }
  }

  private reasonFor(input: EngineInput, dt: number): ReasonKind | null {
    const limit = STALL_MS * GRACE_SCALE[this.strictness]
    const onPaper = input.attention === 'down' && (input.paperNotes || input.bookVisible)
    if (input.screen === 'neutral' && !onPaper) this.idleMs = Math.min(limit, this.idleMs + dt)
    else if (input.screen === 'on_task') this.idleMs = Math.max(0, this.idleMs - 2 * dt)

    const reason = findReason(input)
    if (reason) return reason
    if (input.screen === 'neutral' && !onPaper && this.idleMs >= limit) return 'stalling'
    // Hopping to another page isn't going back to work until that page turns out to be work.
    const alerting = this.phase === 'yellow' || this.phase === 'red'
    const onScreen = this.reason === 'screen' || this.reason === 'stalling'
    return input.screen === 'checking' && alerting && onScreen ? this.reason : null
  }

  private nextWarning(): Level | null {
    const n = this.warningsGiven
    const [dueAt, level]: [number, Level] =
      n < WARN_AT.length
        ? WARN_AT[n]
        : [WARN_AT[WARN_AT.length - 1][0] + (n - WARN_AT.length + 1) * WARN_REPEAT_MS, 3]
    if (this.alertMs < dueAt) return null
    this.warningsGiven++
    return level
  }
}
