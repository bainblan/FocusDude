import { useState } from 'react'
import type { Preferences, SettingsView, Strictness } from '../../shared/types'

const STRICTNESS: { value: Strictness; label: string }[] = [
  { value: 'chill', label: 'Chill: longer glances, wide or multiple screens' },
  { value: 'normal', label: 'Normal' },
  { value: 'strict', label: 'Strict: hardly any slack' }
]

export function SettingsPage({ settings, save, setSettings, running, back }: {
  settings: SettingsView
  save: (p: Partial<Preferences>) => Promise<void>
  setSettings: (s: SettingsView) => void
  running: boolean
  back: () => void
}) {
  const [key, setKey] = useState('')
  const [error, setError] = useState('')

  const saveKey = async (value: string): Promise<void> => {
    try {
      setSettings(await window.focusdude.setApiKey(value))
      setKey('')
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <section className="page">
      <header>
        <button className="quiet" onClick={back}>Back</button>
        <h1>Settings</h1>
        {running && <p>Changes to strictness and the API key start with your next session.</p>}
      </header>

      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault()
          if (key.trim()) void saveKey(key)
        }}
      >
        <label htmlFor="key"><h2>Claude API key</h2></label>
        <p>
          Claude decides whether a window fits your goal.{' '}
          <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">Get a key</a>
        </p>
        <div className="row">
          <input
            id="key"
            type="password"
            autoComplete="off"
            value={key}
            placeholder={settings.hasApiKey ? 'Saved. Paste a new one to replace it' : 'sk-ant-...'}
            onChange={(e) => setKey(e.target.value)}
          />
          <button disabled={!key.trim()}>Save</button>
        </div>
        {settings.hasApiKey && (
          <button type="button" className="quiet" onClick={() => void saveKey('')}>Remove saved key</button>
        )}
        {error && <p role="alert">{error}</p>}
      </form>

      <div className="card">
        <label htmlFor="strictness"><h2>Strictness</h2></label>
        <select
          id="strictness"
          value={settings.strictness}
          onChange={(e) => void save({ strictness: e.target.value as Strictness })}
        >
          {STRICTNESS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>

      <div className="card">
        <label htmlFor="volume"><h2>Warning volume</h2></label>
        <input
          id="volume"
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={settings.volume}
          onChange={(e) => void save({ volume: Number(e.target.value) })}
        />
      </div>

      <div className="card">
        <h2>Photo checks</h2>
        <label className="check">
          <input type="checkbox" checked={settings.photoCheck} onChange={(e) => void save({ photoCheck: e.target.checked })} />
          Let Claude look at a webcam photo now and then
        </label>
        <p>
          Catches things the built-in tracking can't, like napping or playing guitar. Sends one photo to Anthropic about
          every minute, and up to three a minute when you look distracted.
        </p>
      </div>
    </section>
  )
}
