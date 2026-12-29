import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { SessionState } from '../../shared/types'
import { Dude, moodOf } from './Dude'
import './styles.css'

const api = window.focusdude

function Overlay() {
  const [state, setState] = useState<SessionState | null>(null)
  useEffect(() => api.onState(setState), [])
  if (!state?.running || state.phase === 'focused') return null

  return (
    <div className={`popup ${state.phase}`}>
      <Dude mood={moodOf(state)} timerMs={state.distractedMs} />
      <div className="popup-side">
        <p className="bubble">{state.phase === 'recovering' ? 'Good. Carry on.' : state.reason?.label}</p>
        {(state.reason?.kind === 'screen' || state.reason?.kind === 'stalling') && state.window && state.phase !== 'recovering' && (
          <button
            // The window ignores clicks everywhere else, so what's underneath stays usable.
            onMouseEnter={() => api.setOverlayInteractive(true)}
            onMouseLeave={() => api.setOverlayInteractive(false)}
            onClick={() => {
              void api.allowCurrentWindow()
              api.setOverlayInteractive(false)
            }}
          >
            This is for work
          </button>
        )}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Overlay />)
