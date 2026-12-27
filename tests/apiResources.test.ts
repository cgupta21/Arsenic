import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { sealData } from 'iron-session'
// @ts-expect-error Plain JavaScript server modules
import { withGuestQuota } from '../server/guestQuota.js'
// @ts-expect-error Plain JavaScript server modules
import app, { cache, cacheKey, cachedDashboard, inflight, summaryCache, setSummaryCache, resolveSessionSecret } from '../server/index.js'
// @ts-expect-error Plain JavaScript server modules
import { ExpiringCache, integerSetting } from '../server/resources.js'
// @ts-expect-error Plain JavaScript server modules
import { requestJson } from '../server/upstream.js'
// @ts-expect-error Plain JavaScript server modules
import metadata from '../api/meta/[username].js'

vi.hoisted(() => {
  vi.stubEnv('GITHUB_TOKEN', '')
  vi.stubEnv('CLIENT_ORIGIN', 'http://localhost:5173')
  vi.stubEnv('SUMMARY_LIMIT_PER_10_MIN', '60')
  vi.stubEnv('SUMMARY_DAILY_CAP', '1')
  vi.stubEnv('GITHUB_FETCH_TIMEOUT_MS', '240')
  vi.stubEnv('TRUST_PROXY', '1')
})

const server = createServer(app)
const local = globalThis.fetch
let base: string
let ip = 1
let day = 0
const consume = '/api/search/consume'
const dashboard = '/api/dashboard/'
const summary = '/api/summary/'
const compare = '/api/compare/'

beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
})
afterAll(() => {
  server.close()
  vi.unstubAllEnvs()
})
beforeEach(() => {
  cache.clear()
  summaryCache.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 0, 2 * ++day, 23, 59, 59)))
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => fixture(String(input)))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  expect(inflight.size).toBe(0)
})

function fixture(url: string) {
  const name = url.split('/users/')[1]?.split(/[/?]/)[0]
  if (!name) throw new Error('Unexpected fixture URL')
  if (name === 'missing') return new Response('private-upstream-marker', { status: 404 })
  return Response.json(url.includes('/repos') || url.includes('/events') ? [] : { login: name })
}

async function call(path: string, cookie = '', body?: string, method = path.startsWith(summary) || path === consume ? 'POST' : 'GET', extra = {}) {
  const response = await local(base + path, {
    method, body, signal: AbortSignal.timeout(5000),
    headers: { origin: 'http://localhost:5173', cookie, 'x-forwarded-for': '192.0.2.' + ip, 'content-type': 'application/json', ...extra }
  })
  const text = await response.text()
  expect(text).not.toContain('private-upstream-marker')
  return {
    status: response.status, headers: response.headers, data: text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text,
    cookie: response.headers.get('set-cookie')?.split(';')[0] || ''
  }
}

async function remaining(cookie: string, username = 'cgupta21') {
  return (await call(consume, cookie, JSON.stringify({ username }))).data.remaining
}

describe('ARS-AUD-012, 013 and 014 – guest admission and accounting', () => {
  it('charges a summary once, honors reuse and excludes only the showcase', async () => {
    const first = await call(summary + 'Alice')
    expect(first.status).toBe(200)
    expect(await remaining(first.cookie)).toBe(2)
    expect((await call(summary + '@alice', first.cookie)).data.cached).toBe(true)
    const pair = await call(compare + 'ALICE/bob', first.cookie)
    expect(await remaining(pair.cookie)).toBe(1)
    const last = await call(dashboard + 'carol', pair.cookie)
    expect(await remaining(last.cookie)).toBe(0)
    setSummaryCache(cacheKey('fourth', 'estimated'), 'cached')
    setSummaryCache(cacheKey('cgupta21', 'estimated'), 'showcase')
    const calls = vi.mocked(fetch).mock.calls.length
    for (const path of [summary + 'fourth', summary + 'fifth', dashboard + 'fifth', compare + 'alice/fifth']) {
      const result = await call(path, last.cookie)
      expect(result.status).toBe(401)
      expect(result.data.loginRequired).toBe(true)
      expect(result.cookie).toBe('')
    }
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls)
    expect((await call(summary + 'cGupta21', last.cookie)).status).toBe(200)
    expect((await call(summary + 'alice', last.cookie)).status).toBe(200)
  })

  it('accounts for cached summaries, generic credits and duplicate comparison names', async () => {
    const generic = await call(consume, '', '{}')
    setSummaryCache(cacheKey('alice', 'estimated'), 'cached')
    const hit = await call(summary + 'alice', generic.cookie)
    expect(hit.data.cached).toBe(true)
    expect(await remaining(hit.cookie)).toBe(1)
    const pair = await call(compare + 'BOB/bob', hit.cookie)
    expect(pair.status).toBe(200)
    expect(await remaining(pair.cookie)).toBe(0)
    expect((await call(consume, pair.cookie)).status).toBe(401)
  })

  it('serializes updates from the same cookie and recovers from stale responses', async () => {
    const first = await call(dashboard + 'alice')
    const both = await Promise.all([call(compare + 'alice/bob', first.cookie), call(dashboard + 'carol', first.cookie)])
    expect(both.map(result => result.status)).toEqual([200, 200])
    for (const cookie of [first.cookie, ...both.map(result => result.cookie)]) {
      expect(await remaining(cookie)).toBe(0)
      expect((await call(summary + 'extra', cookie)).status).toBe(401)
      expect((await call(compare + 'bob/carol', cookie)).status).toBe(200)
    }
  })

  it('admits only one new profile at the final slot and recovers after failed work', async () => {
    const first = await call(compare + 'alice/bob')
    const failed = await call(compare + 'alice/missing', first.cookie)
    expect(failed.status).toBe(404)
    expect(failed.cookie).toBe('')
    const both = await Promise.all([call(dashboard + 'carol', first.cookie), call(summary + 'dave', first.cookie)])
    expect(both.map(result => result.status).sort()).toEqual([200, 401])
  })

  it('deduplicates concurrent identical searches and leaves cookieless clients independent', async () => {
    const first = await call(consume)
    const both = await Promise.all([call(dashboard + 'alice', first.cookie), call(dashboard + 'ALICE', first.cookie)])
    expect(both.every(result => result.status === 200)).toBe(true)
    expect(await remaining(first.cookie)).toBe(1)
    expect(vi.mocked(fetch).mock.calls).toHaveLength(3)
    expect(await remaining('')).toBe(3)
  })

  it('cancels a queued guest without allowing a later writer to pass the active one', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const request = (workSignal: AbortSignal) => ({
      workSignal, session: { guestId: 'shared-guest', save: vi.fn() }
    })
    const active = withGuestQuota(request(new AbortController().signal), ['alice'], () => gate)
    const cancelled = new AbortController()
    const waiting = withGuestQuota(request(cancelled.signal), ['bob'], vi.fn())
    cancelled.abort()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
    const load = vi.fn()
    const third = withGuestQuota(request(new AbortController().signal), ['carol'], load)
    await Promise.resolve()
    expect(load).not.toHaveBeenCalled()
    release()
    await Promise.all([active, third])
    expect(load).toHaveBeenCalledWith(1)
  })

  it('preserves the authenticated exemption for summaries', async () => {
    const seal = await sealData({ googleUser: { id: 'fixture', login: 'example' }, guestSearches: 3 }, { password: resolveSessionSecret(process.env) })
    const result = await call(summary + 'alice', 'session=' + seal)
    expect(result.status).toBe(200)
    expect(result.cookie).toBe('')
  })

  it.each([false, true, null, 0, ['alice'], {}, '', '@@alice', 'a'.repeat(40)])('rejects invalid names including %j', async username => {
    const result = await call(consume, '', JSON.stringify({ username }))
    expect(result.status).toBe(400)
    expect(result.cookie).toBe('')
  })

  it('rejects HEAD and unsupported methods without initiating work', async () => {
    for (const [path, method] of [[dashboard + 'alice', 'HEAD'], [compare + 'a/b', 'HEAD'], [summary + 'a', 'GET'], [consume, 'GET']]) {
      const result = await call(path, '', undefined, method)
      expect(result.status).toBe(405)
      expect(result.cookie).toBe('')
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('ARS-AUD-016 – daily generation reservations', () => {
  it('reserves the last slot before awaiting, serves hits and resets at UTC midnight', async () => {
    const results = await Promise.all([call(summary + 'alice'), call(summary + 'bob')])
    expect(results.map(result => result.status).sort()).toEqual([200, 429])
    const name = results[0].status === 200 ? 'alice' : 'bob'
    expect((await call(summary + name)).data.cached).toBe(true)
    vi.setSystemTime(Date.now() + 2000)
    expect((await call(summary + 'new')).status).toBe(200)
  })

  it('releases failed reservations and coalesces identical misses', async () => {
    expect((await call(summary + 'missing')).status).toBe(404)
    const results = await Promise.all([call(summary + 'alice'), call(summary + 'alice')])
    expect(results.map(result => result.status)).toEqual([200, 200])
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/users/alice'))).toHaveLength(3)
    expect((await call(summary + 'bob')).status).toBe(429)
  })
})

describe('ARS-AUD-015 – bounded public retention', () => {
  it('bounds 530 representative calendars, evicts least recently used and never stores private data', async () => {
    const value = { intelligence: {}, contributions: { days: Array.from({ length: 365 }, (_, day) => ({ day, count: 1 })) } }
    for (let i = 0; i < 530; i++) {
      await cachedDashboard('user' + i, async () => value)
      expect(cache.size).toBeLessThanOrEqual(256)
      expect(cache.bytes).toBeLessThanOrEqual(16 * 1024 * 1024)
    }
    expect(cache.size).toBe(256)
    expect(cache.has('user0')).toBe(false)
    expect(cache.has('user274')).toBe(true)
    await cachedDashboard('new', async () => value)
    expect(cache.has('user274')).toBe(true)
    expect(cache.has('user275')).toBe(false)
    await cachedDashboard('private', async () => ({ ...value, privateContributions: true }))
    expect(cache.has('private')).toBe(false)
  })

  it('keeps the count and byte ceilings when distinct jobs finish together', async () => {
    const value = { intelligence: {}, data: 'x'.repeat(128 * 1024) }
    for (let i = 0; i < 120; i++) await cachedDashboard('seed' + i, async () => value)
    await Promise.all(Array.from({ length: 24 }, (_, i) => cachedDashboard('concurrent' + i, async () => value)))
    expect(cache.size).toBe(127)
    expect(cache.bytes).toBeLessThanOrEqual(16 * 1024 * 1024)
    expect(cache.has('seed0')).toBe(false)
    expect(cache.has('concurrent23')).toBe(true)
  })

  it('enforces byte limits independently of entry count, including multibyte payloads', () => {
    const expires = Date.now() + 60000
    const entry = { expires, value: 'é'.repeat(1024 * 1024) }
    for (let i = 0; i < 9; i++) cache.set('large' + i, entry)
    expect(cache.size).toBe(7)
    expect(cache.bytes).toBeLessThanOrEqual(16 * 1024 * 1024)
    expect(cache.has('large0')).toBe(false)
    setSummaryCache('oversize', 'a'.repeat(1024 * 1024))
    expect(summaryCache.size).toBe(0)
    for (let i = 0; i < 210; i++) setSummaryCache('summary' + i, 'ok')
    expect(summaryCache.size).toBe(200)
    expect(summaryCache.has('summary0')).toBe(false)
  })

  it('expires at the deadline on read and sweeps idle entries without a new request', () => {
    vi.useRealTimers()
    vi.useFakeTimers()
    const store = new ExpiringCache(5, 1024)
    store.set('one', { expires: Date.now() + 1000 })
    store.set('two', { expires: Date.now() + 1000 })
    vi.advanceTimersByTime(1000)
    expect(store.get('one')).toBeUndefined()
    vi.advanceTimersByTime(29000)
    expect(store.size).toBe(0)
    expect(store.bytes).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['NaN', 'Infinity', '-1', '1.5', '9999999999'])('rejects invalid cache TTL %s', raw => {
    vi.stubEnv('CACHE_TTL_SECONDS', raw)
    expect(() => integerSetting('CACHE_TTL_SECONDS', 600, 1, 86400)).toThrow()
    vi.stubEnv('CACHE_TTL_SECONDS', '600')
  })
})

describe('ARS-AUD-017 and 039 – upstream work and cancellation', () => {
  it.each(['headers', 'body'])('times out stalled %s, aborts the fetch and clears the registry', async stage => {
    let signal: AbortSignal | undefined
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/repos') || String(url).includes('/events')) return Response.json([])
      signal = init?.signal ?? undefined
      if (stage === 'headers') return new Promise<Response>(() => {})
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([123])) } }))
    })
    const result = await call(dashboard + 'alice')
    expect(result.status).toBe(504)
    expect(result.data.timeout).toBe(true)
    expect(signal?.aborted).toBe(true)
    expect(result.cookie).toBe('')
    expect(inflight.size).toBe(0)
  })

  it('cancels a stalled GraphQL response body at the deadline', async () => {
    const cancel = vi.fn()
    vi.mocked(fetch).mockResolvedValueOnce(new Response(new ReadableStream({ cancel })))
    await expect(requestJson('https://fixture.invalid/graphql', { method: 'POST' })).rejects.toMatchObject({ status: 504 })
    expect(cancel).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('keeps the second subscriber alive and aborts work after the final disconnect', async () => {
    const first = new AbortController()
    const second = new AbortController()
    const produce = vi.fn((signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    const one = cachedDashboard('shared', produce, null, first.signal)
    const two = cachedDashboard('shared', produce, null, second.signal)
    await Promise.resolve()
    first.abort()
    await expect(one).rejects.toMatchObject({ name: 'AbortError' })
    expect(produce).toHaveBeenCalledTimes(1)
    expect(produce.mock.calls[0][0].aborted).toBe(false)
    second.abort()
    await expect(two).rejects.toMatchObject({ name: 'AbortError' })
    expect(produce.mock.calls[0][0].aborted).toBe(true)
    expect(inflight.size).toBe(0)
    expect(cache.size).toBe(0)
  })

  it('bounds distinct jobs and releases failed producers', async () => {
    let finish!: () => void
    const gate = new Promise<void>(resolve => { finish = resolve })
    const jobs = Array.from({ length: 24 }, (_, i) => cachedDashboard('u' + i, async () => {
      await gate
      throw new Error('Fixture failure')
    }))
    const settled = Promise.allSettled(jobs)
    expect(inflight.size).toBe(24)
    await expect(cachedDashboard('extra', async () => ({}))).rejects.toMatchObject({ status: 503 })
    finish()
    expect((await settled).every(result => result.status === 'rejected')).toBe(true)
    expect(inflight.size).toBe(0)
  })

  it('rejects a seventeenth upstream call, then reuses released permits', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    vi.mocked(fetch).mockImplementation(async () => { await gate; return Response.json({ ok: true }) })
    const calls = Promise.all(Array.from({ length: 16 }, () => requestJson('https://fixture.invalid', {})))
    await expect(requestJson('https://fixture.invalid', {})).rejects.toMatchObject({ status: 503 })
    expect(fetch).toHaveBeenCalledTimes(16)
    release()
    await calls
    await expect(requestJson('https://fixture.invalid', {})).resolves.toMatchObject({ body: { ok: true } })
  })

  it.each([401, 403, 404, 429, 502, 503, 504])('limits attempts for HTTP %i and sanitizes errors', async status => {
    let attempts = 0
    vi.mocked(fetch).mockImplementation(async url => {
      if (String(url).endsWith('/alice')) {
        attempts++
        return new Response('private-upstream-marker', { status })
      }
      return Response.json([])
    })
    const result = await call(dashboard + 'alice')
    expect(attempts).toBe(status >= 500 ? 2 : 1)
    expect(result.status).toBe([404, 429, 504].includes(status) ? status : 502)
    expect(result.cookie).toBe('')
  })

  it('rejects secondary throttling with Retry-After and preserves reset metadata', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ message: 'secondary rate limit private-upstream-marker' }, {
      status: 403, headers: { 'retry-after': '90', 'x-ratelimit-reset': '1800000000' }
    }))
    const result = await call(summary + 'alice')
    expect(result.status).toBe(429)
    expect(result.headers.get('retry-after')).toBe('90')
    expect(result.data).toMatchObject({ secondary: true, retryAfter: '90', reset: '1800000000' })
    expect(result.cookie).toBe('')
  })

  it('recognizes primary rate-limit headers and GraphQL errors without retrying', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, {
      status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }
    }))
    const result = await call(compare + 'alice/bob')
    expect(result.status).toBe(429)
    expect(result.data).toMatchObject({ secondary: false, reset: '1800000000' })
    expect(result.cookie).toBe('')
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ errors: [{ type: 'RATE_LIMITED' }] }))
    await expect(requestJson('https://fixture.invalid/graphql', { method: 'POST' }))
      .rejects.toMatchObject({ status: 429, explicitThrottle: true })
  })

  it('normalizes date-based Retry-After and avoids retries when the provider requests a delay', async () => {
    const date = new Date(Date.now() + 90000).toUTCString()
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 429, headers: { 'retry-after': date } }))
    const result = await call(dashboard + 'alice')
    expect(result.headers.get('retry-after')).toBe('90')
    expect(result.status).toBe(429)
    vi.mocked(fetch).mockClear()
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 503, headers: { 'retry-after': '90' } }))
    await expect(requestJson('https://fixture.invalid', {}, true)).rejects.toMatchObject({ status: 503 })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('retries a transient network error only once and rejects oversized bodies', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Network failure')).mockResolvedValueOnce(Response.json({ ok: true }))
    await expect(requestJson('https://fixture.invalid', {}, true)).resolves.toMatchObject({ body: { ok: true } })
    expect(fetch).toHaveBeenCalledTimes(2)
    vi.mocked(fetch).mockResolvedValueOnce(new Response(new Uint8Array(8 * 1024 * 1024 + 1)))
    await expect(requestJson('https://fixture.invalid', {}, true)).rejects.toThrow('Response exceeds byte limit')
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('rejects malformed upstream profiles and labels invalid events unavailable', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json([]))
    expect((await call(dashboard + 'alice')).status).toBe(502)
    vi.mocked(fetch).mockImplementation(async url => String(url).includes('/events') ? Response.json({}) : fixture(String(url)))
    const result = await call(dashboard + 'alice')
    expect(result.data.dataQuality.eventsUnavailable).toBe(true)
    expect(result.data.contributions.total).toBeNull()
  })
})

describe('ARS-AUD-018 and 019 – API boundary', () => {
  it.each(['%E0%A4%A', '%25', '%252F', '%2F', '%40%40alice'])('rejects malformed encoded parameters %s', async name => {
    for (const prefix of [dashboard, '/api/meta/', summary, compare + 'alice/']) {
      expect((await call(prefix + name)).status).toBe(400)
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('guards the standalone metadata adapter', () => {
    const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), send: vi.fn() }
    metadata({ method: 'GET', query: { username: '%E0%A4%A' } }, res)
    expect(res.status).toHaveBeenCalledWith(400)
    metadata({ method: 'POST', query: { username: 'alice' } }, res)
    expect(res.status).toHaveBeenCalledWith(405)
  })

  it('returns sanitized parsing errors and rejects forbidden origins before parsing', async () => {
    const bad = '{"username":"private-upstream-marker"'
    expect((await call(consume, '', bad)).status).toBe(400)
    expect((await call(consume, '', 'a'.repeat(1024 * 1024 + 1))).status).toBe(413)
    expect((await call(consume, '', '{}', 'POST', { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await call(consume, '', bad, 'POST', { origin: 'https://invalid.example' })).status).toBe(403)
    expect((await call(consume, '', '[]')).status).toBe(400)
    expect((await call(consume, '', '{"extra":true}')).status).toBe(400)
    expect((await call(summary + 'alice', '', '{"extra":true}')).status).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('validates proxy depth and rejects malformed limiter settings', () => {
    vi.stubEnv('TRUST_PROXY', '0')
    expect(integerSetting('TRUST_PROXY', 1, 0, 10)).toBe(0)
    vi.stubEnv('TRUST_PROXY', 'true')
    expect(() => integerSetting('TRUST_PROXY', 1, 0, 10)).toThrow()
    vi.stubEnv('TRUST_PROXY', '1')
    vi.stubEnv('SUMMARY_DAILY_CAP', '0')
    expect(() => integerSetting('SUMMARY_DAILY_CAP', 200, 1, 100000)).toThrow()
    vi.stubEnv('SUMMARY_DAILY_CAP', '1')
  })

  it('applies the general limiter before parsing malformed requests', async () => {
    ip++
    for (let i = 0; i < 90; i++) expect((await call(consume, '', '{')).status).toBe(400)
    expect((await call(consume, '', '{')).status).toBe(429)
    ip++
  })
})
