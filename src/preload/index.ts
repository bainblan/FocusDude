import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared/types'

function listen<T>(channel: string) {
  return (cb: (value: T) => void) => {
    const handler = (_e: unknown, value: T): void => cb(value)
    ipcRenderer.on(channel, handler)
    return () => void ipcRenderer.off(channel, handler)
  }
}

const api: Api = {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  setApiKey: (key) => ipcRenderer.invoke('settings:key', key),
  saveClip: (name, mime, bytes) => ipcRenderer.invoke('clip:save', name, mime, bytes),
  readClip: (file) => ipcRenderer.invoke('clip:read', file),
  start: (goals) => ipcRenderer.invoke('session:start', goals),
  stop: () => ipcRenderer.invoke('session:stop'),
  setPaused: (paused) => ipcRenderer.invoke('session:pause', paused),
  allowCurrentWindow: () => ipcRenderer.invoke('session:allow'),
  reportAttention: (report) => ipcRenderer.send('attention', report),
  sendPhoto: (jpeg) => ipcRenderer.send('photo', jpeg),
  setOverlayInteractive: (on) => ipcRenderer.send('overlay:interactive', on),
  onState: listen('state'),
  onWarn: listen('warn'),
  onWantPhoto: (cb) => listen<void>('want-photo')(cb)
}

contextBridge.exposeInMainWorld('focusdude', api)
