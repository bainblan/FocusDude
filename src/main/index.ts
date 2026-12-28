import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, ipcMain, net, protocol, screen, session as electronSession, shell, systemPreferences } from 'electron'
import type { AttentionReport, SessionState, Settings } from '../shared/types'
import { Claude } from './claude'
import { IDLE, Session } from './session'
import { Store } from './store'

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
    width: 440, height: 760, minWidth: 380, minHeight: 620,
    title: 'FocusDude', backgroundColor: '#c9d3f5', autoHideMenuBar: true, webPreferences
  })
  main.on('closed', () => app.quit())
  load(main, 'index.html')

  overlay = new BrowserWindow({
    ...OVERLAY, show: false, frame: false, transparent: true, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, hasShadow: false, webPreferences
  })
  overlay.setAlwaysOnTop(true, 'screen-saver')
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  overlay.setIgnoreMouseEvents(true, { forward: true })
  load(overlay, 'overlay.html')

  for (const win of [main, overlay]) {
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (event) => event.preventDefault())
  }
}

function publish(state: SessionState): void {
  main?.webContents.send('state', state)
  if (!overlay) return
  overlay.webContents.send('state', state)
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

function stopSession(): void {
  session?.stop()
  session = null
  publish(IDLE)
}

function registerIpc(): void {
  ipcMain.handle('settings:get', () => store.view())
  ipcMain.handle('settings:save', async (_e, patch: Partial<Settings>) => {
    await store.save(patch)
    return store.view()
  })
  ipcMain.handle('settings:key', (_e, key: string) => {
    store.setApiKey(key)
    return store.view()
  })
  ipcMain.handle('clip:save', (_e, name: string, mime: string, bytes: Uint8Array) => store.saveClip(name, mime, bytes))
  ipcMain.handle('clip:read', (_e, file: string) => store.readClip(file))

  ipcMain.handle('session:start', async (_e, goals: string) => {
    session?.stop()
    await store.save({ lastGoals: goals })
    session = new Session(goals, store.settings, new Claude(store.apiKey()), {
      onState: publish,
      onWarn: (level) => main?.webContents.send('warn', level),
      onWantPhoto: () => main?.webContents.send('want-photo')
    })
  })
  ipcMain.handle('session:stop', stopSession)
  ipcMain.handle('session:pause', (_e, paused: boolean) => session?.setPaused(paused))
  ipcMain.handle('session:allow', () => session?.allowCurrentWindow())
  ipcMain.on('attention', (_e, report: AttentionReport) => session?.setAttention(report))
  ipcMain.on('photo', (_e, jpeg: string) => void session?.judgePhoto(jpeg))
  ipcMain.on('overlay:interactive', (_e, on: boolean) => overlay?.setIgnoreMouseEvents(!on, { forward: true }))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (main?.isMinimized()) main.restore()
    main?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(async () => {
    store = new Store()
    serveRenderer()
    blockOutsideRequests()
    registerIpc()
    electronSession.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'media'))
    if (process.platform === 'darwin') {
      await systemPreferences.askForMediaAccess('camera')
    }
    createWindows()
  })
}
