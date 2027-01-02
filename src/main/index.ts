import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, clipboard, ipcMain, net, protocol, screen, session as electronSession, shell } from 'electron'
import type { AttentionReport, Level, Preferences, SessionState, SettingsView } from '../shared/types'
import { askForCamera } from './cameraAccess'
import { Friends } from './friends'
import { Judge } from './judge'
import { openScreenAccess } from './screenAccess'
import { IDLE, Session } from './session'
import { Store } from './store'
import { keepUpdated } from './updates'

const here = import.meta.dirname
const rendererDir = path.join(here, '../renderer')
const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'"

const OVERLAY = { width: 320, height: 190 }

// file:// pages can't fetch the vision models, so the app is served from its own scheme.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }
])
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

let store: Store
let friends: Friends
let collectedAt = 0
let main: BrowserWindow | null = null
let overlay: BrowserWindow | null = null
let session: Session | null = null

function serveRenderer(): void {
  protocol.handle('app', async (request) => {
    const file = path.join(rendererDir, decodeURIComponent(new URL(request.url).pathname))
    if (!file.startsWith(rendererDir + path.sep)) return new Response(null, { status: 403 })
    const response = await net.fetch(pathToFileURL(file).toString())
    const headers = new Headers(response.headers)
    headers.set('Content-Security-Policy', CSP)
    return new Response(response.body, { status: response.status, headers })
  })
}

/** Pages only ever talk to the app itself. This also stops the vision library's usage logging. */
function blockOutsideRequests(): void {
  // file: is how serveRenderer reads the bundle; pages on app: cannot request it themselves.
  const allowed = ['app:', 'file:', 'blob:', 'data:', 'devtools:']
  electronSession.defaultSession.webRequest.onBeforeRequest(({ url }, done) => {
    const { protocol: scheme, host } = new URL(url)
    done({ cancel: !allowed.includes(scheme) && !(devUrl && host === new URL(devUrl).host) })
  })
}

function load(win: BrowserWindow, page: string): void {
  void win.loadURL(devUrl ? `${devUrl}/${page}` : `app://focusdude/${page}`)
}

const webPreferences = {
  preload: path.join(here, '../preload/index.cjs'),
  sandbox: true,
  // The camera loop has to keep running while the window is minimized.
  backgroundThrottling: false
}

function createWindows(): void {
  main = new BrowserWindow({
    width: 1280, height: 800, minWidth: 820, minHeight: 560, show: false,
    title: 'FocusDude', backgroundColor: '#c9d3f5', autoHideMenuBar: true, webPreferences
  })
  main.maximize()
  main.on('closed', () => {
    session?.stop()
    session = null
    main = null
    app.quit()
  })
  main.on('focus', collectLines)
  load(main, 'index.html')

  overlay = new BrowserWindow({
    ...OVERLAY, show: false, frame: false, transparent: true, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, hasShadow: false, webPreferences,
    // Lets it float over another app's full-screen window on a Mac.
    ...(process.platform === 'darwin' && { type: 'panel' })
  })
  overlay.setAlwaysOnTop(true, 'screen-saver')
  overlay.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    // Otherwise macOS takes the app out of the Dock.
    skipTransformProcessType: true
  })
  overlay.setIgnoreMouseEvents(true, { forward: true })
  load(overlay, 'overlay.html')

  for (const win of [main, overlay]) {
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url)
      return { action: 'deny' }
    })
    // Pages stay put, but may reload themselves, which the dev server relies on.
    win.webContents.on('will-navigate', (event) => {
      if (event.url !== win.webContents.getURL()) event.preventDefault()
    })
  }
}

/** While the app closes, its windows go one at a time. Using one that's gone is an error, which would keep the app open. */
const isOpen = (win: BrowserWindow | null): win is BrowserWindow =>
  Boolean(win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed())

function send(win: BrowserWindow | null, channel: string, ...args: unknown[]): void {
  if (isOpen(win)) win.webContents.send(channel, ...args)
}

function publish(state: SessionState): void {
  send(main, 'state', state)
  send(overlay, 'state', state)
  if (!isOpen(overlay)) return
  const wanted = state.running && !state.paused && state.phase !== 'focused'
  if (wanted && !overlay.isVisible()) {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    overlay.setBounds({ ...OVERLAY, x: workArea.x, y: workArea.y + workArea.height - OVERLAY.height })
    overlay.showInactive()
  } else if (!wanted && overlay.isVisible()) {
    overlay.setIgnoreMouseEvents(true, { forward: true })
    overlay.hide()
  }
}

/** Friends' lines are picked up at launch, when a session starts, and when you come back to the window. */
function collectLines(): void {
  if (Date.now() - collectedAt < 20_000) return
  collectedAt = Date.now()
  void friends.collect()
}

function stopSession(): void {
  session?.stop()
  session = null
  publish(IDLE)
}

function registerIpc(): void {
  /** For changes to what's saved. The page gets the new settings back. */
  const handleChange = <T extends unknown[]>(channel: string, change: (...args: T) => void | Promise<void>): void =>
    ipcMain.handle(channel, async (_e, ...args): Promise<SettingsView> => {
      await change(...(args as T))
      return store.view()
    })

  ipcMain.handle('settings:get', () => store.view())
  handleChange('settings:save', (patch: Partial<Preferences>) => store.save(patch))
  handleChange('warning:speech', (level: Level, text: string) => store.addSpeech(level, text))
  handleChange('warning:clip', (level: Level, name: string, mime: string, bytes: Uint8Array) =>
    store.addClip(level, name, mime, bytes)
  )
  handleChange('warning:remove', (id: string) => store.removeWarning(id))
  handleChange('warning:heard', (id: string) => store.markHeard(id))
  handleChange('invite:create', async (myName: string) => {
    store.save({ myName })
    await friends.invite(myName)
  })
  handleChange('invite:cancel', (id: string) => friends.cancel(id))
  ipcMain.handle('invite:copy', (_e, id: string) => {
    const invite = store.invites.find((i) => i.id === id)
    if (invite) clipboard.writeText(invite.url)
  })
  ipcMain.handle('clip:read', (_e, file: string) => store.readClip(file))

  ipcMain.handle('camera:ask', askForCamera)
  ipcMain.handle('screen-access:open', openScreenAccess)
  ipcMain.handle('session:start', (_e, goals: string) => {
    session?.stop()
    store.save({ lastGoals: goals })
    collectLines()
    session = new Session(goals, store.settings, new Judge(store.installId), {
      onState: publish,
      onWarn: (level) => send(main, 'warn', level),
      onWantPhoto: () => send(main, 'want-photo')
    })
  })
  ipcMain.handle('session:stop', stopSession)
  ipcMain.handle('session:pause', (_e, paused: boolean) => session?.setPaused(paused))
  ipcMain.handle('session:allow', () => session?.allowCurrentWindow())
  ipcMain.on('attention', (_e, report: AttentionReport) => session?.setAttention(report))
  ipcMain.on('photo', (_e, jpeg: string) => void session?.judgePhoto(jpeg))
  ipcMain.on('overlay:interactive', (_e, on: boolean) => {
    if (isOpen(overlay)) overlay.setIgnoreMouseEvents(!on, { forward: true })
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (main?.isMinimized()) main.restore()
    main?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(() => {
    store = new Store()
    friends = new Friends(store, () => send(main, 'settings', store.view()))
    serveRenderer()
    blockOutsideRequests()
    registerIpc()
    electronSession.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'media'))
    createWindows()
    collectLines()
    keepUpdated(() => send(main, 'settings', store.view()))
  })
}
