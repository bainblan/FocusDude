// Opens a packaged copy of the app with a pretend camera and starts a session. Needs playwright-core installed beside it.
// With --first-open it stops before the session, to check the window opens before macOS has been asked for the camera.
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron, chromium } from 'playwright-core'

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
const isMac = process.platform === 'darwin'
/** Settings that never spend the AI budget, make a sound, or touch the real camera. */
function safe(...more) {
  const profile = mkdtempSync(path.join(tmpdir(), 'focusdude-'))
  writeFileSync(path.join(profile, 'settings.json'), '{"volume":0}')
  // The pretend camera also makes the app believe macOS has allowed it, so a first open goes without.
  return {
    args: [`--user-data-dir=${profile}`, ...(firstOpen ? [] : ['--use-fake-device-for-media-stream']), ...more],
    env: { ...process.env, FOCUSDUDE_SERVER: 'http://127.0.0.1:9' }
  }
}
/** Waits for the app to go away. If it's slow on a Mac, also prints what it's busy with. */
async function goesAway(running, sentAt = Date.now()) {
  const gone = new Promise((resolve) => (running.exitCode ?? running.signalCode) === null ? running.once('exit', () => resolve(true)) : resolve(true))
  const within = (ms) => Promise.race([gone, new Promise((r) => setTimeout(r, ms, false))])
  if (!(await within(8_000)) && isMac) {
    const { stdout } = spawnSync('sample', [String(running.pid), '2'], { encoding: 'utf8' })
    console.log('busy with:\n' + String(stdout).split('\n').filter((l) => /^ {4}/.test(l)).slice(0, 45).join('\n'))
  }
  const ok = await within(20_000)
  return { ok: ok && Date.now() - sentAt < 8_000, detail: ok ? `after ${Date.now() - sentAt} ms` : 'never' }
}

async function open() {
  const app = await _electron.launch({ executablePath: process.argv[2], ...safe() })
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

/** Runs a Mac command that might never finish. */
function run(cmd, ...args) {
  const started = Date.now()
  const { error } = spawnSync(cmd, args, { stdio: 'ignore', timeout: 20_000, killSignal: 'SIGKILL' })
  if (error || Date.now() - started > 5_000) console.log('slow command:', cmd, args.slice(0, 2).join(' '), Date.now() - started, 'ms', error?.code ?? '')
}

/** Puts another app in front and checks FocusDude notices which document it has open. */
async function readsTitles() {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'doc-')), 'JoJo Siwa dances.txt')
  writeFileSync(file, 'hello')
  run('open', '-a', 'TextEdit', file)
  const saw = await main
    .waitForFunction(() => JSON.stringify([window.latest?.window, window.latest?.reason]).includes('JoJo Siwa'), null, { timeout: 25_000 })
    .then(() => true, () => false)
  check('reads window titles', saw, JSON.stringify(await main.evaluate(() => [window.latest.window, window.latest.reason, window.latest.notice])))
  if (!saw) {
    const helper = path.join(process.argv[2], '../../Resources/windows')
    for (const [cmd, ...args] of [['ls', '-l', helper], ['codesign', '-dv', helper], [helper]]) {
      const { status, signal, stdout, stderr, error } = spawnSync(cmd, args, { encoding: 'utf8', timeout: 10_000 })
      console.log('helper', args.at(-1), JSON.stringify({ status, signal, out: stdout?.slice(0, 700), err: stderr?.slice(0, 500), error: error?.message }))
    }
  }
}

/** Opens a web page that has nothing to do with the goal. */
async function catchesPages(browsers) {
  const page = path.join(mkdtempSync(path.join(tmpdir(), 'page-')), 'page.html')
  writeFileSync(page, '<!doctype html><html><head><meta charset="utf-8"><title>Karate chopping compilation - YouTube</title></head><body>hello</body></html>')
  for (const browser of browsers) {
    if (browser === 'Google Chrome') {
      // Opening it the usual way never finishes on GitHub's Macs.
      const profile = mkdtempSync(path.join(tmpdir(), 'chrome-'))
      const flags = [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--use-mock-keychain']
      spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [...flags, page], { stdio: 'ignore', detached: true }).unref()
    } else run('open', '-a', browser, page)
    const caught = await main
      .waitForFunction((b) => window.latest?.reason?.kind === 'screen' && window.latest.window?.app === b && window.latest.window.title.includes('Karate'), browser, { timeout: 40_000 })
      .then(() => true, () => false)
    check(`catches an unrelated page in ${browser}`, caught, JSON.stringify(await main.evaluate(() => [window.latest.phase, window.latest.window, window.latest.reason])))
    if (!caught) run('screencapture', '-x', path.join(import.meta.dirname, `missed-${browser}.png`))
    run('pkill', '-x', browser)
    await main.waitForTimeout(1_500)
  }
}

/** Finds the page of an app that was opened with a remote debugging port. */
async function connect(port) {
  let browser
  for (let i = 0; !browser; i++) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch((error) => {
      if (i > 40) throw error
    })
    if (!browser) await new Promise((r) => setTimeout(r, 500))
  }
  for (let i = 0; i < 40; i++) {
    const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('index.html'))
    if (page) return { browser, page }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('The window never opened')
}

/**
 * Opens it from Finder's side, so macOS checks FocusDude's own permissions. Started from a script, it borrows the script's.
 * With --finder-new nothing has been allowed yet. With --finder-allowed, screen recording and the camera have.
 */
async function openedFromFinder(allowed) {
  const port = 9334
  const { args, env } = safe(`--remote-debugging-port=${port}`)
  const bundle = path.join(process.argv[2], '../../..')
  // Stands in for GitHub, with a newer version out for someone new, and an older one once everything is allowed.
  const releases = createServer((_, res) => res.end(JSON.stringify({ tag_name: allowed ? 'v0.0.1' : 'v99.0.0' })))
  await new Promise((resolve) => releases.listen(9335, '127.0.0.1', resolve))
  run('open', '-n', '-a', bundle, '--env', `FOCUSDUDE_SERVER=${env.FOCUSDUDE_SERVER}`, '--env', 'FOCUSDUDE_LATEST=http://127.0.0.1:9335', '--args', ...args)
  const { browser, page } = await connect(port)
  main = page
  await page.waitForSelector('#goals')
  const { needsScreenAccess } = await page.evaluate(() => window.focusdude.getSettings())
  check(allowed ? 'knows it may read titles' : 'knows it needs permission', needsScreenAccess === !allowed, `needed: ${needsScreenAccess}`)
  const button = page.getByText('Open System Settings')
  check(allowed ? "doesn't ask again" : 'asks for it on the main screen', (await button.count()) === Number(!allowed))
  const notice = await page.waitForSelector('text=FocusDude 99.0.0 is out', { timeout: allowed ? 3_000 : 15_000 }).then(() => true, () => false)
  check(allowed ? "doesn't mention an older version" : 'says a new version is out', notice === !allowed)
  await page.fill('#goals', 'Write about the Roman Empire')
  check(allowed ? 'can start' : "can't start without it", (await page.locator('button.primary').isEnabled()) === allowed)
  await page.screenshot({ path: path.join(import.meta.dirname, `finder-${allowed ? 'allowed' : 'new'}.png`) })
  if (allowed) {
    await page.evaluate(() => window.focusdude.onState((s) => (window.latest = s)))
    await page.click('button.primary')
    await page.waitForSelector('text=End session', { timeout: 60_000 })
    await readsTitles()
    await catchesPages(['Safari'])
  } else if (await button.count()) {
    await button.click()
    await page.waitForTimeout(6_000)
    check('opens System Settings', spawnSync('pgrep', ['-x', 'System Settings']).status === 0)
    run('screencapture', '-x', path.join(import.meta.dirname, 'permission.png'))
  }
  await page.evaluate(() => void setTimeout(() => window.close(), 300))
  await browser.close()
  const isOpen = () => spawnSync('pgrep', ['-f', `remote-debugging-port=${port}`]).status === 0
  for (let i = 0; isOpen() && i < 20; i++) await new Promise((r) => setTimeout(r, 500))
  check('closes', !isOpen())
  spawnSync('pkill', ['-9', '-f', `remote-debugging-port=${port}`])
}

/** Closing again, but opened the way a person would. The test tool can hold a closing app open. */
async function closesAlone(how = 'closed') {
  const port = 9333
  const { args, env } = safe(`--remote-debugging-port=${port}`)
  const child = spawn(process.argv[2], args, { env, stdio: 'ignore' })
  try {
    const { browser, page } = await connect(port)
    await page.fill('#goals', 'Write about the Roman Empire')
    await page.click('button.primary')
    await page.waitForSelector('text=End session', { timeout: 60_000 })
    await page.waitForTimeout(3_000)
    const sentAt = Date.now()
    // On Windows a page closing itself doesn't always count, so press the real close button.
    if (how === 'quit') child.kill('SIGTERM')
    else if (process.platform !== 'win32') await page.evaluate(() => void setTimeout(() => window.close(), 300))
    await browser.close()
    if (process.platform === 'win32') spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${child.pid}).CloseMainWindow()`])
    const { ok, detail } = await goesAway(child, sentAt)
    check(`quits when ${how} during a session`, ok, detail)
  } finally {
    if ((child.exitCode ?? child.signalCode) === null) child.kill('SIGKILL')
  }
}

let app, running, main
try {
  if (process.argv[3]?.startsWith('--finder-')) {
    await openedFromFinder(process.argv[3] === '--finder-allowed')
    process.exit(failed ? 1 : 0)
  }
  ;({ app, running, main } = await open())
  // Face tracking needs WebGL, which GitHub's Intel Macs don't have, not even done in software.
  const tracks = await main.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2')))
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
  await main.waitForFunction(() => ['yellow', 'red'].includes(window.latest?.phase), null, { timeout: 40_000 })
  const popup = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('overlay'))
    return { visible: w.isVisible(), ...w.getBounds() }
  })
  check('timer pops up', popup.visible, JSON.stringify(popup))
  console.log('state', JSON.stringify(await main.evaluate(() => window.latest)))
  await main.screenshot({ path: path.join(import.meta.dirname, 'session.png') })
  check('no page errors', !tracks || !pageErrors.length, pageErrors.length ? `${pageErrors.length}, first: ${pageErrors[0]}` : '')
  if (isMac) {
    await readsTitles()
    await catchesPages(['Safari', 'Google Chrome'])
  }
  const sentAt = Date.now()
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('index'))
    setTimeout(() => w.close(), 50)
  })
  const attached = await goesAway(running, sentAt)
  console.log('closed with the test tool attached:', attached.ok, attached.detail)
  // Whether it gets stuck depends on timing, so try more than once.
  for (const how of isMac ? ['closed', 'quit', 'closed', 'quit', 'closed', 'quit'] : ['closed']) await closesAlone(how)
} catch (error) {
  check('no errors', false, error.message)
  // Says whether the camera dropped out, which leaves the timer with nothing to go on.
  const why = () => ({ state: window.latest, camera: document.querySelector('video')?.srcObject?.active, page: document.body.innerText.slice(0, 400) })
  console.log(JSON.stringify(await main?.evaluate(why).catch(() => 'page gone')))
} finally {
  if (running) close(running)
}
process.exit(failed ? 1 : 0)
