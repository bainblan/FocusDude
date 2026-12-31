// Opens a packaged copy of the app with a pretend camera and starts a session. Needs playwright-core installed beside it.
// With --first-open it stops before the session, to check the window opens before macOS has been asked for the camera.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright-core'

const firstOpen = process.argv[3] === '--first-open'
if (firstOpen && process.platform !== 'darwin') throw new Error('--first-open is only for Macs. Elsewhere it would turn on the real camera.')
const profile = mkdtempSync(path.join(tmpdir(), 'focusdude-'))
writeFileSync(path.join(profile, 'settings.json'), '{"volume":0}')
const app = await _electron.launch({
  executablePath: process.argv[2],
  args: [
    `--user-data-dir=${profile}`,
    // The pretend camera also makes the app believe macOS has allowed it, so a first open goes without.
    ...(firstOpen ? [] : ['--use-fake-device-for-media-stream']),
    // GitHub's Macs have no graphics chip, which the face tracking needs.
    ...(process.platform === 'darwin' || process.env.SOFTWARE_GRAPHICS ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])
  ],
  // Goes nowhere, so a test never spends the AI budget.
  env: { ...process.env, FOCUSDUDE_SERVER: 'http://127.0.0.1:9' }
})
// Asked for now, because it can't be once the app has quit.
const running = app.process()
let failed = false
const check = (name, ok, detail = '') => {
  failed ||= !ok
  console.log(ok ? 'PASS' : 'FAIL', name, detail)
}
try {
  const seen = new Set()
  running.stderr.on('data', (text) => {
    // Many repeat several times a second, differing only in numbers.
    const kind = String(text).replace(/\d+/g, '').slice(0, 120)
    if (!seen.has(kind)) console.log('app:', String(text).trim().slice(0, 300))
    seen.add(kind)
  })
  const deadline = Date.now() + 60_000
  let main
  while (!(main = app.windows().find((p) => p.url().includes('index.html')))) {
    if (Date.now() > deadline) throw new Error('The window never opened')
    await new Promise((r) => setTimeout(r, 100))
  }
  const pageErrors = []
  main.on('pageerror', (error) => pageErrors.push(error.message))
  await main.waitForSelector('#goals')
  const { needsScreenAccess, cameraAllowed } = await main.evaluate(() => window.focusdude.getSettings())
  check('screen access card matches', (await main.getByText('Let FocusDude see your window titles').count()) === Number(needsScreenAccess), `needed: ${needsScreenAccess}`)
  if (firstOpen) {
    await main.waitForTimeout(3_000)
    await main.screenshot({ path: path.join(import.meta.dirname, 'first-open.png') })
    check('camera waits to be allowed', !cameraAllowed && (await main.getByText('The camera comes on when you press').isVisible()), `allowed: ${cameraAllowed}`)
    process.exitCode = failed ? 1 : 0
    running.kill()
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
  // A pretend camera has no face in it, so the timer pops up, or sooner if another window counts as a distraction.
  await main.waitForFunction(() => ['yellow', 'red'].includes(window.latest?.phase), null, { timeout: 60_000 })
  const popup = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('overlay'))
    return { visible: w.isVisible(), ...w.getBounds() }
  })
  check('timer pops up', popup.visible, JSON.stringify(popup))
  console.log('state', JSON.stringify(await main.evaluate(() => window.latest)))
  await main.screenshot({ path: path.join(import.meta.dirname, 'session.png') })
  check('no page errors', !pageErrors.length, pageErrors.length ? `${pageErrors.length}, first: ${pageErrors[0]}` : '')
  const quit = new Promise((resolve) => running.once('exit', () => resolve(true)))
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('index'))
    setTimeout(() => w.close(), 50)
  })
  check('quits when closed during a session', await Promise.race([quit, new Promise((r) => setTimeout(r, 8_000, false))]))
} catch (error) {
  check('no errors', false, error.message)
  // Says whether the camera dropped out, which leaves the timer with nothing to go on.
  const page = app.windows().find((p) => p.url().includes('index.html'))
  const why = () => ({ state: window.latest, camera: document.querySelector('video')?.srcObject?.active, page: document.body.innerText.slice(0, 400) })
  console.log(JSON.stringify(await page?.evaluate(why).catch(() => 'page gone')))
} finally {
  running.kill()
}
process.exit(failed ? 1 : 0)
