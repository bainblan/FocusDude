import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { app, safeStorage } from 'electron'
import type { Level, Settings, SettingsView, Warning } from '../shared/types'

const say = (id: string, text: string): Warning => ({ id, kind: 'speech', text })

const DEFAULTS: Settings = {
  warnings: {
    1: [say('d1', 'Hey. Eyes on the prize, buddy.'), say('d2', 'Psst. That is not what you said you would be doing.')],
    2: [say('d3', 'I am not mad. I am just disappointed. Actually, I am a little mad.'), say('d4', 'Your deadline called. It is laughing at you.')],
    3: [say('d5', 'Put it down! Put it down right now! Get back to work!'), say('d6', 'This is how empires fall! Focus!')]
  },
  strictness: 'normal',
  photoCheck: false,
  paperNotes: false,
  volume: 0.8,
  lastGoals: ''
}

type Saved = Settings & { apiKeyEncrypted?: string }

export class Store {
  private file = path.join(app.getPath('userData'), 'settings.json')
  private clips = path.join(app.getPath('userData'), 'clips')
  private data: Saved

  constructor() {
    mkdirSync(this.clips, { recursive: true })
    let saved: Partial<Saved> = {}
    try {
      saved = JSON.parse(readFileSync(this.file, 'utf8'))
    } catch {
      // First run, or an unreadable file: start from defaults.
    }
    this.data = { ...DEFAULTS, ...saved }
  }

  get settings(): Settings {
    return this.data
  }

  view(): SettingsView {
    const { apiKeyEncrypted, ...settings } = this.data
    return { ...settings, hasApiKey: Boolean(apiKeyEncrypted) }
  }

  apiKey(): string | null {
    if (!this.data.apiKeyEncrypted) return null
    try {
      return safeStorage.decryptString(Buffer.from(this.data.apiKeyEncrypted, 'base64'))
    } catch {
      return null
    }
  }

  setApiKey(key: string): void {
    const trimmed = key.trim()
    if (trimmed && !safeStorage.isEncryptionAvailable()) {
      throw new Error('This computer has no secure storage for the key. Set ANTHROPIC_API_KEY instead.')
    }
    this.data.apiKeyEncrypted = trimmed ? safeStorage.encryptString(trimmed).toString('base64') : undefined
    this.write()
  }

  async save(patch: Partial<Settings>): Promise<void> {
    for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (patch[key] !== undefined) Object.assign(this.data, { [key]: patch[key] })
    }
    this.write()
    if (patch.warnings) await this.removeUnusedClips()
  }

  async saveClip(name: string, mime: string, bytes: Uint8Array): Promise<Warning> {
    const id = randomUUID()
    await writeFile(path.join(this.clips, id), bytes)
    return { id, kind: 'clip', name, file: id, mime }
  }

  readClip(file: string): Promise<Uint8Array> {
    return readFile(path.join(this.clips, path.basename(file)))
  }

  private async removeUnusedClips(): Promise<void> {
    const used = new Set(
      ([1, 2, 3] as Level[]).flatMap((l) => this.data.warnings[l]).flatMap((w) => (w.kind === 'clip' ? [w.file] : []))
    )
    for (const file of await readdir(this.clips)) {
      if (!used.has(file)) await unlink(path.join(this.clips, file)).catch(() => {})
    }
  }

  private write(): void {
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2))
    renameSync(`${this.file}.tmp`, this.file)
  }
}
