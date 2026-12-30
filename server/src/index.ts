import Anthropic from '@anthropic-ai/sdk'
import { ask, isKind, prepare } from './ai'
import {
  CHECKS_PER_INSTALL,
  CHECKS_PER_NETWORK,
  INVITE_DAYS,
  MAX_BATCHES,
  MAX_CLIP_BYTES,
  MAX_PER_LEVEL,
  MAX_QUESTION_BYTES
} from './limits'
import type { Spending } from './spending'

export { Spending } from './spending'

/**
 * Lets a friend record warnings from a link, and asks Claude the app's questions so that the API key stays here.
 *
 * An invite has two secrets. The id is in the link and only allows recording. The key stays in the
 * inviter's app and is needed to download or delete anything.
 */
export interface Env {
  BUCKET: R2Bucket
  ASSETS: Fetcher
  LIMIT: RateLimit
  AI_LIMIT: RateLimit
  SPENDING: DurableObjectNamespace<Spending>
  /** A secret. Without it, the app falls back to matching words. */
  ANTHROPIC_API_KEY?: string
  /** Only set in tests. */
  ANTHROPIC_BASE_URL?: string
  DAILY_BUDGET_USD: string
}

interface Invite {
  from: string
  keyHash: string
  expiresAt: number
}

interface Clip {
  level: 1 | 2 | 3
  mime: string
}

interface Batch {
  id: string
  name: string
  clips: Clip[]
}

const DAY = 24 * 60 * 60 * 1000
const MAX_BODY_BYTES = 9 * MAX_CLIP_BYTES + 64 * 1024
const MAX_NAME = 40
const LOST_ANSWER_USD = 0.003

const PAGE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; media-src blob:; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
  'Cache-Control': 'no-store'
}

const inviteAt = (id: string): string => `invites/${id}.json`
const batchesAt = (id: string): string => `batches/${id}/`
const batchAt = (id: string, batch: string): string => `${batchesAt(id)}${batch}.json`
const clipsAt = (id: string, batch = ''): string => `clips/${id}/${batch && `${batch}/`}`

class Refusal extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code)
  }
}

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })

function secret(bytes: number): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes))
  return btoa(String.fromCharCode(...raw)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const cleanName = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, MAX_NAME) : ''

/** Goes by the file's contents, since the type a browser claims can't be trusted. */
function audioType(bytes: Uint8Array): string | null {
  const text = String.fromCharCode(...bytes.subarray(0, 8))
  if (text.startsWith('\x1a\x45\xdf\xa3')) return 'audio/webm'
  if (text.startsWith('OggS')) return 'audio/ogg'
  if (text.slice(4) === 'ftyp') return 'audio/mp4'
  return null
}

async function limit(request: Request, env: Env): Promise<void> {
  const { success } = await env.LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' })
  if (!success) throw new Refusal(429, 'slow_down')
}

/** One IPv6 connection has countless addresses, so those go by their network. */
function networkOf(request: Request): string {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip
}

async function answer(request: Request, env: Env, kind: string): Promise<Response> {
  if (!isKind(kind)) throw new Refusal(404, 'not_found')
  if (request.method !== 'POST') throw new Refusal(405, 'bad_method')
  const install = request.headers.get('X-Install') ?? ''
  if (!/^[0-9a-f-]{36}$/.test(install)) throw new Refusal(400, 'bad_question')
  if (!(await env.AI_LIMIT.limit({ key: install })).success) throw new Refusal(429, 'slow_down')
  const length = Number(request.headers.get('Content-Length'))
  if (!length) throw new Refusal(411, 'no_length')
  if (length > MAX_QUESTION_BYTES) throw new Refusal(413, 'too_big')
  const question = prepare(kind, await request.json().catch(() => null))
  if (!question) throw new Refusal(400, 'bad_question')
  if (!env.ANTHROPIC_API_KEY) throw new Refusal(503, 'ai_off')

  const spending = env.SPENDING.get(env.SPENDING.idFromName('all'))
  const budget = Number(env.DAILY_BUDGET_USD)
  // A budget that can't be read allows nothing, rather than everything.
  const refused = await spending.take(Number.isFinite(budget) ? budget : 0, [
    { who: await sha256(`install ${install}`), limit: CHECKS_PER_INSTALL },
    { who: await sha256(`network ${networkOf(request)}`), limit: CHECKS_PER_NETWORK }
  ])
  if (refused) throw new Refusal(429, refused === 'budget' ? 'budget_spent' : 'daily_limit')

  const client = new Anthropic({
    apiKey: env.ANTHROPIC_API_KEY,
    baseURL: env.ANTHROPIC_BASE_URL,
    timeout: 15_000,
    maxRetries: 1
  })
  const result = await ask(client, question).catch(async (error: unknown) => {
    // Claude may have charged for an answer that never arrived, so assume the most it could be.
    if (!(error instanceof Anthropic.APIError && error.status)) await spending.spend(LOST_ANSWER_USD)
    // Never log the question: it has someone's window titles in it.
    console.error('Claude request failed:', error instanceof Anthropic.APIError ? (error.status ?? error.name) : 'unknown')
    throw new Refusal(502, 'ai_down')
  })
  await spending.spend(result.cost)
  if (!result.answer) throw new Refusal(422, 'no_answer')
  return json(result.answer)
}

async function readInvite(env: Env, id: string): Promise<Invite> {
  const stored = await env.BUCKET.get(inviteAt(id))
  if (!stored) throw new Refusal(404, 'no_invite')
  return stored.json<Invite>()
}

async function batchKeys(env: Env, id: string): Promise<string[]> {
  return (await env.BUCKET.list({ prefix: batchesAt(id) })).objects.map((o) => o.key)
}

async function openInvite(env: Env, id: string): Promise<Invite> {
  const invite = await readInvite(env, id)
  if (Date.now() > invite.expiresAt) throw new Refusal(410, 'expired')
  return invite
}

async function requireKey(request: Request, env: Env, id: string): Promise<void> {
  const key = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''
  const invite = await readInvite(env, id)
  if ((await sha256(key)) !== invite.keyHash) throw new Refusal(403, 'wrong_key')
}

async function deletePrefix(env: Env, prefix: string): Promise<void> {
  const { objects } = await env.BUCKET.list({ prefix })
  if (objects.length) await env.BUCKET.delete(objects.map((o) => o.key))
}

async function createInvite(request: Request, env: Env): Promise<Response> {
  await limit(request, env)
  const body = await request.json<{ from?: unknown }>().catch(() => null)
  const id = secret(16)
  const key = secret(32)
  const invite: Invite = { from: cleanName(body?.from), keyHash: await sha256(key), expiresAt: Date.now() + INVITE_DAYS * DAY }
  await env.BUCKET.put(inviteAt(id), JSON.stringify(invite))
  return json({ id, key, url: `${new URL(request.url).origin}/r/${id}`, expiresAt: invite.expiresAt }, 201)
}

async function submit(request: Request, env: Env, id: string): Promise<Response> {
  await limit(request, env)
  const length = Number(request.headers.get('Content-Length'))
  if (!length) throw new Refusal(411, 'no_length')
  if (length > MAX_BODY_BYTES) throw new Refusal(413, 'too_big')
  await openInvite(env, id)

  const form = await request.formData().catch(() => {
    throw new Refusal(400, 'bad_form')
  })
  const name = cleanName(form.get('name'))
  // The page picks the batch id, so sending again after a dropped connection doesn't add the lines twice.
  const batchId = String(form.get('batch'))
  if (!name || !/^[0-9a-f-]{36}$/.test(batchId)) throw new Refusal(400, 'bad_form')

  const existing = await batchKeys(env, id)
  if (existing.includes(batchAt(id, batchId))) return json({ ok: true })
  if (existing.length >= MAX_BATCHES) throw new Refusal(409, 'full')

  const clips: Clip[] = []
  const sounds: Uint8Array[] = []
  for (const level of [1, 2, 3] as const) {
    const files = form.getAll(`level${level}`)
    if (files.length > MAX_PER_LEVEL) throw new Refusal(400, 'too_many')
    for (const file of files) {
      if (typeof file === 'string') throw new Refusal(400, 'bad_form')
      if (file.size > MAX_CLIP_BYTES) throw new Refusal(413, 'too_big')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const mime = audioType(bytes)
      if (!mime) throw new Refusal(415, 'not_audio')
      clips.push({ level, mime })
      sounds.push(bytes)
    }
  }
  if (!clips.length) throw new Refusal(400, 'no_clips')

  await Promise.all(sounds.map((bytes, i) => env.BUCKET.put(`${clipsAt(id, batchId)}${i}`, bytes)))
  // Written last, so the app never sees a batch whose sounds are still arriving.
  const batch: Batch = { id: batchId, name, clips }
  await env.BUCKET.put(batchAt(id, batchId), JSON.stringify(batch))
  return json({ ok: true }, 201)
}

async function listBatches(env: Env, id: string): Promise<Response> {
  const stored = await Promise.all((await batchKeys(env, id)).map((key) => env.BUCKET.get(key)))
  return json({ batches: await Promise.all(stored.filter((s) => s !== null).map((s) => s.json<Batch>())) })
}

async function readClip(env: Env, id: string, batch: string, index: string): Promise<Response> {
  const clip = await env.BUCKET.get(`${clipsAt(id, batch)}${index}`)
  if (!clip) throw new Refusal(404, 'no_clip')
  return new Response(await clip.arrayBuffer(), {
    headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  })
}

async function api(request: Request, env: Env, path: string[]): Promise<Response> {
  const [root, id, lines, batch, index, extra] = path
  const { method } = request
  if (root === 'ai' && id !== undefined && lines === undefined) return answer(request, env, id)
  if (root !== 'invites' || extra !== undefined) throw new Refusal(404, 'not_found')
  if (id === undefined) {
    if (method === 'POST') return createInvite(request, env)
    throw new Refusal(405, 'bad_method')
  }
  if (!/^[\w-]{22}$/.test(id)) throw new Refusal(404, 'no_invite')
  if (lines !== undefined && lines !== 'lines') throw new Refusal(404, 'not_found')

  // Open to anyone with the link.
  if (!lines && method === 'GET') {
    const { from, expiresAt } = await openInvite(env, id)
    if ((await batchKeys(env, id)).length >= MAX_BATCHES) throw new Refusal(409, 'full')
    return json({ from, expiresAt })
  }
  if (lines && !batch && method === 'POST') return submit(request, env, id)

  // Only for the app that made the invite.
  await requireKey(request, env, id)
  if (lines && !batch && method === 'GET') return listBatches(env, id)
  if (batch && !/^[0-9a-f-]{36}$/.test(batch)) throw new Refusal(404, 'not_found')
  if (batch && index && method === 'GET') return readClip(env, id, batch, index)
  if (!index && method === 'DELETE') {
    if (batch) {
      await env.BUCKET.delete(batchAt(id, batch))
      await deletePrefix(env, clipsAt(id, batch))
      return json({ ok: true })
    }
    if (!lines) {
      // The invite goes first, so nobody can send lines while the rest is being removed.
      await env.BUCKET.delete(inviteAt(id))
      await deletePrefix(env, batchesAt(id))
      await deletePrefix(env, clipsAt(id))
      return json({ ok: true })
    }
  }
  throw new Refusal(405, 'bad_method')
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)
    // Browsers only allow the microphone on https, apart from localhost during development.
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      url.protocol = 'https:'
      return Response.redirect(url.href, 308)
    }
    const [area, ...rest] = url.pathname.split('/').slice(1)
    if (area === 'r') {
      const page = await env.ASSETS.fetch(new URL('/record', url))
      const headers = new Headers(page.headers)
      for (const [name, value] of Object.entries(PAGE_HEADERS)) headers.set(name, value)
      return new Response(page.body, { status: page.status, headers })
    }
    if (area !== 'api') return env.ASSETS.fetch(request)
    try {
      return await api(request, env, rest)
    } catch (error) {
      if (error instanceof Refusal) return json({ error: error.code }, error.status)
      console.error(error)
      return json({ error: 'server' }, 500)
    }
  }
} satisfies ExportedHandler<Env>
