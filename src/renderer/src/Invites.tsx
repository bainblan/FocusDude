import { useState } from 'react'
import type { SettingsView } from '../../shared/types'

const api = window.focusdude
const day = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' })

export function Invites({ settings, setSettings }: { settings: SettingsView; setSettings: (s: SettingsView) => void }) {
  const [name, setName] = useState(settings.myName)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const [error, setError] = useState('')
  const silent = Object.values(settings.warnings).every((list) => list.length === 0)
  const open = settings.invites.filter((i) => i.expiresAt > Date.now())

  const change = async (work: () => Promise<SettingsView>, failure: string): Promise<void> => {
    setError('')
    setBusy(true)
    try {
      setSettings(await work())
    } catch {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  const copy = async (id: string): Promise<void> => {
    await api.copyInvite(id)
    setCopied(id)
  }

  return (
    <div className="card invites">
      <h2>Get yelled at by a friend</h2>
      <p>Send a friend a link and they can record lines on their phone. You won't know what they said until you slack off.</p>
      {silent && <p>There are no lines yet, so for now the timer pops up without a sound.</p>}
      {open.length > 0 && (
        <ul>
          {open.map(({ id, expiresAt }) => (
            <li key={id}>
              <span>Open until {day.format(expiresAt)}</span>
              <button onClick={() => void copy(id)}>{copied === id ? 'Copied' : 'Copy link'}</button>
              <button
                disabled={busy}
                onClick={() => void change(() => api.cancelInvite(id), "The link wasn't cancelled. Check your connection and try again.")}
              >
                Cancel link
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          void change(async () => {
            const made = await api.createInvite(name.trim())
            await copy(made.invites[made.invites.length - 1].id)
            return made
          }, "The link wasn't made. Check your connection and try again.")
        }}
      >
        <input
          value={name}
          maxLength={40}
          required
          placeholder="Your name"
          aria-label="Your name"
          onChange={(e) => setName(e.target.value)}
        />
        <button disabled={busy || !name.trim()}>{open.length ? 'Make another link' : 'Make a link'}</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
