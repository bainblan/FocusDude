import { app } from 'electron'
import updater from 'electron-updater'

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

/** Downloads new versions from GitHub in the background. They install when the app closes, so a session is never cut short. */
export function keepUpdated(): void {
  // Macs only accept signed updates, and there's no Mac or Linux version yet.
  if (!app.isPackaged || process.platform !== 'win32') return
  const { autoUpdater } = updater
  // Without a listener, a failed check would be thrown. Being offline is normal, so the next check tries again.
  autoUpdater.on('error', (error) => console.warn('Could not update:', error.message))
  const check = (): void => void autoUpdater.checkForUpdates().catch(() => {})
  check()
  setInterval(check, CHECK_EVERY_MS)
}
