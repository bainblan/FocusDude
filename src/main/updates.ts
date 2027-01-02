import { app } from 'electron'
import updater from 'electron-updater'
import { isNewer } from '../shared/version'
import { request } from './server'

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000
const LATEST = process.env['FOCUSDUDE_LATEST'] ?? 'https://api.github.com/repos/bainblan/FocusDude/releases/latest'

let found: string | null = null

/** The version a Mac user should download, if there's a newer one. */
export const newVersion = (): string | null => found

/** Windows updates itself. Macs only accept signed updates, so there the user is told about new versions instead. */
export function keepUpdated(onFound: () => void): void {
  if (!app.isPackaged) return
  const look = process.platform === 'win32' ? updateItself() : process.platform === 'darwin' ? () => lookForNew(onFound) : null
  if (!look) return
  // Being offline is normal, so the next check tries again.
  const check = (): void => void look().catch((error: Error) => console.warn('Could not check for updates:', error.message))
  check()
  setInterval(check, CHECK_EVERY_MS)
}

/** Downloads new versions from GitHub in the background. They install when the app closes, so a session is never cut short. */
function updateItself(): () => Promise<unknown> {
  const { autoUpdater } = updater
  // Without a listener, a failed check would be thrown.
  autoUpdater.on('error', (error) => console.warn('Could not update:', error.message))
  return () => autoUpdater.checkForUpdates()
}

async function lookForNew(onFound: () => void): Promise<void> {
  const { tag_name: tag } = (await (await request('GET', LATEST)).json()) as { tag_name?: unknown }
  const version = String(tag).replace(/^v/, '')
  if (version === found || !isNewer(version, app.getVersion())) return
  found = version
  onFound()
}
