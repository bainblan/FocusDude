import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Friends } from './friends'
import type { Invite, Store } from './store'

const ID = 'a'.repeat(22)
const BATCH = '11111111-2222-3333-4444-555555555555'
const HOUR = 3_600_000

let invites: Invite[]
let added: { from: string; levels: number[] }[]
let batches: unknown[]
let calls: string[]
let answer: (call: string) => number | undefined
let friends: Friends

beforeEach(() => {
  invites = [{ id: ID, key: 'k', url: `https://old.test/r/${ID}`, expiresAt: Date.now() + HOUR, received: [] }]
  added = []
  calls = []
  batches = [{ id: BATCH, name: 'Sam', clips: [{ level: 1, mime: 'audio/webm' }, { level: 3, mime: 'audio/mp4' }] }]
  answer = () => undefined
  const store = {
    get invites() {
      return invites
    },
    addInvite: (i: Invite) => invites.push(i),
    removeInvite: (id: string) => (invites = invites.filter((i) => i.id !== id)),
    addFriendLines: async (id: string, batch: string, from: string, clips: { level: number }[]) => {
      invites.find((i) => i.id === id)?.received.push(batch)
      added.push({ from, levels: clips.map((c) => c.level) })
    }
  }
  friends = new Friends(store as unknown as Store, () => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', async (url: string, { method }: RequestInit) => {
    const call = `${method} ${url.replace(`https://old.test/api/invites/${ID}`, '')}`
    calls.push(call)
    const status = answer(call) ?? 200
    if (status === 0) throw new TypeError('fetch failed')
    if (status !== 200) return new Response('{}', { status })
    if (call === 'GET /lines') return Response.json({ batches })
    if (call === `DELETE /lines/${BATCH}`) batches = []
    return new Response(new Uint8Array([1, 2, 3]))
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('collects lines, then clears them from the server the invite was made on', async () => {
  await friends.collect()
  expect(added).toEqual([{ from: 'Sam', levels: [1, 3] }])
  expect(calls.at(-1)).toBe(`DELETE /lines/${BATCH}`)
  expect(invites).toHaveLength(1)
})

test('a failed clear-up does not add the lines again', async () => {
  answer = (call) => (call.startsWith('DELETE') ? 500 : undefined)
  await friends.collect()
  answer = () => undefined
  await friends.collect()
  expect(added).toHaveLength(1)
  expect(batches).toEqual([])
})

test('a download that breaks partway adds nothing and is tried again', async () => {
  answer = (call) => (call.endsWith('/1') ? 0 : undefined)
  await friends.collect()
  expect(added).toEqual([])
  expect(calls.some((c) => c.startsWith('DELETE'))).toBe(false)
  answer = () => undefined
  await friends.collect()
  expect(added).toHaveLength(1)
})

test('two checks at once collect once', async () => {
  await Promise.all([friends.collect(), friends.collect()])
  expect(added).toHaveLength(1)
})

test('an expired invite is collected one last time, then removed', async () => {
  invites[0].expiresAt = Date.now() - 2 * HOUR
  await friends.collect()
  expect(added).toHaveLength(1)
  expect(calls.at(-1)).toBe('DELETE ')
  expect(invites).toEqual([])
})

test('being offline keeps the invite, and one the server has forgotten is dropped', async () => {
  answer = () => 0
  await friends.collect()
  expect(invites).toHaveLength(1)
  await expect(friends.cancel(ID)).rejects.toThrow()
  expect(invites).toHaveLength(1)
  answer = () => 404
  await friends.collect()
  expect(invites).toEqual([])
})

test('a malformed reply is ignored', async () => {
  batches = [{ id: '../../x', name: 'Sam', clips: [{ level: 9, mime: 'text/html' }] }]
  await friends.collect()
  expect(added).toEqual([])
})
