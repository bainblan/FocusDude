import { useEffect, useRef, useState } from 'react'
import type { Level, SettingsView } from '../../shared/types'
import { play, silence } from './playback'

const LEVELS: { level: Level; name: string; when: string }[] = [
  { level: 1, name: 'Nudge', when: 'As soon as you drift' },
  { level: 2, name: 'Annoyed', when: 'After 12 more seconds' },
  { level: 3, name: 'Furious', when: 'After 26 seconds, then every 15' }
]

export function WarningsPage({ settings, setSettings, back }: {
  settings: SettingsView
  setSettings: (s: SettingsView) => void
  back: () => void
}) {
  const [recording, setRecording] = useState<Level | null>(null)
  const [error, setError] = useState('')
  const recorder = useRef<MediaRecorder | null>(null)
  const latest = useRef(settings)
  latest.current = settings

  useEffect(() => () => {
    silence()
    recorder.current?.stop()
  }, [])

  const addClip = async (level: Level, name: string, blob: Blob): Promise<void> => {
    try {
      setSettings(await window.focusdude.addClip(level, name, blob.type, new Uint8Array(await blob.arrayBuffer())))
    } catch {
      setError("That sound couldn't be saved. Check that your disk has space.")
    }
  }

  const toggleRecording = async (level: Level): Promise<void> => {
    setError('')
    if (recorder.current) {
      recorder.current.stop()
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      const chunks: Blob[] = []
      rec.ondataavailable = (e) => chunks.push(e.data)
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        recorder.current = null
        setRecording(null)
        const count = latest.current.warnings[level].filter((w) => w.kind === 'clip' && !w.from).length
        void addClip(level, `Recording ${count + 1}`, new Blob(chunks, { type: rec.mimeType }))
      }
      recorder.current = rec
      rec.start()
      setRecording(level)
    } catch {
      setError("The microphone didn't start. Check that one is connected and allowed.")
    }
  }

  const silent = LEVELS.every(({ level }) => settings.warnings[level].length === 0)

  return (
    <section className="page">
      <header>
        <button className="quiet" onClick={back}>Back</button>
        <h1>Warnings</h1>
        <p>One is picked at random each time. New lines from friends go first.</p>
      </header>
      {error && <p className="card" role="alert">{error}</p>}
      {LEVELS.map(({ level, name, when }) => (
        <fieldset key={level} className={`level level-${level}`}>
          <legend>{name}</legend>
          <p>{when}</p>
          {settings.warnings[level].length === 0 && (
            <p>{silent ? 'Nothing here yet, so the timer pops up without a sound.' : 'Nothing here yet, so it plays a line from another level.'}</p>
          )}
          <ul>
            {settings.warnings[level].map((w) => {
              const text = w.kind === 'speech' ? w.text : w.name
              const secret = w.kind === 'clip' && w.unheard
              return (
                <li key={w.id}>
                  <span>{text}</span>
                  {secret ? (
                    <span className="fine secret">Not heard yet</span>
                  ) : (
                    <button
                      aria-label={`Play ${text}`}
                      onClick={() => void play(w, level, settings.volume).catch(() => setError("That sound couldn't be played."))}
                    >
                      Play
                    </button>
                  )}
                  <button aria-label={`Remove ${text}`} onClick={() => void window.focusdude.removeWarning(w.id).then(setSettings)}>
                    Remove
                  </button>
                </li>
              )
            })}
          </ul>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const form = e.currentTarget
              const text = String(new FormData(form).get('text')).trim()
              if (!text) return
              form.reset()
              void window.focusdude.addSpeech(level, text).then(setSettings)
            }}
          >
            <input name="text" placeholder="Something to say out loud" aria-label={`New ${name} message`} />
            <button>Add</button>
          </form>
          <div className="row">
            <button disabled={recording !== null && recording !== level} onClick={() => void toggleRecording(level)}>
              {recording === level ? 'Stop recording' : 'Record a voice'}
            </button>
            <label className="button">
              Add a sound file
              <input
                type="file"
                accept="audio/*"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void addClip(level, file.name, file)
                }}
              />
            </label>
          </div>
        </fieldset>
      ))}
    </section>
  )
}
