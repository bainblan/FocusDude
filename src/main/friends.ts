import { z } from 'zod'
import type { Invite, Store } from './store'

const SERVER = process.env['FOCUSDUDE_SERVER'] ?? 'https://focusdude.ssrl-dashboard.workers.dev'
const MAX_CLIP_BYTES = 1024 * 1024
const HOUR = 60 * 60 * 1000

const Created = z.object({ id: z.string().regex(/^[\w-]{22}$/), key: z.string().min(1), expiresAt: z.number() })
const Batches = z.object({
  batches: z.array(
    z.object({
      id: z.string().regex(/^[0-9a-f-]{36}$/),
      name: z.string().min(1).max(40),
      clips: z
        .array(z.object({ level: z.literal([1, 2, 3]), mime: z.enum(['audio/webm', 'audio/ogg', 'audio/mp4']) }))
        .min(1)
        .max(9)
    })
  )
})

class ServerError extends Error {
  constructor(readonly status: number) {
    super(`The FocusDude server answered ${status}`)
  }
}

/** Invites friends to record warnings, and collects what they send. */
export class Friends {
  private collecting: Promise<void> | null = null

  constructor(private store: Store, private onChange: () => void) {}

  async invite(from: string): Promise<void> {
    const response = await this.request('POST', `${SERVER}/api/invites`, undefined, JSON.stringify({ from }))
    const { id, key, expiresAt } = Created.parse(await response.json())
    this.store.addInvite({ id, key, expiresAt, url: `${SERVER}/r/${id}`, received: [] })
  }

  /** Also deletes any lines still waiting on the server. */
  async cancel(id: string): Promise<void> {
    const invite = this.store.invites.find((i) => i.id === id)
    if (!invite) return
    await this.remove(invite)
  }

  /** Safe to call at any time. Failures wait for the next call, since being offline is normal. */
  collect(): Promise<void> {
    this.collecting ??= this.collectAll().finally(() => (this.collecting = null))
    return this.collecting
  }

  private async collectAll(): Promise<void> {
    for (const invite of [...this.store.invites]) {
      try {
        await this.collectFrom(invite)
      } catch (error) {
        console.warn('Could not collect lines from friends:', error instanceof Error ? error.message : error)
      }
    }
  }

  private async collectFrom(invite: Invite): Promise<void> {
    // Checked before listing, so nothing sent in the last moments is thrown away.
    const expired = Date.now() > invite.expiresAt + HOUR
    const lines = `${api(invite)}/lines`
    let listed: Response
    try {
      listed = await this.request('GET', lines, invite.key)
    } catch (error) {
      if (!(error instanceof ServerError && error.status === 404)) throw error
      this.store.removeInvite(invite.id)
      this.onChange()
      return
    }
    for (const batch of Batches.parse(await listed.json()).batches) {
      // Already received means only the delete failed last time.
      if (!invite.received.includes(batch.id)) {
        const clips = await Promise.all(
          batch.clips.map(async ({ level, mime }, i) => {
            const bytes = new Uint8Array(await (await this.request('GET', `${lines}/${batch.id}/${i}`, invite.key)).arrayBuffer())
            if (bytes.byteLength > MAX_CLIP_BYTES) throw new Error('A line from a friend was too big')
            return { level, mime, bytes }
          })
        )
        await this.store.addFriendLines(invite.id, batch.id, batch.name, clips)
        this.onChange()
      }
      await this.request('DELETE', `${lines}/${batch.id}`, invite.key)
    }
    if (expired) await this.remove(invite)
  }

  private async remove(invite: Invite): Promise<void> {
    try {
      await this.request('DELETE', api(invite), invite.key)
    } catch (error) {
      if (!(error instanceof ServerError && error.status === 404)) throw error
    }
    this.store.removeInvite(invite.id)
    this.onChange()
  }

  private async request(method: string, url: string, key?: string, body?: string): Promise<Response> {
    const response = await fetch(url, {
      method,
      body,
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(20_000)
    })
    if (!response.ok) throw new ServerError(response.status)
    return response
  }
}

/** Uses the address the invite was made with, so old links survive a move to a new one. */
const api = (invite: Invite): string => `${new URL(invite.url).origin}/api/invites/${invite.id}`
