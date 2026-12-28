import { activeWindow } from 'get-windows'
import { DistractionEngine } from '../shared/engine'
import type { AttentionReport, GoalPlan, Level, ReasonKind, SessionState, Settings, Verdict } from '../shared/types'
import { guessVerdict, windowKey } from '../shared/windows'
import { Claude, explainFailure } from './claude'

const TICK_MS = 250
const WINDOW_POLL_MS = 1_000
/** A title must hold still this long before Claude is asked about it. */
const SETTLE_MS = 1_000
const RETRY_CLAUDE_MS = 30_000
const ATTENTION_STALE_MS = 3_000
const PHOTO_ROUTINE_MS = 60_000
const PHOTO_SUSPICIOUS_MS = 20_000
const PHOTO_VALID_MS = 25_000

const LABELS: Record<Exclude<ReasonKind, 'screen' | 'photo'>, string> = {
  phone: 'On your phone',
  down: 'Looking down',
  away: 'Looking away',
  absent: 'Gone missing'
}

export const IDLE: SessionState = {
  running: false, paused: false, phase: 'focused', distractedMs: 0, reason: null, window: null,
  attention: 'unknown', plan: null, focusedMs: 0, totalDistractedMs: 0, alerts: 0, notice: null
}

interface Judged {
  verdict: Verdict
  label: string
}

interface Hooks {
  onState(state: SessionState): void
  onWarn(level: Level): void
  onWantPhoto(): void
}

export class Session {
  private engine: DistractionEngine
  private plan: GoalPlan | null = null
  private notice: string | null = null
  private paused = false
  private stopped = false

  private judged = new Map<string, Judged>()
  private current: { key: string; app: string; title: string; since: number } | null = null
  private asking = false
  private claudeDownUntil = 0

  private report: AttentionReport = { attention: 'unknown', bookVisible: false }
  private reportedAt = 0

  private photo: { distracted: boolean; label: string; at: number } | null = null
  private photoAskedAt = Date.now()
  private photoBusy = false

  private timers: NodeJS.Timeout[]

  constructor(
    private goals: string,
    private settings: Settings,
    private claude: Claude,
    private hooks: Hooks
  ) {
    this.engine = new DistractionEngine(settings.strictness)
    this.timers = [
      setInterval(() => this.tick(), TICK_MS),
      setInterval(() => void this.pollWindow(), WINDOW_POLL_MS)
    ]
    void this.makePlan()
  }

  stop(): void {
    this.stopped = true
    this.timers.forEach(clearInterval)
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    this.photo = null
  }

  allowCurrentWindow(): void {
    if (this.current) this.judged.set(this.current.key, { verdict: 'on_task', label: this.current.title })
  }

  setAttention(report: AttentionReport): void {
    this.report = report
    this.reportedAt = Date.now()
  }

  async judgePhoto(jpegBase64: string): Promise<void> {
    if (!this.settings.photoCheck || this.paused || this.photoBusy) return
    this.photoBusy = true
    try {
      this.photo = { ...(await this.claude.judgePhoto(this.goals, this.plan, jpegBase64)), at: Date.now() }
      this.claudeWorked()
    } catch (error) {
      this.claudeFailed(error)
    } finally {
      this.photoBusy = false
    }
  }

  private async makePlan(): Promise<void> {
    try {
      this.plan = await this.claude.plan(this.goals)
      this.claudeWorked()
    } catch (error) {
      this.claudeFailed(error)
    }
  }

  private async pollWindow(): Promise<void> {
    if (this.paused) return
    const active = await activeWindow().catch(() => undefined)
    if (this.stopped) return
    // Our own windows are never a distraction.
    if (!active || active.owner.processId === process.pid) {
      this.current = null
      return
    }
    const app = active.owner.name
    // On macOS the site address is available too.
    const title = 'url' in active && active.url ? `${active.title} (${hostOf(active.url)})` : active.title
    const key = windowKey(app, title)
    if (this.current?.key !== key) this.current = { key, app, title, since: Date.now() }
    await this.judgeCurrent()
  }

  private async judgeCurrent(): Promise<void> {
    const w = this.current
    const now = Date.now()
    if (!w || this.asking || this.judged.has(w.key) || now - w.since < SETTLE_MS || now < this.claudeDownUntil) return
    this.asking = true
    try {
      const result = await this.claude.judgeWindow(this.goals, this.plan, w.app, w.title)
      // The user may have allowed the window while Claude was thinking.
      if (!this.judged.has(w.key)) this.judged.set(w.key, result)
      this.claudeWorked()
    } catch (error) {
      this.claudeFailed(error)
    } finally {
      this.asking = false
    }
  }

  private verdict(): (Judged | { verdict: 'checking'; label: string }) | null {
    const w = this.current
    if (!w) return null
    const known = this.judged.get(w.key)
    if (known) return known
    if (Date.now() < this.claudeDownUntil) {
      return { verdict: guessVerdict(w.app, w.title, this.goals), label: w.title || w.app }
    }
    return { verdict: 'checking', label: w.title || w.app }
  }

  private claudeWorked(): void {
    this.claudeDownUntil = 0
    this.notice = null
  }

  private claudeFailed(error: unknown): void {
    console.error('Claude request failed:', error instanceof Error ? error.message : error)
    this.claudeDownUntil = Date.now() + RETRY_CLAUDE_MS
    this.notice = explainFailure(error)
  }

  private tick(): void {
    const now = Date.now()
    if (this.paused) {
      this.hooks.onState(this.state({ phase: 'focused', distractedMs: 0, reason: null }, null))
      return
    }
    const fresh = now - this.reportedAt < ATTENTION_STALE_MS
    const attention = fresh ? this.report.attention : 'unknown'
    const photo = this.photo && now - this.photo.at < PHOTO_VALID_MS ? this.photo : null
    const window = this.verdict()

    const out = this.engine.step(now, {
      attention,
      bookVisible: this.report.bookVisible,
      paperNotes: this.settings.paperNotes,
      screen: window?.verdict ?? null,
      photo: photo ? (photo.distracted ? 'distracted' : 'clear') : null
    })

    this.hooks.onState(this.state(out, window))
    if (out.warn) this.hooks.onWarn(out.warn)

    if (this.settings.photoCheck && fresh && !this.photoBusy && now >= this.claudeDownUntil) {
      const suspicious = attention !== 'screen' || photo?.distracted
      if (now - this.photoAskedAt >= (suspicious ? PHOTO_SUSPICIOUS_MS : PHOTO_ROUTINE_MS)) {
        this.photoAskedAt = now
        this.hooks.onWantPhoto()
      }
    }
  }

  private state(
    out: { phase: SessionState['phase']; distractedMs: number; reason: ReasonKind | null },
    window: ReturnType<Session['verdict']>
  ): SessionState {
    const label =
      out.reason === 'screen' ? window?.label : out.reason === 'photo' ? this.photo?.label : out.reason && LABELS[out.reason]
    return {
      running: true,
      paused: this.paused,
      phase: out.phase,
      distractedMs: out.distractedMs,
      reason: out.reason && { kind: out.reason, label: label || 'Distracted' },
      window: this.current && window && { app: this.current.app, title: this.current.title, verdict: window.verdict },
      attention: this.report.attention,
      plan: this.plan,
      focusedMs: this.engine.focusedMs,
      totalDistractedMs: this.engine.totalDistractedMs,
      alerts: this.engine.alerts,
      notice: this.notice
    }
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}
