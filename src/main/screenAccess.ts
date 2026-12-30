import { desktopCapturer, shell, systemPreferences } from 'electron'

/** macOS counts reading other apps' window titles as screen recording. */
export const needsScreenAccess = (): boolean =>
  process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted'

export async function openScreenAccess(): Promise<void> {
  // The app isn't in the list until it has asked once. A 1 pixel request is enough, and the result is thrown away.
  await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => {})
  await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
}
