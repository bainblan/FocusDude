import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import type { Level, Preferences, SessionState, SettingsView } from '../../shared/types'
import { Dude, moodOf } from './Dude'
import { Invites } from './Invites'
import { SettingsPage } from './SettingsPage'
import { warn, silence } from './playback'
import { drawTrace } from './trace'
import { explainCamera, openCamera, Watcher, type Look } from './vision'
import { WarningsPage } from './WarningsPage'
import './styles.css'

const api = window.focusdude

const ATTENTION = {
  unknown: 'Camera is getting its bearings',
  screen: 'Eyes on the screen',
  down: 'Looking down',
  away: 'Looking away',
  phone: 'Phone spotted',
  absent: "Can't see you"
}
const VERDICT = { on_task: 'On task', neutral: 'Fine by me', off_task: 'Off task', checking: 'Checking' }

async function askThenOpen(video: HTMLVideoElement): Promise<MediaStream> {
  if (!(await api.askForCamera())) throw new DOMException('', 'NotAllowedError')
  return openCamera(video)
}

function duration(ms: number): string {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return `${Math.floor(ms / 1000)} sec`
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} hr ${min % 60} min`
}

/** Names who sent the lines still waiting, but gives nothing away about them. */
function surprise(settings: SettingsView): string | null {
  const counts = new Map<string, number>()
  for (const w of ([1, 2, 3] as Level[]).flatMap((l) => settings.warnings[l])) {
    if (w.kind === 'clip' && w.from && w.unheard) counts.set(w.from, (counts.get(w.from) ?? 0) + 1)
  }
  if (!counts.size) return null
  const total = [...counts.values()].reduce((a, b) => a + b)
  const names = new Intl.ListFormat('en').format(counts.keys())
  return `${total} new ${total === 1 ? 'line' : 'lines'} from ${names}. You'll hear ${total === 1 ? 'it' : 'them'} when you slack off.`
}

function App() {
  const [settings, setSettings] = useState<SettingsView | null>(null)
  const [page, setPage] = useState<'home' | 'warnings' | 'settings'>('home')
  const [state, setState] = useState<SessionState | null>(null)
  const [summary, setSummary] = useState<SessionState | null>(null)
  const [look, setLook] = useState<Look | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const [cameraOn, setCameraOn] = useState(false)
  const [aspect, setAspect] = useState(4 / 3)
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const camera = useRef<Promise<MediaStream> | null>(null)
  const watcher = useRef<Watcher | null>(null)
  const latest = useRef<SettingsView | null>(null)
  latest.current = settings

  useEffect(() => {
    void api.getSettings().then(setSettings)
    const offs = [
      api.onSettings(setSettings),
      api.onState(setState),
      api.onWarn((level) => {
        const played = latest.current && warn(level, latest.current)
        if (played?.kind === 'clip' && played.unheard) void api.markHeard(played.id).then(setSettings)
      }),
      api.onWantPhoto(() => watcher.current && api.sendPhoto(watcher.current.snapshot()))
    ]
    return () => offs.forEach((off) => off())
  }, [])

  // Someone may have just been in System Settings, allowing something.
  useEffect(() => {
    const refresh = (): void => void api.getSettings().then(setSettings)
    addEventListener('focus', refresh)
    return () => removeEventListener('focus', refresh)
  }, [])

  const save = useCallback(async (patch: Partial<Preferences>) => setSettings(await api.saveSettings(patch)), [])

  /** Turns the camera on, or hands back the one that's already on. */
  const startCamera = useCallback((): Promise<MediaStream> => {
    if (camera.current) return camera.current
    const opening = askThenOpen(video.current!)
    camera.current = opening
    opening.then(
      (stream) => {
        if (camera.current !== opening) return
        setCameraOn(true)
        // Fires when the camera is unplugged, not when the app turns it off.
        stream.getVideoTracks()[0].addEventListener('ended', () => {
          if (camera.current !== opening) return
          camera.current = null
          setCameraOn(false)
          setError('The camera disconnected. Plug it back in, then start again or take a break and come back.')
        })
      },
      () => {
        if (camera.current === opening) camera.current = null
      }
    )
    return opening
  }, [])

  const preview = useCallback(() => void startCamera().catch((e) => setError(explainCamera(e))), [startCamera])

  // On a new Mac the preview waits, so the camera question only comes up once they press "Watch me work".
  const cameraAllowed = settings?.cameraAllowed ?? false
  useEffect(() => {
    if (cameraAllowed) preview()
  }, [cameraAllowed, preview])

  if (!settings) return null

  const startWatching = async (): Promise<void> => {
    const stream = await startCamera()
    watcher.current = await Watcher.start(
      video.current!,
      stream,
      settings.strictness,
      (l) => {
        setLook(l)
        api.reportAttention({ attention: l.attention, bookVisible: l.bookVisible })
      },
      (trace) => drawTrace(canvas.current!, video.current!, trace)
    )
  }

  const stopWatching = (): void => {
    watcher.current?.stop()
    watcher.current = null
    canvas.current!.width = 0
    setLook(null)
  }

  const stopCamera = (): void => {
    void camera.current?.then((stream) => stream.getTracks().forEach((t) => t.stop()), () => {})
    camera.current = null
    setCameraOn(false)
  }

  const start = async (goals: string): Promise<void> => {
    setError('')
    setSummary(null)
    setStarting(true)
    try {
      const now = await api.getSettings()
      setSettings(now)
      if (now.needsScreenAccess) return
      await startWatching()
      await api.start(goals)
      setSettings(await api.getSettings())
    } catch (e) {
      stopWatching()
      setError(explainCamera(e))
    } finally {
      setStarting(false)
    }
  }

  const end = async (): Promise<void> => {
    setSummary(state)
    silence()
    setError('')
    stopWatching()
    await api.stop()
    // A break turns the camera off, so it may need to come back on.
    preview()
  }

  // Pausing turns the camera off for real, not just the warnings.
  const togglePause = async (): Promise<void> => {
    if (!state?.paused) {
      silence()
      stopWatching()
      stopCamera()
      await api.setPaused(true)
      return
    }
    setError('')
    try {
      await startWatching()
      await api.setPaused(false)
    } catch (e) {
      setError(explainCamera(e))
    }
  }

  const running = state?.running ?? false
  const alerting = running && state!.phase !== 'focused' && !state!.paused
  const tone = !running || state!.paused ? 'idle' : state!.phase
  // The video is mirrored, so the dude looks the same way you do.
  const pupils = look?.gaze && {
    x: Math.max(-1, Math.min(1, look.gaze.yaw / 35)),
    y: Math.max(-1, Math.min(1, -look.gaze.pitch / 25))
  }

  const cameraOffReason = state?.paused
    ? 'The camera is off while you take a break.'
    : error
      ? 'The camera is off.'
      : cameraAllowed || starting
        ? 'Turning the camera on'
        : 'The camera comes on when you press "Watch me work".'

  const dude = (
    <Dude
      mood={state ? moodOf(state) : 'idle'}
      timerMs={alerting ? state!.distractedMs : undefined}
      look={pupils ?? undefined}
    />
  )

  return (
    <main className={tone}>
      <div className="stage">
        <div className="frame" style={{ '--aspect': aspect } as CSSProperties}>
          <video
            ref={video}
            muted
            playsInline
            hidden={!cameraOn}
            aria-label="Your camera"
            onLoadedMetadata={(e) => setAspect(e.currentTarget.videoWidth / e.currentTarget.videoHeight)}
          />
          <canvas ref={canvas} hidden={!cameraOn} aria-hidden="true" />
          {!cameraOn && (
            <div className="camera-off">
              {dude}
              <p>{cameraOffReason}</p>
            </div>
          )}
          {cameraOn && !running && (
            <p className="preview">{starting ? 'Waking up' : "Just a preview. I'm not watching until you start."}</p>
          )}
        </div>
      </div>
      <aside>
        {page === 'warnings' && <WarningsPage settings={settings} setSettings={setSettings} back={() => setPage('home')} />}
        {page === 'settings' && (
          <SettingsPage settings={settings} save={save} running={running} back={() => setPage('home')} />
        )}
        {page === 'home' && (
          <>
            {cameraOn && dude}
            {running ? (
              <Live
                state={state!}
                look={look}
                error={error}
                recalibrate={() => watcher.current?.recalibrate()}
                togglePause={togglePause}
                end={end}
              />
            ) : (
              <>
                <Setup settings={settings} save={save} summary={summary} starting={starting} error={error} start={start} />
                <Invites settings={settings} setSettings={setSettings} />
              </>
            )}
            <nav>
              <button className="quiet" onClick={() => setPage('warnings')}>Warnings</button>
              <button className="quiet" onClick={() => setPage('settings')}>Settings</button>
            </nav>
          </>
        )}
      </aside>
    </main>
  )
}

function Setup(props: {
  settings: SettingsView
  save: (p: Partial<Preferences>) => Promise<void>
  summary: SessionState | null
  starting: boolean
  error: string
  start: (goals: string) => void
}) {
  const { settings, summary } = props
  const [goals, setGoals] = useState(settings.lastGoals)
  const waiting = surprise(settings)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (goals.trim()) props.start(goals.trim())
      }}
    >
      {summary && (
        <p className="card">
          You focused for <strong>{duration(summary.focusedMs)}</strong>
          {summary.alerts === 0
            ? ' and never got caught.'
            : ` and got caught ${summary.alerts === 1 ? 'once' : `${summary.alerts} times`}, losing ${duration(summary.totalDistractedMs)}.`}
        </p>
      )}
      {waiting && <p className="card">{waiting}</p>}
      {settings.newVersion && (
        <div className="card">
          <h2>FocusDude {settings.newVersion} is out</h2>
          <p>
            It can't update itself on a Mac yet. Download it, quit this one, and replace it in Applications. macOS will ask
            you to allow it again.
          </p>
          <a className="button" href="https://focusdude.ssrl-dashboard.workers.dev/" target="_blank" rel="noreferrer">Get it from the website</a>
        </div>
      )}
      {settings.needsScreenAccess && (
        <div className="card">
          <h2>Let FocusDude see your window titles</h2>
          <p>
            You can't start until it can, because it wouldn't notice you opening something unrelated. Turn on FocusDude
            under Screen Recording, then quit it and open it again. It reads the titles, and never takes pictures of your
            screen.
          </p>
          <p>Already on? That can be left over from an older version. Remove FocusDude with the – button, then add it back with +.</p>
          <button type="button" onClick={() => void api.openScreenAccess()}>Open System Settings</button>
        </div>
      )}
      <label htmlFor="goals"><h1>What are you working on?</h1></label>
      <textarea
        id="goals"
        rows={3}
        autoFocus
        value={goals}
        placeholder="Write my essay on the Roman Empire, with citations"
        onChange={(e) => setGoals(e.target.value)}
      />
      <label className="check">
        <input
          type="checkbox"
          checked={settings.paperNotes}
          onChange={(e) => void props.save({ paperNotes: e.target.checked })}
        />
        I'm taking notes on paper, so looking down is fine
      </label>
      {props.error && <p className="card" role="alert">{props.error}</p>}
      <button className="primary" disabled={!goals.trim() || props.starting || settings.needsScreenAccess}>
        {props.starting ? 'Waking up' : 'Watch me work'}
      </button>
      <p className="fine">
        {settings.photoCheck
          ? 'Window titles and occasional webcam photos go to Claude to judge.'
          : 'Your webcam video stays on this computer. Window titles go to Claude to judge.'}
      </p>
    </form>
  )
}

function Live(props: {
  state: SessionState
  look: Look | null
  error: string
  recalibrate: () => void
  togglePause: () => void
  end: () => void
}) {
  const { state, look } = props
  const headline = state.paused
    ? 'On a break'
    : look?.calibrating
      ? 'Look at your screen for a moment'
      : state.phase === 'recovering'
        ? 'Good. Carry on.'
        : state.phase !== 'focused'
          ? state.reason?.label
          : `Focused for ${duration(state.focusedMs)}`
  return (
    <section>
      <h1 aria-live="polite">{headline}</h1>
      {!state.paused && (
        <dl className="card">
          <div>
            <dt>You</dt>
            <dd>{ATTENTION[look?.attention ?? 'unknown']}</dd>
          </div>
          {state.window && (
            <div>
              <dt>{VERDICT[state.window.verdict]}</dt>
              <dd title={state.window.title}>{state.window.title || state.window.app}</dd>
            </div>
          )}
          {state.plan && (
            <div>
              <dt>Goal</dt>
              <dd title={`Counts as work: ${state.plan.countsAsWork.join(', ')}`}>{state.plan.summary}</dd>
            </div>
          )}
        </dl>
      )}
      {state.notice && <p className="card">{state.notice}</p>}
      {props.error && <p className="card" role="alert">{props.error}</p>}
      <div className="row">
        <button className="primary" onClick={props.togglePause}>{state.paused ? 'Back to work' : 'Take a break'}</button>
        <button onClick={props.end}>End session</button>
      </div>
      {!state.paused && (
        <button className="quiet" onClick={props.recalibrate}>I moved, so learn where my screen is again</button>
      )}
    </section>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
