import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import type { Bounds } from '../shared/windows'

export interface WindowInfo {
  id: number
  title: string
  bounds: Bounds
  owner: { name: string; processId: number; path: string }
}

export interface Windows {
  /** The one being used. */
  active?: WindowInfo
  /** Everything on screen, front to back. */
  open: WindowInfo[]
}

const run = promisify(execFile)

/** See mac/windows.swift. */
async function readOnMac(): Promise<Windows> {
  const helper = app.isPackaged ? path.join(process.resourcesPath, 'windows') : path.join(app.getAppPath(), 'build/mac/windows')
  // Killed if it gets stuck, so stuck copies can't pile up.
  const { stdout } = await run(helper, { timeout: 5_000, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 })
  return JSON.parse(stdout)
}

async function readElsewhere(): Promise<Windows> {
  const { activeWindow, openWindows } = await import('get-windows')
  const [active, open] = await Promise.all([activeWindow().catch(() => undefined), openWindows().catch(() => [])])
  return { active, open }
}

let failure = ''

/** Finds nothing if the windows can't be read. */
export async function readWindows(): Promise<Windows> {
  try {
    const windows = await (process.platform === 'darwin' ? readOnMac() : readElsewhere())
    failure = ''
    return windows
  } catch (error) {
    // Asked every second, so only say so once.
    const message = error instanceof Error ? error.message : String(error)
    if (message !== failure) console.error("Can't read the open windows:", message)
    failure = message
    return { open: [] }
  }
}
