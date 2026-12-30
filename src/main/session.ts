import { activeWindow, openWindows, type Result } from 'get-windows'
import { DistractionEngine } from '../shared/engine'
import type { AttentionReport, GoalPlan, Level, ReasonKind, SessionState, Settings, Verdict } from '../shared/types'
import { couldDistract, guessVerdict, isPoppedOut, settleVerdict, showing, showsContent, subjectOf, titleParts, topicWords, windowKey, type OpenWindow } from '../shared/windows'
import { explainFailure, type Judge } from './judge'
import { needsScreenAccess } from './screenAccess'
import { ServerError } from './server'

const TICK_MS = 250
const WINDOW_POLL_MS = 1_000
/** A title must hold still this long before Claude is asked about it. */
const SETTLE_MS = 1_000
/** Some titles never hold still, and Claude can be slow. After this long, go by the title alone. */
const UNDECIDED_MS = 5_000
const BLIND_AFTER_MS = 10_000
const VIDEO_SITE = /\b(youtube|vimeo|dailymotion)\b/i
const ATTENTION_STALE_MS = 3_000
const PHOTO_ROUTINE_MS = 60_000
const PHOTO_SUSPICIOUS_MS = 20_000
const PHOTO_VALID_MS = 25_000

const LABELS: Record<Exclude<ReasonKind, 'screen' | 'stalling' | 'photo'>, string> = {
  phone: 'On your phone',
  down: 'Looking down',
  away: 'Looking away',
  absent: 'Gone missing'
}

/** Reading web addresses on a Mac needs two more permissions, and the titles are enough. */
const TITLES_ONLY = { accessibilityPermission: false, screenRecordingPermission: true }

export const IDLE: SessionState = {
  running: false, paused: false, phase: 'focused', distractedMs: 0, reason: null, window: null,
  attention: 'unknown', plan: null, focusedMs: 0, totalDistractedMs: 0, alerts: 0, notice: null
}

interface Judged {
  verdict: Verdict
  label: string
}

interface Watched extends OpenWindow {
  key: string
  /** When the title last changed. */
  since: number
  /** When it last went from being judged to not. */
  undecidedSince: number
}

type Seen = Judged | { verdict: 'checking'; label: string }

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
  /** The active window first, then others in view that could distract. */
  private watched: Watched[] = []
  private ownWindowActive = false
  private sawWindowAt = Date.now()
  /** Whole apps the user said are for work. */
  private allowedApps = new Set<string>()
  private vouchedTitles: string[] = []
  private vouchedWords: string[] = []
  private videoIsWork = false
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
    private claude: Judge,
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
    const { window: w } = this.look()
    if (!w) return
    this.judged.set(w.key, { verdict: 'on_task', label: w.title })
    this.vouchedTitles = [...this.vouchedTitles, `${w.app}: ${w.title}`].slice(-20)
    if (showsContent(w.app, w.title)) this.vouchedWords.push(...subjectOf(w.app, w.title))
    else this.allowedApps.add(w.app)
  }

  setAttention(report: AttentionReport): void {
    this.report = report
    this.reportedAt = Date.now()
  }

  async judgePhoto(jpegBase64: string): Promise<void> {
    if (!this.settings.photoCheck || this.paused || this.photoBusy) return
    this.photoBusy = true
    try {
      this.photo = { ...(await this.claude.photo(this.goals, this.plan, jpegBase64)), at: Date.now() }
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
    // Asking macOS without permission would bring its prompt up every second.
    if (this.paused || needsScreenAccess()) return
    const [active, open] = await Promise.all([
      activeWindow(TITLES_ONLY).catch(() => undefined),
      openWindows(TITLES_ONLY).catch((): Result[] => [])
    ])
    if (this.stopped) return
    const now = Date.now()
    if (active) this.sawWindowAt = now
    this.ownWindowActive = active?.owner.processId === process.pid

    const others = showing(open)
      .filter((w) => w.owner.processId !== process.pid && w.id !== active?.id)
      .map(describe)
      .filter(couldDistract)
    const seen = [...(active && !this.ownWindowActive ? [describe(active)] : []), ...others]
    const before = this.watched
    this.watched = seen.map((w, i) => {
      const key = windowKey(w.app, w.title)
      const same = before.find((b) => b.key === key)
      if (same) return { ...same, title: w.title }
      // The same window with a title that keeps changing stays undecided, rather than starting afresh.
      const previous = i === 0 && before[0]?.app === w.app && !this.known(before[0]) ? before[0] : null
      return { ...w, key, since: now, undecidedSince: previous?.undecidedSince ?? now }
    })
    const active0 = this.watched[0]
    const video = active0 && VIDEO_SITE.test(active0.title) && this.known(active0)
    if (video) this.videoIsWork = video.verdict === 'on_task'
    await this.judgeNext()
  }

  private async judgeNext(): Promise<void> {
    const now = Date.now()
    if (this.asking || now < this.claudeDownUntil) return
    const w = this.watched.find((x) => !this.known(x) && (now - x.since >= SETTLE_MS || now - x.undecidedSince >= UNDECIDED_MS))
    if (!w) return
    this.asking = true
    try {
      const result = await this.claude.window(this.goals, this.plan, this.vouchedTitles, w.app, w.title)
      // The user may have allowed the window while Claude was thinking.
      if (!this.judged.has(w.key)) {
        const verdict = settleVerdict(result.verdict, guessVerdict(w, this.goals, this.vouchedWords))
        this.judged.set(w.key, { ...result, verdict })
      }
      this.claudeWorked()
    } catch (error) {
      // Claude is fine but had no answer for this title, so don't ask about it again.
      if (error instanceof ServerError && error.code === 'no_answer') {
        this.judged.set(w.key, { verdict: guessVerdict(w, this.goals, this.vouchedWords), label: w.title })
      } else this.claudeFailed(error)
    } finally {
      this.asking = false
    }
  }

  private known(w: Watched): Judged | null {
    if (this.allowedApps.has(w.app)) return { verdict: 'on_task', label: w.title }
    const judged = this.judged.get(w.key)
    if (judged) return judged
    // A pop-out player doesn't say what it's playing, so go by the last video that was open.
    if (isPoppedOut(w.title)) return { verdict: this.videoIsWork ? 'on_task' : 'off_task', label: 'A pop-out video' }
    return null
  }

  private judge(w: Watched): Seen {
    const known = this.known(w)
    if (known) return known
    const label = titleParts(w.app, w.title).join(' - ') || w.app
    const now = Date.now()
    if (now < this.claudeDownUntil || now - w.undecidedSince >= UNDECIDED_MS) {
      return { verdict: guessVerdict(w, this.goals, this.vouchedWords), label }
    }
    return { verdict: 'checking', label }
  }

  /** What's on screen, judged by the worst of it: a video beside the essay still counts. */
  private look(): { window: Watched | null; seen: Seen | null } {
    const judged = this.watched.map((window) => ({ window, seen: this.judge(window) }))
    const bad = judged.find(({ seen }) => seen.verdict === 'off_task')
    if (bad) return bad
    if (this.ownWindowActive) return { window: null, seen: { verdict: 'neutral', label: 'FocusDude' } }
    // Others were only checked for distractions, so they don't count as work.
    return judged[0] && this.sawActive() ? judged[0] : { window: null, seen: null }
  }

  private sawActive(): boolean {
    return Date.now() - this.sawWindowAt < BLIND_AFTER_MS
  }

  private claudeWorked(): void {
    this.claudeDownUntil = 0
    this.notice = null
  }

  private claudeFailed(error: unknown): void {
    console.error('Claude request failed:', error instanceof Error ? error.message : error)
    const { notice, waitMs } = explainFailure(error)
    this.claudeDownUntil = Date.now() + waitMs
    this.notice = notice
  }

  private tick(): void {
    const now = Date.now()
    if (this.paused) {
      this.hooks.onState(this.state({ phase: 'focused', distractedMs: 0, reason: null }, null, null))
      return
    }
    const fresh = now - this.reportedAt < ATTENTION_STALE_MS
    const attention = fresh ? this.report.attention : 'unknown'
    const photo = this.photo && now - this.photo.at < PHOTO_VALID_MS ? this.photo : null
    const { window, seen } = this.look()

    const out = this.engine.step(now, {
      attention,
      bookVisible: this.report.bookVisible,
      paperNotes: this.settings.paperNotes,
      screen: seen?.verdict ?? null,
      photo: photo ? (photo.distracted ? 'distracted' : 'clear') : null
    })

    this.hooks.onState(this.state(out, window, seen))
    if (out.warn) this.hooks.onWarn(out.warn)

    if (this.settings.photoCheck && fresh && !this.photoBusy && now >= this.claudeDownUntil) {
      const suspicious = attention !== 'screen' || photo?.distracted
      if (now - this.photoAskedAt >= (suspicious ? PHOTO_SUSPICIOUS_MS : PHOTO_ROUTINE_MS)) {
        this.photoAskedAt = now
        this.hooks.onWantPhoto()
      }
    }
  }

  private advice(): string | null {
    if (!this.sawActive()) return "I can't tell which window you're using, so I'm going by the webcam alone."
    if (this.notice && !topicWords(this.goals).length) {
      return `${this.notice} Your goal doesn't name a topic, so add one, such as "history homework on the Roman Empire".`
    }
    return this.notice
  }

  private state(
    out: { phase: SessionState['phase']; distractedMs: number; reason: ReasonKind | null },
    window: Watched | null,
    seen: Seen | null
  ): SessionState {
    const label =
      out.reason === 'screen'
        ? seen?.label
        : out.reason === 'stalling'
          ? `Still on ${seen?.label}?`
          : out.reason === 'photo' ? this.photo?.label : out.reason && LABELS[out.reason]
    return {
      running: true,
      paused: this.paused,
      phase: out.phase,
      distractedMs: out.distractedMs,
      reason: out.reason && { kind: out.reason, label: label || 'Distracted' },
      window: window && seen && { app: window.app, title: window.title, verdict: seen.verdict },
      attention: this.report.attention,
      plan: this.plan,
      focusedMs: this.engine.focusedMs,
      totalDistractedMs: this.engine.totalDistractedMs,
      alerts: this.engine.alerts,
      notice: this.advice()
    }
  }
}

function describe(w: Result): OpenWindow {
  // On macOS the site address is available too.
  const title = 'url' in w && w.url ? `${w.title} (${hostOf(w.url)})` : w.title
  return { app: w.owner.name, title, path: w.owner.path }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}
