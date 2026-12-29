import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { getPlatformProxy, type PlatformProxy } from 'wrangler'
import server, { type Env } from '../src/index'
import { INVITE_DAYS, MAX_BATCHES, MAX_CLIP_BYTES } from '../src/limits'

const WEBM = [0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]
const MP4 = [0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70]

let platform: PlatformProxy<Env & Record<string, unknown>>
let env: Env
let allowed = true

beforeAll(async () => {
  platform = await getPlatformProxy({ persist: false })
  env = {
    BUCKET: platform.env.BUCKET,
    ASSETS: { fetch: async () => new Response('page') } as unknown as Fetcher,
    LIMIT: { limit: async () => ({ success: allowed }) }
  }
}, 30_000)
afterAll(() => platform?.dispose())
beforeEach(() => {
  allowed = true
  vi.useRealTimers()
})

async function call(method: string, path: string, options: { key?: string; body?: BodyInit; length?: number } = {}) {
  const headers = new Headers()
  if (options.key) headers.set('Authorization', `Bearer ${options.key}`)
  let request = new Request(`https://dude.test${path}`, { method, headers, body: options.body })
  if (options.body) {
    // Browsers send this themselves. Node leaves it out until the request goes over the network.
    const bytes = await request.arrayBuffer()
    const sent = new Headers(request.headers)
    sent.set('Content-Length', String(options.length ?? bytes.byteLength))
    request = new Request(request.url, { method, headers: sent, body: bytes })
  }
  return server.fetch!(request as never, env, {} as never)
}

async function invite(from = 'Baines') {
  const response = await call('POST', '/api/invites', { body: JSON.stringify({ from }) })
  expect(response.status).toBe(201)
  return (await response.json()) as { id: string; key: string; url: string; expiresAt: number }
}

function lines(levels: Record<number, number[][]> = { 1: [WEBM] }, name = 'Sam', batch: string = randomUUID()) {
  const form = new FormData()
  form.set('name', name)
  form.set('batch', batch)
  for (const [level, clips] of Object.entries(levels)) {
    for (const clip of clips) form.append(`level${level}`, new Blob([new Uint8Array(clip)]), 'line')
  }
  return form
}

const send = (id: string, body: FormData) => call('POST', `/api/invites/${id}/lines`, { body })
const list = async (id: string, key: string) =>
  ((await (await call('GET', `/api/invites/${id}/lines`, { key })).json()) as { batches: any[] }).batches

test('a friend sends lines and the app collects them', async () => {
  const { id, key, url } = await invite()
  expect(url).toBe(`https://dude.test/r/${id}`)
  expect(await (await call('GET', `/api/invites/${id}`)).json()).toMatchObject({ from: 'Baines' })

  expect((await send(id, lines({ 1: [WEBM], 3: [MP4] }))).status).toBe(201)
  const [batch] = await list(id, key)
  expect(batch).toMatchObject({ name: 'Sam', clips: [{ level: 1, mime: 'audio/webm' }, { level: 3, mime: 'audio/mp4' }] })

  const clip = await call('GET', `/api/invites/${id}/lines/${batch.id}/1`, { key })
  expect([...new Uint8Array(await clip.arrayBuffer())]).toEqual(MP4)

  expect((await call('DELETE', `/api/invites/${id}/lines/${batch.id}`, { key })).status).toBe(200)
  expect(await list(id, key)).toEqual([])
  expect((await env.BUCKET.list({ prefix: `clips/${id}/` })).objects).toEqual([])
})

test('the link alone cannot read or delete anything', async () => {
  const { id } = await invite()
  const other = await invite()
  const batch = randomUUID()
  await send(id, lines(undefined, 'Sam', batch))
  for (const key of [undefined, 'wrong', id, other.key]) {
    expect((await call('GET', `/api/invites/${id}/lines`, { key })).status).toBe(403)
    expect((await call('GET', `/api/invites/${id}/lines/${batch}/0`, { key })).status).toBe(403)
    expect((await call('DELETE', `/api/invites/${id}/lines/${batch}`, { key })).status).toBe(403)
    expect((await call('DELETE', `/api/invites/${id}`, { key })).status).toBe(403)
  }
  const shown = await (await call('GET', `/api/invites/${id}`)).json()
  expect(Object.keys(shown as object).sort()).toEqual(['expiresAt', 'from'])
})

test('sending the same batch twice adds it once', async () => {
  const { id, key } = await invite()
  const batch = randomUUID()
  expect((await send(id, lines(undefined, 'Sam', batch))).status).toBe(201)
  expect((await send(id, lines({ 2: [MP4] }, 'Sam', batch))).status).toBe(200)
  const batches = await list(id, key)
  expect(batches).toHaveLength(1)
  expect(batches[0].clips).toEqual([{ level: 1, mime: 'audio/webm' }])
})

test('an expired invite takes no more lines but can still be collected', async () => {
  const { id, key } = await invite()
  await send(id, lines())
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + (INVITE_DAYS * 24 + 1) * 3_600_000 })
  expect((await call('GET', `/api/invites/${id}`)).status).toBe(410)
  expect((await send(id, lines())).status).toBe(410)
  expect(await list(id, key)).toHaveLength(1)
})

test('cancelling an invite removes everything', async () => {
  const { id, key } = await invite()
  await send(id, lines())
  expect((await call('DELETE', `/api/invites/${id}`, { key })).status).toBe(200)
  expect((await send(id, lines())).status).toBe(404)
  for (const prefix of [`invites/${id}`, `batches/${id}`, `clips/${id}`]) {
    expect((await env.BUCKET.list({ prefix })).objects).toEqual([])
  }
})

test('bad submissions are refused and nothing is stored', async () => {
  const { id, key } = await invite()
  const statuses = async (...forms: FormData[]) => Promise.all(forms.map(async (f) => (await send(id, f)).status))
  expect(
    await statuses(
      lines({}),
      lines(undefined, '   '),
      lines(undefined, 'Sam', '../../invites/x'),
      lines({ 1: [WEBM, WEBM, WEBM, WEBM] }),
      lines({ 1: [[...Buffer.from('<script>alert(1)</script>')]] })
    )
  ).toEqual([400, 400, 400, 400, 415])
  const huge = lines({})
  huge.append('level1', new Blob([new Uint8Array(WEBM), new Uint8Array(MAX_CLIP_BYTES)]), 'line')
  expect((await send(id, huge)).status).toBe(413)
  expect((await call('POST', `/api/invites/${id}/lines`, { body: 'x', length: 99_000_000 })).status).toBe(413)
  expect((await call('POST', `/api/invites/${id}/lines`, { body: 'not a form' })).status).toBe(400)
  expect(await list(id, key)).toEqual([])
})

test('an invite fills up', async () => {
  const { id } = await invite()
  for (let i = 0; i < MAX_BATCHES; i++) expect((await send(id, lines())).status).toBe(201)
  expect((await send(id, lines())).status).toBe(409)
  expect((await call('GET', `/api/invites/${id}`)).status).toBe(409)
})

test('names are tidied, and requests are rate limited', async () => {
  const { id } = await invite(`  Ba\u0000ines\n\u202e${'x'.repeat(80)}`)
  const { from } = (await (await call('GET', `/api/invites/${id}`)).json()) as { from: string }
  expect(from).toMatch(/^Ba ines x+$/)
  expect(from).toHaveLength(40)
  allowed = false
  expect((await call('POST', '/api/invites')).status).toBe(429)
  expect((await send(id, lines())).status).toBe(429)
})

test('unknown addresses are refused', async () => {
  const { id, key } = await invite()
  expect((await call('GET', '/api/nope')).status).toBe(404)
  expect((await call('GET', '/api/invites')).status).toBe(405)
  expect((await call('GET', '/api/invites/short')).status).toBe(404)
  expect((await call('GET', `/api/invites/${'a'.repeat(22)}`)).status).toBe(404)
  expect((await call('DELETE', `/api/invites/${id}/lines`, { key })).status).toBe(405)
})

test('plain http is sent to https', async () => {
  const response = await server.fetch!(new Request('http://dude.test/r/abc') as never, env, {} as never)
  expect(response.status).toBe(308)
  expect(response.headers.get('Location')).toBe('https://dude.test/r/abc')
})
