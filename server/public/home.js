// The page treats you the way the app does: leave, and it's waiting for you when you get back.
const NOTICED_MS = 1500
const ANGRY_MS = 5000
const GREEN_MS = 3000

const hero = document.querySelector('#hero')
const dude = document.querySelector('#dude')
const bubble = document.querySelector('#bubble')
const invitation = bubble.textContent
const title = document.title

// Same faces as the app.
const FACES = {
  idle: ['M58 50 Q70 44 82 50', 'M118 50 Q130 44 142 50', 'M80 132 Q100 144 120 132'],
  green: ['M58 48 Q70 40 82 48', 'M118 48 Q130 40 142 48', 'M70 124 Q100 160 130 124'],
  red: ['M52 42 L86 58', 'M148 42 L114 58']
}

let leftAt = 0
let timer = 0

function clock(ms) {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function howLong(ms) {
  const s = Math.floor(ms / 1000)
  if (s < 60) return s === 1 ? '1 second' : `${s} seconds`
  const min = Math.floor(s / 60)
  if (min < 60) return min === 1 ? 'a whole minute' : `${min} minutes`
  return 'over an hour'
}

function show(mood, text, awayMs) {
  hero.className = mood
  bubble.textContent = text
  const eyes = [70, 130].map((x) => `<circle class="eye" cx="${x}" cy="78" r="16"/><circle class="pupil" cx="${x}" cy="78" r="7"/>`)
  const lines = FACES[mood].map((d) => `<path class="line" d="${d}"/>`)
  const time = mood === 'red' ? `<text x="100" y="146">${clock(awayMs)}</text>` : ''
  dude.innerHTML = `<circle class="face" cx="100" cy="100" r="88"/>${eyes.join('')}${lines.join('')}${time}`
}

addEventListener('pointermove', ({ clientX, clientY }) => {
  const box = dude.getBoundingClientRect()
  const x = clientX - (box.left + box.width / 2)
  const y = clientY - (box.top + box.height * 0.39)
  const reach = Math.max(Math.hypot(x, y), box.width / 3)
  for (const pupil of dude.querySelectorAll('.pupil')) pupil.setAttribute('transform', `translate(${(x / reach) * 8} ${(y / reach) * 8})`)
})

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    leftAt = Date.now()
    document.title = 'Where are you going?'
    return
  }
  document.title = title
  const away = Date.now() - leftAt
  if (!leftAt || away < NOTICED_MS) return
  clearTimeout(timer)
  show('red', `You were gone for ${howLong(away)}. I counted.`, away)
  timer = setTimeout(() => {
    show('green', 'Good. Carry on.')
    timer = setTimeout(() => show('idle', invitation), GREEN_MS)
  }, ANGRY_MS)
})

// iPads say they're Macs too, but have a touchscreen.
if (navigator.platform.startsWith('Mac') && !navigator.maxTouchPoints) {
  const [windows, mac] = ['#windows', '#mac'].map((id) => document.querySelector(id))
  windows.classList.add('other')
  mac.classList.remove('other')
  windows.before(mac)
}

show('idle', invitation)
