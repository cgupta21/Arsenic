import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { sealData, unsealData } from 'iron-session'

const config = vi.hoisted(() => {
  const env = {
    NODE_ENV: 'production',
    VERCEL: '1',
    SESSION_SECRET: 'phase06a-test-only-secret-for-cookie-fixtures-000000',
    CLIENT_ORIGIN: 'https://frontend.example.test',
    GITHUB_TOKEN: 'service-fixture',
    GITHUB_CLIENT_ID: 'github-client-fixture',
    GITHUB_CLIENT_SECRET: 'github-secret-fixture',
    GOOGLE_CLIENT_ID: 'google-client-fixture',
    GOOGLE_CLIENT_SECRET: 'google-secret-fixture',
    GITHUB_FETCH_TIMEOUT_MS: '250',
    SUMMARY_LIMIT_PER_10_MIN: '60',
  }
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
  return env
})

// @ts-expect-error – the Express server is plain JS
import app, { cache, summaryCache, userCanSeePrivate } from '../server/index.js'
// @ts-expect-error – the Vercel wrappers are plain JS
import dashboardAdapter from '../api/dashboard/[username].js'
// @ts-expect-error – the Vercel wrappers are plain JS
import summaryAdapter from '../api/summary/[username].js'
// @ts-expect-error – the Vercel wrappers are plain JS
import compareAdapter from '../api/compare/[left]/[right].js'
// @ts-expect-error – the Vercel wrappers are plain JS
import catchAll from '../api/[...path].js'

const server = createServer(app)
const adapterServer = createServer((req, res) => {
  if (req.url?.startsWith('/api/dashboard/')) return dashboardAdapter(req, res)
  if (req.url?.startsWith('/api/compare/')) return compareAdapter(req, res)
  if (req.url?.startsWith('/api/summary/')) return summaryAdapter(req, res)
  return catchAll(req, res)
})
const localFetch = globalThis.fetch
const login = 'owner'
const profile = { id: 101, login, name: 'Owner', avatar_url: 'https://avatars.githubusercontent.com/u/101' }
const token = { access_token: 'oauth-fixture', scope: 'read:user', token_type: 'bearer' }
let base: string
let fixtureIndex = 0
let keys: Awaited<ReturnType<typeof generateKeyPair>>
let jwk: object
let githubProfile: unknown
let githubStatus: number
let grant: string
let graphStatus: number
let tokenBody: unknown
let tokenStatus: number
let googleClaims: Record<string, unknown>
let nonce: string
let revoked: boolean
let graphId: number
let exchanges: RequestInit[]
let upstream: string[]
let credentials: (string | null)[]
let logs: ReturnType<typeof vi.spyOn>
let delayProfile: (() => Promise<void>) | undefined

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  adapterServer.listen(0, '127.0.0.1')
  await once(adapterServer, 'listening')
  keys = await generateKeyPair('RS256')
  jwk = { ...await exportJWK(keys.publicKey), kid: 'google-fixture', alg: 'RS256', use: 'sig' }
})

afterAll(() => {
  adapterServer.closeAllConnections()
  adapterServer.close()
  server.closeAllConnections()
  server.close()
  vi.unstubAllEnvs()
})

async function request(path: string, cookie = '', method = 'GET', origin = config.CLIENT_ORIGIN, viaAdapter = false) {
  const endpoint = viaAdapter ? 'http://127.0.0.1:' + (adapterServer.address() as AddressInfo).port : base
  const response = await localFetch(endpoint + path, {
    redirect: 'manual', method, headers: { cookie, origin, 'x-forwarded-for': '192.0.2.' + fixtureIndex }, signal: AbortSignal.timeout(4000),
  })
  const cookies = response.headers.getSetCookie()
  const body = await response.text()
  return {
    status: response.status,
    location: response.headers.get('location') || '',
    cache: response.headers.get('cache-control'),
    cookies,
    session: cookies.filter(c => c.startsWith('session=')).pop()?.split(';')[0] || '',
    body,
    json: () => JSON.parse(body),
  }
}

async function start(provider: 'google' | 'github', cookie = '') {
  const res = await request('/auth/' + provider, cookie)
  expect(res.status).toBe(302)
  const params = new URL(res.location).searchParams
  nonce = params.get('nonce') || ''
  const path = '/auth/' + provider + '/callback?code=fixture&state=' + params.get('state')
  const state = res.cookies.find(c => c.startsWith('oauth_state='))?.split(';')[0]
  return { path, cookie: res.session + '; ' + state, params, res }
}

async function signIn(provider: 'github' | 'google', previous = '') {
  const flow = await start(provider, previous)
  const res = await request(flow.path, flow.cookie)
  expect(res.status).toBe(302)
  expect(res.location).toBe(config.CLIENT_ORIGIN + '/dashboard')
  expect(res.session).toMatch(/^session=.+/)
  return res.session
}

async function readSession(cookie: string) {
  return unsealData<Record<string, unknown>>(cookie.slice('session='.length), { password: config.SESSION_SECRET })
}

beforeEach(() => {
  fixtureIndex++
  cache.clear()
  summaryCache.clear()
  githubProfile = profile
  githubStatus = 200
  graphStatus = 200
  grant = 'read:user'
  tokenBody = token
  tokenStatus = 200
  googleClaims = {}
  nonce = ''
  revoked = false
  graphId = profile.id
  exchanges = []
  upstream = []
  credentials = []
  delayProfile = undefined
  logs = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname
    upstream.push(path)
    if (path === '/graphql' || path.startsWith('/users/')) {
      credentials.push(new Headers(init?.headers).get('Authorization'))
    }
    if (path.endsWith('/access_token')) {
      exchanges.push(init!)
      return Response.json(tokenBody, { status: tokenStatus })
    }
    if (path === '/user') {
      if (delayProfile) await delayProfile()
      if (revoked) return Response.json({ message: 'fixture-private-marker' }, { status: 401 })
      return Response.json(githubProfile, { status: githubStatus, headers: { 'X-OAuth-Scopes': grant } })
    }
    if (path === '/token') {
      exchanges.push(init!)
      const now = Math.floor(Date.now() / 1000)
      const id = await new SignJWT({
        sub: 'google-owner', email: 'owner@example.test', nonce,
        aud: config.GOOGLE_CLIENT_ID, iss: 'https://accounts.google.com', exp: now + 300, iat: now,
        ...googleClaims,
      }).setProtectedHeader({ alg: 'RS256', kid: 'google-fixture' }).sign(keys.privateKey)
      return Response.json({ id_token: id })
    }
    if (path.endsWith('/certs')) return Response.json({ keys: [jwk] })
    if (path === '/graphql') {
      if (graphStatus !== 200) return Response.json({ message: 'fixture-private-marker' }, { status: graphStatus })
      const { login: target } = JSON.parse(String(init?.body)).variables
      const self = new Headers(init?.headers).get('Authorization') === 'Bearer ' + token.access_token
      const count = self ? 427 : 420
      return Response.json({ data: {
        user: {
          login: target, databaseId: graphId,
          repositories: { nodes: [], totalCount: 0, pageInfo: { hasNextPage: false } },
          contributionsCollection: {
            restrictedContributionsCount: 7,
            contributionCalendar: { totalContributions: count, weeks: [
              { contributionDays: [{ date: '2026-01-01', contributionCount: count }] },
            ] },
          },
        },
        rateLimit: { remaining: 400 },
      } })
    }
    if (path.endsWith('/public')) return Response.json([{ type: 'WatchEvent', public: true, created_at: '2026-01-01T00:00:00Z', payload: { marker: 'fixture-private-marker' } }])
    if (path.endsWith('/repos')) return Response.json([])
    if (path.startsWith('/users/')) return Response.json({ login, email: 'fixture-private-marker', public_repos: 0 })
    throw new Error('Unexpected upstream request')
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  cache.clear()
  summaryCache.clear()
})

describe('ARS-AUD-034 and ARS-AUD-035 – sign-in entitlements and configuration', () => {
  it.each([
    ['github', true], ['github', false], ['google', true], ['google', false],
  ] as const)('selects the correct GitHub credential for %s with service token %s', async (provider, configured) => {
    const cookie = await signIn(provider)
    vi.stubEnv('GITHUB_TOKEN', configured ? config.GITHUB_TOKEN : '')
    vi.resetModules()
    // @ts-expect-error – reload the plain JS server with the selected startup configuration
    const { default: instance } = await import('../server/index.js')
    const local = createServer(instance)
    local.listen(0, '127.0.0.1')
    await once(local, 'listening')
    const previousBase = base
    base = 'http://127.0.0.1:' + (local.address() as AddressInfo).port
    try {
      const allowance = await request('/api/search/consume', cookie, 'POST')
      expect(allowance.json()).toMatchObject({ authenticated: true, searchesRemaining: null })
      expect((await request('/api/me', cookie)).json()).toMatchObject({
        provider, hasPrivateContributionsScope: provider === 'github',
      })
      for (const target of ['owner', 'other']) {
        const self = target === 'owner' && provider === 'github'
        const credential = self ? token.access_token : configured ? config.GITHUB_TOKEN : null
        credentials = []
        const response = await request('/api/dashboard/' + target, cookie)
        expect(response.status).toBe(200)
        expect(response.cache).toBe('private, no-store')
        expect(response.json()).toMatchObject({
          estimated: !credential, privateContributions: self,
          contributions: { privateContributionCount: self ? 7 : 0 },
        })
        expect(credentials.length).toBeGreaterThan(0)
        expect(new Set(credentials)).toEqual(new Set([credential ? 'Bearer ' + credential : null]))
      }
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ message: 'API rate limit exceeded' }, {
        status: 429, headers: { 'retry-after': '60' },
      }))
      const limited = await request('/api/dashboard/limited', cookie)
      expect(limited.status).toBe(429)
    } finally {
      base = previousBase
      local.closeAllConnections()
      local.close()
      vi.stubEnv('GITHUB_TOKEN', config.GITHUB_TOKEN)
    }
  })

  it.each(['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] as const)(
    'returns HTTP 501 when %s is missing', async key => {
      vi.stubEnv(key, '')
      try {
        const provider = key.startsWith('GITHUB') ? 'github' : 'google'
        expect((await request('/auth/' + provider)).status).toBe(501)
      } finally {
        vi.stubEnv(key, config[key])
      }
    },
  )
})

describe('ARS-AUD-002 and ARS-AUD-003 – verified account transitions', () => {
  it('rejects a GitHub 401 even when the profile body looks valid', async () => {
    const flow = await start('github')
    githubStatus = 401
    const res = await request(flow.path, flow.cookie)
    expect(res.status).toBe(502)
    expect((await request('/api/me', res.session)).json().provider).toBeNull()
    expect((await request('/api/search/consume', res.session, 'POST')).json().authenticated).toBe(false)
  })

  it('replaces GitHub identity and private authority when Google succeeds', async () => {
    const first = await signIn('github')
    const google = await signIn('google', first)
    const identity = (await request('/api/me', google)).json()
    expect(identity.provider).toBe('google')
    expect(identity.hasPrivateContributionsScope).toBe(false)
    const session = await readSession(google)
    expect(session).not.toHaveProperty('githubUser')
    expect(session).not.toHaveProperty('githubAccessToken')
    expect(session).not.toHaveProperty('githubScopes')
    expect(session).not.toHaveProperty('hasPrivateContributionsScope')
    const data = (await request('/api/dashboard/owner', google)).json()
    expect(data.contributions.privateContributionCount).toBe(0)
    expect(data.contributions.total).toBe(420)
  })
})
describe('ARS-AUD-002 – failed sign-in never commits partial state', () => {
  it.each([401, 403, 429, 500, 503])('preserves an existing verified session on GitHub profile HTTP %i', async status => {
    const prior = await signIn('google')
    const flow = await start('github', prior)
    githubStatus = status
    const res = await request(flow.path, flow.cookie)
    expect(res.status).toBe(502)
    const session = await readSession(res.session)
    expect(session.googleUser).toBeDefined()
    expect(session).not.toHaveProperty('githubAccessToken')
    expect(session).not.toHaveProperty('githubUser')
    expect(session).not.toHaveProperty('oauthState')
    expect((await request('/api/me', res.session)).json().provider).toBe('google')
  })

  it.each([
    {}, { ...profile, id: -1 }, { ...profile, id: '101' }, { ...profile, id: 0 },
    { ...profile, login: '' }, { ...profile, login: 'bad/login' }, { ...profile, login: ['owner'] },
    { ...profile, name: 123 }, { ...profile, avatar_url: 'javascript:invalid' },
  ])('rejects malformed profile %j', async body => {
    const flow = await start('github')
    githubProfile = body
    const res = await request(flow.path, flow.cookie)
    expect(res.status).toBe(502)
    expect((await request('/api/me', res.session)).json().user).toBeNull()
    expect(await readSession(res.session)).not.toHaveProperty('githubAccessToken')
  })

  it.each([
    {}, { ...token, access_token: '' }, { ...token, access_token: ['bad'] },
    { ...token, access_token: 'bad token' }, { ...token, token_type: 'other' },
    { ...token, scope: 'read:user,repo' }, { ...token, error: 'fixture-private-marker' },
  ])('rejects an invalid exchange before the identity lookup', async body => {
    const flow = await start('github')
    tokenBody = body
    const res = await request(flow.path, flow.cookie)
    expect(res.status).toBe(502)
    expect(upstream).not.toContain('/user')
    expect((await request('/api/me', res.session)).json().user).toBeNull()
    expect(res.body).not.toContain('fixture-private-marker')
  })

  it('rejects non-2xx exchanges and malformed JSON without logging the upstream body', async () => {
    const flow = await start('github')
    tokenStatus = 401
    expect((await request(flow.path, flow.cookie)).status).toBe(502)
    const second = await start('github')
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response('fixture-private-marker'))
    const result = await request(second.path, second.cookie)
    expect(result.status).toBe(502)
    expect(result.body).not.toContain('fixture-private-marker')
    expect(JSON.stringify(logs.mock.calls)).not.toContain('fixture-private-marker')
    expect(upstream).not.toContain('/user')
  })

  it('rolls back an oversized identity when iron-session refuses the final save', async () => {
    const prior = await signIn('google')
    const flow = await start('github', prior)
    githubProfile = { ...profile, name: 'A'.repeat(4100) }
    const res = await request(flow.path, flow.cookie)
    expect(res.status).toBe(502)
    expect((await request('/api/me', res.session)).json().provider).toBe('google')
    expect(await readSession(res.session)).not.toHaveProperty('githubAccessToken')
    expect(res.cookies.filter(c => c.startsWith('session='))).toHaveLength(1)
  })

  it('does not redirect when the initial session cannot be persisted', async () => {
    const sealed = await sealData({ padding: 'x'.repeat(2400) }, { password: config.SESSION_SECRET })
    const res = await request('/auth/github', 'session=' + sealed)
    expect(res.status).toBe(502)
    expect(res.location).toBe('')
    expect(res.cookies).toHaveLength(0)
  })

  it.each(['exchange', 'profile'])('bounds the %s deadline and preserves the prior identity', async step => {
    const prior = await signIn('google')
    const flow = await start('github', prior)
    if (step === 'profile') vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json(token))
    vi.mocked(globalThis.fetch).mockImplementationOnce((_url, options) => new Promise((_, reject) => {
      options!.signal!.addEventListener('abort', () => reject(new Error('fixture-private-marker')))
    }))
    const res = await request(flow.path, flow.cookie)
    expect(res.status).toBe(502)
    expect((await request('/api/me', res.session)).json().provider).toBe('google')
    expect(JSON.stringify(logs.mock.calls)).not.toContain('fixture-private-marker')
  })
})

describe('ARS-AUD-003 and ARS-AUD-004 – account and authorization boundaries', () => {
  it('replaces Google with GitHub, then switches GitHub subjects using the same handle', async () => {
    const google = await signIn('google')
    const first = await signIn('github', google)
    expect(await readSession(first)).not.toHaveProperty('googleUser')
    expect((await request('/api/dashboard/owner', first)).json().contributions.total).toBe(427)
    githubProfile = { ...profile, id: 202 }
    graphId = 202
    const second = await signIn('github', first)
    expect((await request('/api/me', second)).json().user.id).toBe(202)
    expect((await request('/api/dashboard/owner', second)).json().api.cached).toBe(false)
    expect((await request('/api/dashboard/owner', first)).status).toBe(401)
  })

  it('fails closed when a profile is renamed or the queried subject changes', async () => {
    const first = await signIn('github')
    githubProfile = { ...profile, login: 'renamed' }
    expect((await request('/api/dashboard/owner', first)).status).toBe(401)
    githubProfile = profile
    graphId = 203
    const result = await request('/api/dashboard/owner', first)
    expect(result.status).toBe(401)
    expect(result.body).not.toContain('427')
    expect(result.session).toBe('session=')
  })

  it('rejects legacy, missing, false and inconsistent private permissions', () => {
    const session = { githubUser: profile, githubAccessToken: token.access_token, githubScopes: ['read:user'], hasPrivateContributionsScope: true }
    expect(userCanSeePrivate({ session }, 'OWNER')).toBe(true)
    for (const override of [
      { githubUser: { login } }, { githubAccessToken: undefined }, { githubAccessToken: 'bad token' },
      { githubScopes: [] }, { githubScopes: ['repo', 'read:user'] }, { githubScopes: undefined },
      { hasPrivateContributionsScope: false }, { hasPrivateContributionsScope: undefined },
      { googleUser: { id: 'g' } }, { githubTokenExpiresAt: Date.now() - 1 },
    ]) {
      expect(userCanSeePrivate({ session: { ...session, ...override } }, login)).toBe(false)
    }
  })

  it('uses the public credential for an unscoped self request and for Google and guests', async () => {
    tokenBody = { ...token, scope: '' }
    const unscoped = await signIn('github')
    expect(await readSession(unscoped)).not.toHaveProperty('githubAccessToken')
    const google = await signIn('google', unscoped)
    for (const cookie of [unscoped, google, '']) {
      const data = (await request('/api/dashboard/owner', cookie)).json()
      expect(data.privateContributions).toBe(false)
      expect(data.contributions.privateContributionCount).toBe(0)
      expect(data.contributions.total).toBe(420)
      expect(JSON.stringify(data.events)).not.toContain('fixture-private-marker')
    }
  })

  it('does not reuse private summaries, private dashboards or the self side of a comparison', async () => {
    const cookie = await signIn('github')
    const first = await request('/api/summary/owner', cookie, 'POST')
    const second = await request('/api/summary/owner', cookie, 'POST')
    expect(first.status).toBe(200)
    expect(first.json().privateSubjectId).toBe(profile.id)
    expect(second.json().cached).toBe(false)
    expect(summaryCache.size).toBe(0)
    const pair = (await request('/api/compare/owner/other', cookie)).json()
    expect(pair.left.contributions.privateContributionCount).toBe(7)
    expect(pair.left.user.id).toBe(profile.id)
    expect(pair.right.user).not.toHaveProperty('id')
    expect(pair.right.contributions.privateContributionCount).toBe(0)
    expect(pair.right.contributions.total).toBe(420)
    expect([...cache.keys()].some(key => key.includes('private'))).toBe(false)
    const guest = await request('/api/summary/owner', '', 'POST')
    expect(guest.json().cached).toBe(false)
    expect(guest.json()).not.toHaveProperty('privateSubjectId')
    expect(guest.json().summary).not.toBe(first.json().summary)
    expect((await request('/api/summary/owner', '', 'POST')).json().cached).toBe(true)
    const other = (await request('/api/dashboard/owner')).json()
    expect(other.contributions.total).toBe(420)
    expect(other.privateContributions).toBe(false)
  })

  it('falls back to public REST without private authority on GraphQL failure', async () => {
    const cookie = await signIn('github')
    graphStatus = 503
    const res = await request('/api/dashboard/owner', cookie)
    expect(res.status).toBe(200)
    expect(res.json().privateContributions).toBe(false)
    expect(res.json().estimated).toBe(true)
    expect(res.body).not.toContain('fixture-private-marker')
    expect(cache.size).toBe(0)
  })
})

describe('ARS-AUD-005, ARS-AUD-006 and ARS-AUD-007 – response and session lifecycle', () => {
  it('sets private no-store through the protected response paths, including hits and errors', async () => {
    const cookie = await signIn('github')
    for (const identity of [cookie, '']) {
      for (const path of ['/api/me', '/api/dashboard/owner', '/api/dashboard/other', '/api/compare/owner/other', '/api/summary/owner', '/api/summary/other', '/api/dashboard/-bad']) {
        const method = path.includes('summary') ? 'POST' : 'GET'
        for (const result of [await request(path, identity, method), await request(path, identity, method)]) {
          expect(result.cache).toBe('private, no-store')
          expect(result.body).not.toContain(token.access_token)
        }
      }
    }
    const denied = await request('/auth/logout', cookie, 'POST', 'https://untrusted.example.test')
    expect(denied.status).toBe(403)
    expect(denied.cache).toBe('private, no-store')
    expect(denied.cookies).toHaveLength(0)
  })

  it('keeps private no-store headers and subject isolation through the local Vercel wrappers', async () => {
    const cookie = await signIn('github')
    for (const path of ['/api/me', '/api/dashboard/owner', '/api/compare/owner/other', '/api/summary/owner', '/api/dashboard/-bad']) {
      const method = path.includes('summary') ? 'POST' : 'GET'
      const result = await request(path, cookie, method, config.CLIENT_ORIGIN, true)
      expect(result.cache).toBe('private, no-store')
      expect(result.status).toBe(path.endsWith('-bad') ? 400 : 200)
    }
    const publicView = await request('/api/dashboard/owner', '', 'GET', config.CLIENT_ORIGIN, true)
    expect(publicView.json().contributions.total).toBe(420)
    expect(publicView.json().privateContributions).toBe(false)
  })

  it('expires both cookies while an old, still valid sealed copy remains usable', async () => {
    const cookie = await signIn('github')
    const flow = await start('google', cookie)
    const logout = await request('/auth/logout', flow.cookie, 'POST')
    expect(logout.json().ok).toBe(true)
    expect(logout.cache).toBe('private, no-store')
    for (const name of ['session', 'oauth_state']) {
      const deletion = logout.cookies.find(c => c.startsWith(name + '=;'))
      expect(deletion).toMatch(/Max-Age=0/i)
      expect(deletion).toMatch(/HttpOnly/i)
      expect(deletion).toMatch(/Secure/i)
      expect(deletion).toMatch(/SameSite=Lax/i)
    }
    expect((await request('/api/me')).json().user).toBeNull()
    expect((await request('/api/me', cookie)).json().provider).toBe('github')
    expect((await request(flow.path, flow.cookie)).status).toBe(400)
  })

  it('rejects expired and wrong-key sessions, including an expired absolute identity deadline', async () => {
    const cookie = await signIn('github')
    const state = await readSession(cookie)
    const expired = await sealData({ ...state, authExpiresAt: Date.now() - 1 }, { password: config.SESSION_SECRET })
    const otherKey = await sealData(state, { password: 'another-fixture-key-with-at-least-32-characters' })
    const past = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(past - 8 * 86400000)
    const expiredSeal = await sealData(state, { password: config.SESSION_SECRET, ttl: 604800 })
    clock.mockRestore()
    for (const value of [expired, otherKey, expiredSeal, 'malformed']) {
      const result = await request('/api/me', 'session=' + value)
      expect(result.json().user).toBeNull()
      expect(result.json().hasPrivateContributionsScope).toBe(false)
    }
  })

  it.each(['/api/dashboard/owner', '/api/compare/owner/other', '/api/summary/owner'])('invalidates a revoked credential for %s after a successful request', async path => {
    const cookie = await signIn('github')
    const method = path.includes('summary') ? 'POST' : 'GET'
    expect((await request(path, cookie, method)).status).toBe(200)
    revoked = true
    const res = await request(path, cookie, method)
    expect(res.status).toBe(401)
    expect(res.json().sessionExpired).toBe(true)
    expect(res.json().loginRequired).toBeUndefined()
    expect(res.session).toBe('session=')
    expect((await request('/api/me', res.session)).json().provider).toBeNull()
    expect(res.body).not.toContain('fixture-private-marker')
  })

  it('rejects a removed scope or a GraphQL 401 without falling back to personal REST', async () => {
    const cookie = await signIn('github')
    grant = ''
    expect((await request('/api/dashboard/owner', cookie)).status).toBe(401)
    grant = 'read:user'
    graphStatus = 401
    expect((await request('/api/dashboard/owner', cookie)).status).toBe(401)
    expect(upstream.some(path => path.startsWith('/users/'))).toBe(false)
  })

  it('does not destroy a signed-in user when the service credential fails on another profile', async () => {
    const cookie = await signIn('github')
    graphStatus = 401
    const result = await request('/api/dashboard/other', cookie)
    expect(result.session).toBe('')
    expect((await request('/api/me', cookie)).json().provider).toBe('github')
  })
})

describe('ARS-AUD-008 and ARS-AUD-010 – bound OAuth transactions', () => {
  it.each(['github', 'google'] as const)('binds the %s verifier and rejects replayed callbacks', async provider => {
    const flow = await start(provider)
    expect(flow.params.get('code_challenge_method')).toBe('S256')
    expect(flow.params.get('state')).toMatch(/^[0-9a-f]{48}$/)
    expect(flow.params.has('code_verifier')).toBe(false)
    expect(flow.res.cache).toBe('private, no-store')
    expect(flow.res.cookies.every(c => /HttpOnly/.test(c) && /Secure/.test(c) && /SameSite=Lax/.test(c))).toBe(true)
    const result = await request(flow.path, flow.cookie)
    expect(result.status).toBe(302)
    const body = String(exchanges[0].body)
    const verifier = provider === 'google' ? new URLSearchParams(body).get('code_verifier') : JSON.parse(body).code_verifier
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(flow.params.get('code_challenge'))
    expect((await request(flow.path, flow.cookie)).status).toBe(400)
    expect(exchanges).toHaveLength(1)
  })

  it.each(['github', 'google'] as const)('expires %s state at ten minutes in both persistence paths', async provider => {
    const flow = await start(provider)
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 600000)
    try {
      for (const cookie of flow.cookie.split('; ')) {
        expect((await request(flow.path, cookie)).status).toBe(400)
      }
      expect(exchanges).toHaveLength(0)
    } finally {
      clock.mockRestore()
    }
  })

  it('rejects a different provider, mismatched cookies and invalid callback values', async () => {
    const first = await start('github')
    const other = await start('google')
    expect((await request(first.path.replace('github', 'google'), first.cookie)).status).toBe(400)
    expect((await request(first.path, first.res.session + '; ' + other.cookie.split('; ')[1])).status).toBe(400)
    expect((await request(first.path, 'oauth_state=%')).status).toBe(400)
    for (const query of ['&code=duplicate', '&state=duplicate', '&error=access_denied', '&error=fixture-private-marker']) {
      const flow = await start('github')
      const response = await request(flow.path + query, flow.cookie)
      expect(response.status).toBe(400)
      expect(response.body).not.toContain('fixture-private-marker')
    }
    expect((await request('/auth/google/callback?error=access_denied&state=invalid')).status).toBe(400)
    expect(exchanges).toHaveLength(0)
  })

  it.each(['github', 'google'] as const)('consumes %s state on denied consent', async provider => {
    const flow = await start(provider)
    const denied = await request(flow.path.replace('code=fixture', 'error=access_denied'), flow.cookie)
    expect(denied.location).toBe(config.CLIENT_ORIGIN + '/register?auth_error=' + provider + '_denied')
    expect(denied.cookies.some(c => c.startsWith('oauth_state=;'))).toBe(true)
    expect(await readSession(denied.session)).not.toHaveProperty('oauthState')
    expect((await request(flow.path, flow.cookie)).status).toBe(400)
    expect(exchanges).toHaveLength(0)
  })

  it('prevents a slower callback from overwriting a newer identity in the same browser', async () => {
    const initial = await signIn('google')
    const slow = await start('github', initial)
    let release!: () => void
    let started!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const ready = new Promise<void>(resolve => { started = resolve })
    delayProfile = async () => { started(); await gate }
    const delayed = request(slow.path, slow.cookie)
    await ready
    const newer = await signIn('google', initial)
    release()
    const stale = await delayed
    expect(stale.status).toBe(400)
    expect((await request('/api/me', newer)).json().provider).toBe('google')
    expect(stale.cookies).toHaveLength(0)
  })

  it('allows only one exchange on simultaneous identical callbacks', async () => {
    const flow = await start('github')
    const results = await Promise.all([request(flow.path, flow.cookie), request(flow.path, flow.cookie)])
    expect(results.map(r => r.status).sort()).toEqual([302, 400])
    expect(exchanges).toHaveLength(1)
  })
})

describe('ARS-AUD-009 and ARS-AUD-011 – Google claims and redaction', () => {
  it.each([
    { exp: undefined }, { iat: undefined }, { sub: undefined }, { sub: '' }, { sub: 123 },
    { exp: 'invalid' }, { exp: 1 }, { iat: 4102444800 }, { nonce: 'wrong' },
    { azp: 'other-client' }, { aud: [config.GOOGLE_CLIENT_ID, 'other-client'] },
  ])('rejects missing or invalid claims without logging the payload', async claims => {
    const flow = await start('google')
    googleClaims = { ...claims, email: 'fixture-private-marker' }
    const result = await request(flow.path, flow.cookie)
    expect(result.status).toBe(502)
    expect((await request('/api/me', result.session)).json().user).toBeNull()
    expect(result.body).not.toContain('fixture-private-marker')
    expect(JSON.stringify(logs.mock.calls)).not.toContain('fixture-private-marker')
    expect(logs).toHaveBeenCalledWith('OAUTH_CALLBACK_FAILED', 'google')
  })
})

describe('ARS-AUD-003, ARS-AUD-008 and ARS-AUD-011 – concurrent sign-in and safe failure', () => {
  it('rejects a delayed sign-in when logout completes before the account lookup', async () => {
    const prior = await signIn('google')
    const flow = await start('github', prior)
    let release!: () => void
    let started!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const ready = new Promise<void>(resolve => { started = resolve })
    delayProfile = async () => { started(); await gate }
    const delayed = request(flow.path, flow.cookie)
    await ready
    const logout = await request('/auth/logout', flow.cookie, 'POST')
    release()
    expect(logout.status).toBe(200)
    const result = await delayed
    expect(result.status).toBe(400)
    expect(result.cookies).toHaveLength(0)
  })

  it('handles a failed body read and does not log upstream profile content', async () => {
    const flow = await start('github')
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json(token))
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response('fixture-private-marker'))
    const res = await request(flow.path, flow.cookie)
    expect(res.status).toBe(502)
    expect(res.body).not.toContain('fixture-private-marker')
    expect(JSON.stringify(logs.mock.calls)).not.toContain('fixture-private-marker')
    expect((await request('/api/me', res.session)).json().user).toBeNull()
  })

  it('rejects an invalid verifier at the mocked provider and never saves a new identity', async () => {
    const flow = await start('github')
    vi.mocked(globalThis.fetch).mockImplementationOnce(async (_url, init) => {
      const verifier = JSON.parse(String(init?.body)).code_verifier
      const expected = createHash('sha256').update(verifier).digest('base64url')
      expect(expected).toBe(flow.params.get('code_challenge'))
      return Response.json({ error: 'invalid_grant' }, { status: 400 })
    })
    const result = await request(flow.path, flow.cookie)
    expect(result.status).toBe(502)
    expect((await request('/api/me', result.session)).json().provider).toBeNull()
    expect(upstream).not.toContain('/user')
  })

  it('returns only projected identity fields and does not log an upstream private marker', async () => {
    const cookie = await signIn('github')
    const session = await readSession(cookie)
    const manual = await sealData({ ...session, githubUser: { ...profile, extra: 'fixture-private-marker' } },
      { password: config.SESSION_SECRET })
    const me = await request('/api/me', 'session=' + manual)
    expect(me.body).not.toContain('fixture-private-marker')
    expect(me.body).not.toContain(token.access_token)
    expect(me.json().user.id).toBe(profile.id)
    const result = await request('/api/dashboard/owner', cookie)
    expect(result.body).not.toContain('fixture-private-marker')
    expect(result.body).not.toContain(token.access_token)
    expect(JSON.stringify(logs.mock.calls)).not.toContain('fixture-private-marker')
  })
})
