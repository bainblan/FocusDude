import type { Level, SettingsView, Warning } from '../../shared/types'

let playing: HTMLAudioElement | null = null
let lastId = ''

export function silence(): void {
  speechSynthesis.cancel()
  playing?.pause()
  playing = null
}

export async function play(warning: Warning, level: Level, volume: number): Promise<void> {
  silence()
  // Louder and faster as patience runs out.
  const loudness = Math.min(1, volume * [0.6, 0.8, 1][level - 1])
  if (warning.kind === 'speech') {
    const speech = new SpeechSynthesisUtterance(warning.text)
    speech.volume = loudness
    speech.rate = [1, 1.05, 1.2][level - 1]
    speech.pitch = [1, 0.9, 0.7][level - 1]
    speechSynthesis.speak(speech)
    return
  }
  const bytes = await window.focusdude.readClip(warning.file)
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: warning.mime }))
  const audio = new Audio(url)
  playing = audio
  audio.volume = loudness
  audio.onended = audio.onpause = () => URL.revokeObjectURL(url)
  await audio.play()
}

/** Returns what it picked. */
export function warn(level: Level, settings: SettingsView): Warning | undefined {
  // An emptied level borrows from the nearest milder one, then from any other.
  const order = [level, level - 1, level - 2, level + 1, level + 2] as Level[]
  const pool = order.map((l) => settings.warnings[l] ?? []).find((w) => w.length > 0)
  if (!pool) return
  // A friend's new line goes first, so the surprise comes the next time you drift.
  const surprises = pool.filter((w) => w.kind === 'clip' && w.unheard)
  const fresh = surprises.length ? surprises : pool.length > 1 ? pool.filter((w) => w.id !== lastId) : pool
  const pick = fresh[Math.floor(Math.random() * fresh.length)]
  lastId = pick.id
  play(pick, level, settings.volume).catch((e) => console.error('Could not play warning', e))
  return pick
}
