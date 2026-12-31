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
  addSpeech: (level, text) => ipcRenderer.invoke('warning:speech', level, text),
  addClip: (level, name, mime, bytes) => ipcRenderer.invoke('warning:clip', level, name, mime, bytes),
  removeWarning: (id) => ipcRenderer.invoke('warning:remove', id),
  markHeard: (id) => ipcRenderer.invoke('warning:heard', id),
  readClip: (file) => ipcRenderer.invoke('clip:read', file),
  createInvite: (myName) => ipcRenderer.invoke('invite:create', myName),
  copyInvite: (id) => ipcRenderer.invoke('invite:copy', id),
  cancelInvite: (id) => ipcRenderer.invoke('invite:cancel', id),
  askForCamera: () => ipcRenderer.invoke('camera:ask'),
  openScreenAccess: () => ipcRenderer.invoke('screen-access:open'),
  start: (goals) => ipcRenderer.invoke('session:start', goals),
  stop: () => ipcRenderer.invoke('session:stop'),
  setPaused: (paused) => ipcRenderer.invoke('session:pause', paused),
  allowCurrentWindow: () => ipcRenderer.invoke('session:allow'),
  reportAttention: (report) => ipcRenderer.send('attention', report),
  sendPhoto: (jpeg) => ipcRenderer.send('photo', jpeg),
  setOverlayInteractive: (on) => ipcRenderer.send('overlay:interactive', on),
  onSettings: listen('settings'),
  onState: listen('state'),
  onWarn: listen('warn'),
  onWantPhoto: (cb) => listen<void>('want-photo')(cb)
}

contextBridge.exposeInMainWorld('focusdude', api)
