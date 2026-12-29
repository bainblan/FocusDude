import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { app, safeStorage } from 'electron'
import type { InviteView, Level, Preferences, Settings, SettingsView, Warning } from '../shared/types'

const LEVELS: Level[] = [1, 2, 3]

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
  lastGoals: '',
  myName: ''
}

export interface Invite extends InviteView {
  /** Lets this app, and nobody else, download what friends send. */
  key: string
  /** Batches already saved here. */
  received: string[]
}

type Saved = Settings & { apiKeyEncrypted?: string; invites?: Invite[] }

export class Store {
  private file = path.join(app.getPath('userData'), 'settings.json')
  private clips = path.join(app.getPath('userData'), 'clips')
  private data: Saved

  constructor() {
    mkdirSync(this.clips, { recursive: true })
    let saved: Partial<Saved> | null = null
    try {
      saved = JSON.parse(readFileSync(this.file, 'utf8'))
    } catch {
      // First run, or an unreadable file: start from defaults.
    }
    this.data = { ...DEFAULTS, ...saved }
    // An unreadable settings file must not cost anyone their recordings.
    if (saved) this.removeUnusedClips()
  }

  get settings(): Settings {
    return this.data
  }

  view(): SettingsView {
    const { apiKeyEncrypted, invites = [], ...settings } = this.data
    return {
      ...settings,
      hasApiKey: Boolean(apiKeyEncrypted),
      invites: invites.map(({ id, url, expiresAt }) => ({ id, url, expiresAt }))
    }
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

  save(patch: Partial<Preferences>): void {
    for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (key !== 'warnings' && patch[key] !== undefined) Object.assign(this.data, { [key]: patch[key] })
    }
    this.write()
  }

  addSpeech(level: Level, text: string): void {
    this.addWarnings([[level, say(randomUUID(), text)]])
  }

  async addClip(level: Level, name: string, mime: string, bytes: Uint8Array): Promise<void> {
    this.addWarnings([[level, { id: randomUUID(), kind: 'clip', name, mime, file: await this.writeClip(bytes) }]])
  }

  async addFriendLines(
    inviteId: string,
    batchId: string,
    from: string,
    clips: { level: Level; mime: string; bytes: Uint8Array }[]
  ): Promise<void> {
    const added = await Promise.all(
      clips.map(async ({ level, mime, bytes }): Promise<[Level, Warning]> => [
        level,
        { id: randomUUID(), kind: 'clip', name: `Line from ${from}`, mime, file: await this.writeClip(bytes), from, unheard: true }
      ])
    )
    // Cancelled while the lines were downloading. The files are cleared on the next launch.
    const invite = this.invites.find((i) => i.id === inviteId)
    if (!invite) return
    // Saved together with the lines, so a batch can't be added twice.
    invite.received.push(batchId)
    this.addWarnings(added)
  }

  async removeWarning(id: string): Promise<void> {
    const gone = this.allWarnings().find((w) => w.id === id)
    this.mapWarnings((list) => list.filter((w) => w.id !== id))
    if (gone?.kind === 'clip') await unlink(path.join(this.clips, path.basename(gone.file))).catch(() => {})
  }

  markHeard(id: string): void {
    this.mapWarnings((list) => list.map((w) => (w.id === id && w.kind === 'clip' ? { ...w, unheard: undefined } : w)))
  }

  get invites(): Invite[] {
    return (this.data.invites ??= [])
  }

  addInvite(invite: Invite): void {
    this.invites.push(invite)
    this.write()
  }

  removeInvite(id: string): void {
    this.data.invites = this.invites.filter((i) => i.id !== id)
    this.write()
  }

  readClip(file: string): Promise<Uint8Array> {
    return readFile(path.join(this.clips, path.basename(file)))
  }

  private allWarnings(): Warning[] {
    return LEVELS.flatMap((l) => this.data.warnings[l])
  }

  private mapWarnings(change: (list: Warning[], level: Level) => Warning[]): void {
    const { warnings } = this.data
    this.data.warnings = { 1: change(warnings[1], 1), 2: change(warnings[2], 2), 3: change(warnings[3], 3) }
    this.write()
  }

  private addWarnings(added: [Level, Warning][]): void {
    this.mapWarnings((list, level) => [...list, ...added.filter(([l]) => l === level).map(([, w]) => w)])
  }

  private async writeClip(bytes: Uint8Array): Promise<string> {
    const file = randomUUID()
    await writeFile(path.join(this.clips, file), bytes)
    return file
  }

  /** Only safe at launch, before anything can be partway through being added. */
  private removeUnusedClips(): void {
    const used = new Set(this.allWarnings().flatMap((w) => (w.kind === 'clip' ? [w.file] : [])))
    for (const file of readdirSync(this.clips)) {
      if (!used.has(file)) rmSync(path.join(this.clips, file), { force: true })
    }
  }

  private write(): void {
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2))
    renameSync(`${this.file}.tmp`, this.file)
  }
}
