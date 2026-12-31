// Opens a packaged copy of the app with a pretend camera and starts a session. Needs playwright-core installed beside it.
// With --first-open it stops before the session, to check the window opens before macOS has been asked for the camera.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright-core'

const profile = mkdtempSync(path.join(tmpdir(), 'focusdude-'))
writeFileSync(path.join(profile, 'settings.json'), '{"volume":0}')
const app = await _electron.launch({
  executablePath: process.argv[2],
  // Not --use-fake-ui-for-media-stream: with it, the app believes macOS has already allowed the camera.
  args: [`--user-data-dir=${profile}`, '--use-fake-device-for-media-stream'],
  // Goes nowhere, so a test never spends the AI budget.
  env: { ...process.env, FOCUSDUDE_SERVER: 'http://127.0.0.1:9' }
})
let failed = false
const check = (name, ok, detail = '') => {
  failed ||= !ok
  console.log(ok ? 'PASS' : 'FAIL', name, detail)
}
try {
  app.process().stderr.on('data', (text) => console.log('app:', String(text).trim().slice(0, 300)))
  const deadline = Date.now() + 60_000
  let main
  while (!(main = app.windows().find((p) => p.url().includes('index.html')))) {
    if (Date.now() > deadline) throw new Error('The window never opened')
    await new Promise((r) => setTimeout(r, 100))
  }
  main.on('pageerror', (error) => console.log('page error:', error.message))
  await main.waitForSelector('#goals')
  const { needsScreenAccess, cameraAllowed } = await main.evaluate(() => window.focusdude.getSettings())
  check('screen access card matches', (await main.getByText('Let FocusDude see your window titles').count()) === Number(needsScreenAccess), `needed: ${needsScreenAccess}`)
  if (process.argv[3] === '--first-open') {
    await main.waitForTimeout(3_000)
    await main.screenshot({ path: path.join(import.meta.dirname, 'first-open.png') })
    check('camera waits to be allowed', (await main.locator('.preview').count()) === Number(cameraAllowed), `allowed: ${cameraAllowed}`)
    process.exitCode = failed ? 1 : 0
    app.process().kill()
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
  const quit = new Promise((resolve) => app.process().once('exit', () => resolve(true)))
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('index'))
    setTimeout(() => w.close(), 50)
  })
  check('quits when closed during a session', await Promise.race([quit, new Promise((r) => setTimeout(r, 8_000, false))]))
} catch (error) {
  check('no errors', false, error.message)
} finally {
  app.process().kill()
}
process.exit(failed ? 1 : 0)
