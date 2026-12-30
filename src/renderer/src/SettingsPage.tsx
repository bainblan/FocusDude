import type { Preferences, SettingsView, Strictness } from '../../shared/types'

const STRICTNESS: { value: Strictness; label: string }[] = [
  { value: 'chill', label: 'Chill: longer glances, wide or multiple screens' },
  { value: 'normal', label: 'Normal' },
  { value: 'strict', label: 'Strict: hardly any slack' }
]

export function SettingsPage({ settings, save, running, back }: {
  settings: SettingsView
  save: (p: Partial<Preferences>) => Promise<void>
  running: boolean
  back: () => void
}) {
  return (
    <section className="page">
      <header>
        <button className="quiet" onClick={back}>Back</button>
        <h1>Settings</h1>
        {running && <p>Changes to strictness start with your next session.</p>}
      </header>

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
