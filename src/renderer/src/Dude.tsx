import type { SessionState } from '../../shared/types'

export type Mood = 'idle' | 'happy' | 'suspicious' | 'furious' | 'asleep'

const BROWS: Record<Mood, [string, string]> = {
  idle: ['M58 50 Q70 44 82 50', 'M118 50 Q130 44 142 50'],
  happy: ['M58 48 Q70 40 82 48', 'M118 48 Q130 40 142 48'],
  suspicious: ['M56 56 L84 56', 'M116 48 Q130 34 146 44'],
  furious: ['M52 42 L86 58', 'M148 42 L114 58'],
  asleep: ['M58 56 Q70 52 82 56', 'M118 56 Q130 52 142 56']
}

const MOUTHS: Record<Mood, string> = {
  idle: 'M80 132 Q100 144 120 132',
  happy: 'M70 124 Q100 160 130 124',
  suspicious: 'M80 138 L122 130',
  furious: 'M70 146 Q100 116 130 146',
  asleep: 'M92 136 Q100 142 108 136'
}

export function clock(ms: number): string {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function moodOf(s: SessionState): Mood {
  if (!s.running) return 'idle'
  if (s.paused) return 'asleep'
  return ({ focused: 'happy', recovering: 'happy', yellow: 'suspicious', red: 'furious' } as const)[s.phase]
}

interface Props {
  mood: Mood
  /** Shows the timer where the mouth would be. */
  timerMs?: number
  /** Where the pupils point, each axis from -1 to 1. */
  look?: { x: number; y: number }
}

export function Dude({ mood, timerMs, look = { x: 0, y: 0 } }: Props) {
  const timing = timerMs !== undefined
  const sweep = timing ? ((timerMs / 1000) % 60) / 60 : 0
  return (
    <svg className={`dude ${mood}`} viewBox="0 0 200 200" role="img" aria-label={timing ? `Distracted for ${clock(timerMs)}` : `FocusDude looks ${mood}`}>
      <circle className="face" cx="100" cy="100" r="88" />
      {timing && (
        <circle className="sweep" cx="100" cy="100" r="88" pathLength="1" strokeDasharray={`${sweep} 1`} transform="rotate(-90 100 100)" />
      )}
      {[70, 130].map((cx) =>
        mood === 'asleep' ? (
          <path key={cx} className="line" d={`M${cx - 13} 78 Q${cx} 88 ${cx + 13} 78`} />
        ) : (
          <g key={cx}>
            <circle className="eye" cx={cx} cy="78" r="16" />
            <circle className="pupil" cx={cx + look.x * 8} cy={78 + look.y * 8} r="7" />
          </g>
        )
      )}
      {BROWS[mood].map((d) => <path key={d} className="line brow" d={d} />)}
      {timing ? (
        <text className="time" x="100" y="146" textAnchor="middle">{clock(timerMs)}</text>
      ) : (
        <path className="line" d={MOUTHS[mood]} />
      )}
    </svg>
  )
}
