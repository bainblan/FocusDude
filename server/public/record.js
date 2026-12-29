const MAX_SECONDS = 15
const MAX_PER_LEVEL = 3

const FACES = {
  idle: ['M58 50 Q70 44 82 50', 'M118 50 Q130 44 142 50', 'M80 132 Q100 144 120 132'],
  happy: ['M58 48 Q70 40 82 48', 'M118 48 Q130 40 142 48', 'M70 124 Q100 160 130 124'],
  suspicious: ['M56 56 L84 56', 'M116 48 Q130 34 146 44', 'M80 138 L122 130'],
  furious: ['M52 42 L86 58', 'M148 42 L114 58', 'M70 146 Q100 116 130 146']
}

const LEVELS = [
  { level: 1, name: 'Nudge', face: 'idle', when: 'They just got distracted.', idea: 'Try: “Hey. That doesn’t look like your essay.”' },
  { level: 2, name: 'Annoyed', face: 'suspicious', when: 'They’re still distracted.', idea: 'Try: “I’m not mad. I’m disappointed.”' },
  { level: 3, name: 'Furious', face: 'furious', when: 'They’ve ignored you twice.', idea: 'Try: “PUT. THE PHONE. DOWN.”' }
]

const $ = (selector, root = document) => root.querySelector(selector)
const inviteApi = `/api/invites/${encodeURIComponent(location.pathname.split('/')[2] ?? '')}`
const batch = newId()
const takes = { 1: [], 2: [], 3: [] }
const panels = {}
let from = ''
let recording = null
let sending = false
let audio = null
let playingTake = null

// crypto.randomUUID is missing from some older phones.
function newId() {
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return hex.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')
}

function drawFace(svg, mood) {
  const eyes = [70, 130].map((x) => `<circle cx="${x}" cy="78" r="16"/><circle class="pupil" cx="${x}" cy="78" r="7"/>`)
  svg.innerHTML = `<circle cx="100" cy="100" r="88"/>${eyes.join('')}${FACES[mood].map((d) => `<path d="${d}"/>`).join('')}`
}

function showMessage(mood, title, text, retry) {
  $('#recorder').hidden = true
  const box = $('#message')
  box.hidden = false
  drawFace($('svg', box), mood)
  $('h1', box).textContent = title
  $('p', box).textContent = text
  $('button', box).hidden = !retry
  $('button', box).onclick = retry ?? null
  scrollTo(0, 0)
}

const setError = (text) => { $('#error').textContent = text }

function showClosed(code) {
  if (code === 'expired') showMessage('suspicious', 'This invite has expired', 'Ask your friend to send you a new link.')
  else if (code === 'full') showMessage('happy', 'This invite is full', 'Your friend already has plenty of lines. Ask them for a new link to add yours.')
  else if (code === 'no_invite') showMessage('suspicious', 'This invite doesn’t work', 'Check that you have the whole link, or ask your friend for a new one.')
  else return false
  return true
}

function stopPlaying() {
  audio?.pause()
  audio = null
  playingTake = null
}

async function playTake(take) {
  const wasPlaying = playingTake === take
  stopPlaying()
  if (!wasPlaying) {
    const sound = new Audio(take.url)
    audio = sound
    playingTake = take
    sound.onended = () => {
      if (audio !== sound) return
      stopPlaying()
      render()
    }
    sound.play().catch(() => {
      if (audio !== sound) return // Stopped before it got going.
      stopPlaying()
      setError('That line wouldn’t play. Delete it and record it again.')
      render()
    })
  }
  render()
}

function render() {
  for (const { level, name } of LEVELS) {
    const panel = panels[level]
    const mine = recording?.level === level
    $('ul', panel).replaceChildren(...takes[level].map((take, i) => {
      const item = document.createElement('li')
      const label = document.createElement('span')
      label.textContent = `Line ${i + 1}, ${take.seconds} sec`
      const play = document.createElement('button')
      play.type = 'button'
      play.textContent = playingTake === take ? 'Stop' : 'Play'
      play.disabled = Boolean(recording)
      play.setAttribute('aria-label', `${play.textContent} ${name} line ${i + 1}`)
      play.onclick = () => void playTake(take)
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = 'Delete'
      remove.disabled = sending
      remove.setAttribute('aria-label', `Delete ${name} line ${i + 1}`)
      remove.onclick = () => {
        if (playingTake === take) stopPlaying()
        URL.revokeObjectURL(take.url)
        takes[level] = takes[level].filter((t) => t !== take)
        render()
      }
      item.append(label, play, remove)
      return item
    }))
    const button = $('.record', panel)
    const full = takes[level].length >= MAX_PER_LEVEL
    button.classList.toggle('recording', mine)
    button.disabled = sending || (recording ? !mine || !recording.recorder : full)
    if (mine) button.textContent = recording.recorder ? `Stop (${recording.left} sec left)` : 'Starting the microphone'
    else button.textContent = full ? 'That’s the most you can add' : takes[level].length ? 'Record another' : 'Record'
  }
  const send = $('#send')
  send.disabled = sending || Boolean(recording)
  send.textContent = sending ? 'Sending' : from ? `Send to ${from}` : 'Send to your friend'
}

async function record(level) {
  if (recording) {
    recording.recorder?.stop()
    return
  }
  setError('')
  stopPlaying()
  const mine = (recording = { level, recorder: null, left: MAX_SECONDS })
  render()

  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64000 })
    const chunks = []
    let started = 0
    let ticking = 0
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
    recorder.onstart = () => {
      started = performance.now()
      ticking = setInterval(() => {
        mine.left = Math.max(0, Math.ceil(MAX_SECONDS - (performance.now() - started) / 1000))
        if (!mine.left && recorder.state === 'recording') recorder.stop()
        // Only the label changes, so the button keeps focus and stays tappable.
        else $('.record', panels[level]).textContent = `Stop (${mine.left} sec left)`
      }, 200)
    }
    recorder.onstop = () => {
      clearInterval(ticking)
      stream.getTracks().forEach((track) => track.stop())
      recording = null
      const lasted = started ? performance.now() - started : 0
      if (!chunks.length || lasted < 400) {
        setError('That was too short to hear. Try again, then tap Stop when you’re done.')
      } else {
        const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0].type })
        takes[level].push({ blob, url: URL.createObjectURL(blob), seconds: Math.max(1, Math.round(lasted / 1000)) })
      }
      render()
    }
    recorder.start()
    mine.recorder = recorder
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop())
    recording = null
    setError(
      error?.name === 'NotAllowedError'
        ? 'The microphone is blocked. Allow it for this page in your browser settings, then tap Record again.'
        : 'The microphone didn’t start. Check that nothing else is using it, then tap Record again.'
    )
  }
  render()
}

async function send(event) {
  event.preventDefault()
  if (sending || recording) return
  if (!LEVELS.some(({ level }) => takes[level].length)) {
    setError('Record at least one line first.')
    return
  }
  const body = new FormData()
  body.set('name', $('#name').value.trim())
  body.set('batch', batch)
  for (const { level } of LEVELS) for (const take of takes[level]) body.append(`level${level}`, take.blob, 'line')

  setError('')
  stopPlaying()
  sending = true
  render()
  try {
    const response = await fetch(`${inviteApi}/lines`, { method: 'POST', body })
    if (response.ok) {
      const count = LEVELS.reduce((sum, { level }) => sum + takes[level].length, 0)
      for (const { level } of LEVELS) takes[level] = []
      showMessage('happy', 'Sent', `${from || 'Your friend'} will hear ${count === 1 ? 'it' : 'them'} next time they slack off. Don’t spoil it.`)
      return
    }
    const { error } = await response.json().catch(() => ({}))
    if (['expired', 'full', 'no_invite'].includes(error)) {
      for (const { level } of LEVELS) takes[level] = []
      showClosed(error)
    } else if (error === 'slow_down') setError('Too many tries. Wait a minute, then send again.')
    else setError('Your lines weren’t sent. They’re still here, so try again.')
  } catch {
    setError('Your lines weren’t sent. Check your connection and try again. They’re still here.')
  } finally {
    sending = false
    render()
  }
}

async function open() {
  showMessage('idle', 'Opening your invite', '')
  let response
  try {
    response = await fetch(inviteApi)
    const reply = await response.json()
    if (!response.ok) {
      if (showClosed(reply.error)) return
      throw new Error(reply.error)
    }
    from = reply.from
  } catch {
    showMessage('suspicious', 'The invite didn’t load', 'Check your connection.', open)
    return
  }
  // Links opened inside apps such as Instagram often can't reach the microphone.
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    showMessage('suspicious', 'This browser can’t record', 'Copy the link and open it in Safari or Chrome.')
    return
  }
  $('#recorder h1').textContent = from ? `${from} wants you to yell at them` : 'Your friend wants you to yell at them'
  $('#message').hidden = true
  $('#recorder').hidden = false
  render()
}

for (const { level, name, face, when, idea } of LEVELS) {
  const panel = $('#level').content.cloneNode(true).firstElementChild
  panel.classList.add(`level-${level}`)
  drawFace($('svg', panel), face)
  $('h2', panel).textContent = name
  $('.when', panel).textContent = when
  $('.idea', panel).textContent = idea
  $('.record', panel).onclick = () => void record(level)
  panels[level] = panel
  $('#levels').append(panel)
}
$('form').onsubmit = (event) => void send(event)
addEventListener('beforeunload', (event) => {
  if (LEVELS.some(({ level }) => takes[level].length)) event.preventDefault()
})
void open()
