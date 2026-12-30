import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import server, { type Env } from '../src/index'
import { CHECKS_PER_INSTALL, CHECKS_PER_NETWORK } from '../src/limits'
import { Spending } from '../src/spending'

const WINDOW = { goals: 'Roman essay', plan: null, vouched: [], app: 'Chrome', title: 'JoJo Siwa - Wikipedia' }

let asked: any[]
let reply: { status?: number; stop?: string; text?: string }
let env: Env
let spending: Spending
const claude = http.createServer((q, r) => {
  let body = ''
  q.on('data', (d) => (body += d)).on('end', () => {
    asked.push({ ...JSON.parse(body), key: q.headers['x-api-key'] ?? q.headers.authorization })
    r.statusCode = reply.status ?? 200
    r.setHeader('content-type', 'application/json')
    const content = [
      { type: 'thinking', thinking: '', signature: 's' },
      { type: 'text', text: reply.text ?? '{"verdict":"off_task","label":"A celebrity"}' }
    ]
    r.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', content, stop_reason: reply.stop ?? 'end_turn', usage: { input_tokens: 1_000_000, output_tokens: 100_000 } }))
  })
})

beforeAll(() => new Promise<void>((done) => void claude.listen(0, done)))
afterAll(() => void claude.close())
beforeEach(() => {
  vi.useRealTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  asked = []
  reply = {}
  const db = new DatabaseSync(':memory:')
  const sql = {
    exec: (query: string, ...values: any[]) => {
      const rows = db.prepare(query).all(...values)
      return { toArray: () => rows }
    }
  }
  spending = new Spending({ storage: { sql } } as never, {} as never)
  env = {
    AI_LIMIT: { limit: async () => ({ success: true }) },
    SPENDING: { idFromName: (n: string) => n, get: () => spending },
    ANTHROPIC_API_KEY: 'secret-key',
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${(claude.address() as AddressInfo).port}`,
    DAILY_BUDGET_USD: '1'
  } as unknown as Env
})

async function ask(kind: string, question: unknown, { install = randomUUID() as string, ip = '1.2.3.4' } = {}) {
  const body = JSON.stringify(question)
  const headers = { 'X-Install': install, 'CF-Connecting-IP': ip, 'Content-Length': String(Buffer.byteLength(body)) }
  const response = await server.fetch!(new Request(`https://dude.test/api/ai/${kind}`, { method: 'POST', headers, body }) as never, env, {} as never)
  return { status: response.status, body: (await response.json()) as any }
}

test('judges a window with Haiku and gives away nothing about the key', async () => {
  const { status, body } = await ask('window', WINDOW)
  expect([status, body]).toEqual([200, { verdict: 'off_task', label: 'A celebrity' }])
  expect(asked[0].model).toBe('claude-haiku-5-5')
  expect(asked[0].key).toContain('secret-key')
  expect(asked[0].messages[0].content).toContain('JoJo Siwa')
})

test('stops for the day when the budget is spent, then starts again', async () => {
  // Each answer costs $0.15 here.
  const statuses = []
  for (let i = 0; i < 9; i++) statuses.push((await ask('window', WINDOW)).status)
  expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 429, 429])
  expect((await ask('window', WINDOW)).body.error).toBe('budget_spent')
  expect(asked).toHaveLength(7)
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 24 * 3_600_000 })
  expect((await ask('window', WINDOW)).status).toBe(200)
})

test('a missing or broken budget allows nothing', async () => {
  for (const budget of ['0', 'lots', undefined]) {
    env.DAILY_BUDGET_USD = budget as string
    expect((await ask('window', WINDOW)).status).toBe(429)
  }
  expect(asked).toEqual([])
})

test('limits each install, and each network whatever install it claims', () => {
  const person = { who: 'me', limit: CHECKS_PER_INSTALL }
  for (let i = 0; i < CHECKS_PER_INSTALL; i++) expect(spending.take(1, [person])).toBe(null)
  expect(spending.take(1, [person])).toBe('person')
  const network = { who: 'campus', limit: CHECKS_PER_NETWORK }
  for (let i = 0; i < CHECKS_PER_NETWORK; i++) spending.take(1, [{ who: `fake ${i}`, limit: CHECKS_PER_INSTALL }, network])
  expect(spending.take(1, [{ who: 'another fake', limit: CHECKS_PER_INSTALL }, network])).toBe('person')
})

test('answers only the questions the app asks', async () => {
  const bad: [string, unknown][] = [
    ['chat', { prompt: 'write my essay' }],
    ['toString', WINDOW],
    ['window', { ...WINDOW, title: 'x'.repeat(301) }],
    ['window', { ...WINDOW, goals: '' }],
    ['window', { ...WINDOW, vouched: Array(21).fill('x') }],
    ['photo', { goals: 'x', plan: null, jpeg: 'not a photo' }],
    ['plan', null]
  ]
  for (const [kind, question] of bad) expect((await ask(kind, question)).status, kind).toBeGreaterThanOrEqual(400)
  expect((await ask('window', WINDOW, { install: 'nope' })).status).toBe(400)
  expect(asked).toEqual([])
})

test('reports trouble without passing on details, and still counts the cost', async () => {
  reply = { stop: 'refusal', text: '' }
  expect(await ask('window', WINDOW)).toEqual({ status: 422, body: { error: 'no_answer' } })
  reply = { text: '{"verdict":"maybe"}' }
  expect((await ask('window', WINDOW)).status).toBe(422)
  const spent = vi.spyOn(spending, 'spend')
  reply = { status: 401 }
  expect(await ask('window', WINDOW)).toEqual({ status: 502, body: { error: 'ai_down' } })
  expect(spent).not.toHaveBeenCalled()
  env.ANTHROPIC_API_KEY = undefined
  expect((await ask('window', WINDOW)).body.error).toBe('ai_off')
})
