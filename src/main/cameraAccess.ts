import { systemPreferences } from 'electron'

const isMac = process.platform === 'darwin'

/** Whether the camera can come on without macOS asking the user first. */
export const cameraAllowed = (): boolean => !isMac || systemPreferences.getMediaAccessStatus('camera') === 'granted'

/** macOS shows its question once. After that this only reports the answer. */
export const askForCamera = async (): Promise<boolean> => !isMac || systemPreferences.askForMediaAccess('camera')
