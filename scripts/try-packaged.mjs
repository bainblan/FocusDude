// Opens a packaged copy of the app with a pretend camera and starts a session. Needs playwright-core installed beside it.
// With --first-open it stops before the session, to check the window opens before macOS has been asked for the camera.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright-core'

const firstOpen = process.argv[3] === '--first-open'
if (firstOpen && process.platform !== 'darwin') throw new Error('--first-open is only for Macs. Elsewhere it would turn on the real camera.')
let failed = false
const check = (name, ok, detail = '') => {
  failed ||= !ok
  console.log(ok ? 'PASS' : 'FAIL', name, detail)
}
/** On Windows the process is a shell around the app, and stopping only that leaves the app open. */
const close = (running) => {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(running.pid), '/t', '/f'])
  else running.kill('SIGKILL')
}
/** Face tracking needs WebGL. GitHub's Intel Macs have no graphics chip, so there it has to be done in software. */
const SOFTWARE = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
const GRAPHICS = [[], SOFTWARE, [...SOFTWARE, '--disable-gpu-sandbox'], [...SOFTWARE, '--in-process-gpu', '--no-sandbox']]

async function open(graphics) {
  const profile = mkdtempSync(path.join(tmpdir(), 'focusdude-'))
  writeFileSync(path.join(profile, 'settings.json'), '{"volume":0}')
  const app = await _electron.launch({
    executablePath: process.argv[2],
    args: [
      `--user-data-dir=${profile}`,
      // The pretend camera also makes the app believe macOS has allowed it, so a first open goes without.
      ...(firstOpen ? [] : ['--use-fake-device-for-media-stream']),
      ...graphics
    ],
    // Goes nowhere, so a test never spends the AI budget.
    env: { ...process.env, FOCUSDUDE_SERVER: 'http://127.0.0.1:9' }
  })
  const seen = new Set()
  // Asked for now, because it can't be once the app has quit.
  const running = app.process()
  running.stderr.on('data', (text) => {
    // Many repeat several times a second, differing only in numbers.
    const kind = String(text).replace(/\d+/g, '').slice(0, 120)
    if (!seen.has(kind)) console.log('app:', String(text).trim().slice(0, 300))
    seen.add(kind)
  })
  const deadline = Date.now() + 60_000
  let main
  while (!(main = app.windows().find((p) => p.url().includes('index.html')))) {
    if (Date.now() > deadline) {
      close(running)
      throw new Error('The window never opened')
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  await main.waitForSelector('#goals')
  return { app, running, main }
}

let app, running, main
let tracks = false
try {
  for (const graphics of firstOpen ? [[]] : GRAPHICS) {
    if (running) close(running)
    ;({ app, running, main } = await open(graphics))
    tracks = await main.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2')))
    console.log('graphics', graphics.join(' ') || 'normal', tracks ? 'work' : "don't work")
    if (tracks) break
  }
  const pageErrors = []
  main.on('pageerror', (error) => pageErrors.push(error.message))
  const { needsScreenAccess, cameraAllowed } = await main.evaluate(() => window.focusdude.getSettings())
  check('screen access card matches', (await main.getByText('Let FocusDude see your window titles').count()) === Number(needsScreenAccess), `needed: ${needsScreenAccess}`)
  if (firstOpen) {
    await main.waitForTimeout(3_000)
    await main.screenshot({ path: path.join(import.meta.dirname, 'first-open.png') })
    check('camera waits to be allowed', !cameraAllowed && (await main.getByText('The camera comes on when you press').isVisible()), `allowed: ${cameraAllowed}`)
    process.exitCode = failed ? 1 : 0
    close(running)
    process.exit()
  }
  check('camera is allowed', cameraAllowed)
  await main.waitForSelector('.preview', { timeout: 20_000 })
  await main.screenshot({ path: path.join(import.meta.dirname, 'home.png') })
  await main.evaluate(() => window.focusdude.onState((s) => (window.latest = s)))
  await main.fill('#goals', 'Write about the Roman Empire')
  await main.click('button.primary')
  await main.waitForSelector('text=End session', { timeout: 60_000 })
  check('session starts', true)
  if (!tracks) {
    console.log('SKIP face tracking, since no graphics work here. Telling the app nobody is there instead.')
    await main.evaluate(() => setInterval(() => window.focusdude.reportAttention({ attention: 'absent', bookVisible: false }), 200))
  }
  // A pretend camera has no face in it, so the timer pops up, or sooner if another window counts as a distraction.
  await main.waitForFunction(() => ['yellow', 'red'].includes(window.latest?.phase), null, { timeout: 60_000 })
  const popup = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('overlay'))
    return { visible: w.isVisible(), ...w.getBounds() }
  })
  check('timer pops up', popup.visible, JSON.stringify(popup))
  console.log('state', JSON.stringify(await main.evaluate(() => window.latest)))
  await main.screenshot({ path: path.join(import.meta.dirname, 'session.png') })
  check('no page errors', !tracks || !pageErrors.length, pageErrors.length ? `${pageErrors.length}, first: ${pageErrors[0]}` : '')
  const quit = new Promise((resolve) => running.once('exit', () => resolve(true)))
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('index'))
    setTimeout(() => w.close(), 50)
  })
  check('quits when closed during a session', await Promise.race([quit, new Promise((r) => setTimeout(r, 8_000, false))]))
} catch (error) {
  check('no errors', false, error.message)
  // Says whether the camera dropped out, which leaves the timer with nothing to go on.
  const why = () => ({ state: window.latest, camera: document.querySelector('video')?.srcObject?.active, page: document.body.innerText.slice(0, 400) })
  console.log(JSON.stringify(await main?.evaluate(why).catch(() => 'page gone')))
} finally {
  if (running) close(running)
}
process.exit(failed ? 1 : 0)
