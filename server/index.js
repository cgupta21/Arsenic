import 'dotenv/config'
import express from 'express'
import { CALENDAR_DAYS, utcWindow, timestamp, validDate } from '../shared/observations.js'
import { calendarObservations, contributionsFromEvents, languageDistribution, metric, publicObservations, repositoryHealth, sampleTiming } from './analytics.js'
import { busy, ExpiringCache, integerSetting, sharedWork } from './resources.js'
import { GITHUB_REQUEST_TIMEOUT_MS, requestJson } from './upstream.js'
import { withGuestQuota } from './guestQuota.js'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import { getIronSession, sealData, unsealData } from 'iron-session'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import crypto from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import { generateDeveloperSummary } from '../shared/summary.js'
import { isValidGitHubUsername, GITHUB_USERNAME_REGEX } from '../shared/validation.js'
import {
  validateMetricValue,
  assertTelemetryIntegrity,
  compareMetric,
  METRIC_REGISTRY
} from '../shared/intelligence.js'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)


const fallbackSessionSecret = 'arsenic-local-secret-change-me-32-chars!!'

function isPlaceholderSecret(secret) {
  if (!secret || typeof secret !== 'string') return true
  const trimmed = secret.trim()
  if (trimmed.length < 32) return true
  if (/^(change-this|change-me|placeholder|your-secret)/i.test(trimmed)) return true
  if (/change-this|change-me/i.test(trimmed)) return true
  if (trimmed === fallbackSessionSecret) return true
  return false
}

function resolveSessionSecret(env = process.env) {
  const isProduction =
    env.NODE_ENV === 'production' ||
    env.VERCEL_ENV === 'production' ||
    (env.VERCEL === '1' && env.NODE_ENV !== 'test' && env.NODE_ENV !== 'development')
  const rawSecret = env.SESSION_SECRET || ''
  if (isProduction) {
    if (isPlaceholderSecret(rawSecret)) {
      throw new Error(
        'SESSION_SECRET must be set to a secure, random string of at least 32 characters in production. Fallback secret is not permitted in production.'
      )
    }
    return rawSecret.trim()
  }
  return rawSecret.trim() || fallbackSessionSecret
}

const isProd =
  process.env.NODE_ENV === 'production' ||
  process.env.VERCEL_ENV === 'production' ||
  (process.env.VERCEL === '1' && process.env.NODE_ENV !== 'test' && process.env.NODE_ENV !== 'development')
const sessionSecret = resolveSessionSecret(process.env)

const cookieSameSite = (process.env.COOKIE_SAMESITE || 'lax').toLowerCase()
const sessionOptions = {
  password: sessionSecret,
  cookieName: 'session',
  ttl: 7 * 24 * 60 * 60,
  cookieOptions: {
    httpOnly: true,
    sameSite: cookieSameSite === 'none' ? 'none' : 'lax',
    secure: cookieSameSite === 'none' ? true : isProd
  }
};


const app = express()
// Render, Railway, Fly etc. terminate TLS in a proxy. Without this, secure cookies are dropped
// and the rate limiter sees every visitor as the same IP.
app.set('trust proxy', integerSetting('TRUST_PROXY', 1, 0, 10))
const PORT = Number(process.env.PORT || 5000)
const TTL = Math.max(60, integerSetting('CACHE_TTL_SECONDS', 600, 1, 86400)) * 1000
const defaultToken = process.env.GITHUB_TOKEN?.trim() || ''
const clientOrigins = (process.env.CLIENT_ORIGIN || 'http://127.0.0.1:5173,http://localhost:5173')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

const cache = new ExpiringCache(256, 16 * 1024 * 1024)
const inflight = new Map()

if (!clientOrigins.length || clientOrigins.some(origin => !/^https?:\/\//.test(origin) || URL.parse(origin)?.origin !== origin)) {
  throw new Error('Invalid CLIENT_ORIGIN configuration.')
}

const corsOptions = {
  origin(origin, callback) {
    if (!origin || clientOrigins.includes(origin)) return callback(null, true)
    return callback(new Error('Origin not allowed by CORS'))
  },
  credentials: true
}

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://avatars.githubusercontent.com', 'https://lh3.googleusercontent.com'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'self'"],
        formAction: ["'self'", 'https://github.com', 'https://accounts.google.com'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        upgradeInsecureRequests: isProd ? [] : null
      }
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false
  })
)
app.use(['/api', '/auth'], (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  if (req.originalUrl.startsWith('/auth/') || req.originalUrl.startsWith('/api/auth/')) res.set('Referrer-Policy', 'no-referrer')
  next()
})
app.use(cors(corsOptions))
const generalLimiter = rateLimit({
  windowMs: 60_000,
  limit: 90,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many requests to Arsenic. Please slow down for a moment.' }
})
app.use((req, res, next) => /^\/api(\/|$)/i.test(req.path) ? generalLimiter(req, res, next) : next())

const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' }
})
app.use((req, res, next) => /^\/(api\/)?auth(\/|$)/i.test(req.path) ? authLimiter(req, res, next) : next())

app.use((req, res, next) => {
  if (!/^\/(api|auth)(\/|$)/i.test(req.path)) return next()
  return verifySameOriginOrAllowed(req, res, () => prepareApiRequest(req, res, next))
})

function prepareApiRequest(req, res, next) {
  const controller = new AbortController()
  req.workSignal = globalThis.AbortSignal.any([controller.signal, globalThis.AbortSignal.timeout(17_000)])
  res.once('close', () => {
    if (!res.writableFinished) controller.abort()
  })
  if ((Number(req.get('content-length')) > 0 || req.get('transfer-encoding')) && !req.is('application/json')) {
    return res.status(415).json({ error: 'Expected application/json.' })
  }
  next()
}
app.use(express.json({ limit: '1mb', inflate: false }))
app.use(async (req, res, next) => {
  try {
    req.session = await getIronSession(req, res, sessionOptions);
    if ((req.session.githubUser || req.session.googleUser) && !isAuthenticated(req)) {
      destroySession(req, res)
      clearOAuthCookie(res)
    }
    next()
  } catch {
    console.error('SESSION_INITIALIZATION_FAILED')
    res.status(500).json({ error: 'Session initialization failed.' });
  }
});

/** CSRF Origin validation for state-changing requests */
function verifySameOriginOrAllowed(req, res, next) {
  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH' && req.method !== 'DELETE') {
    return next()
  }
  const originHeader = req.get('origin')
  const refererHeader = req.get('referer')

  let refererOrigin = null
  if (refererHeader) {
    try {
      refererOrigin = new URL(refererHeader).origin
    } catch {
      return res.status(403).json({ error: 'Malformed Referer header on state-changing request.' })
    }
  }

  const origin = originHeader || refererOrigin
  if (!origin) {
    return res.status(403).json({ error: 'Missing Origin or Referer header on state-changing request.' })
  }
  if (clientOrigins.includes(origin)) {
    return next()
  }
  return res.status(403).json({ error: 'Forbidden cross-origin request.' })
}

// Deterministic summaries are local and free, but the endpoint is rate-limited to prevent abuse.
const summaryLimiter = rateLimit({
  windowMs: 10 * 60_000,
  limit: integerSetting('SUMMARY_LIMIT_PER_10_MIN', 5, 1, 10000),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Summary limit reached. Please try again in a few minutes.' }
})
const SUMMARY_DAILY_CAP = integerSetting('SUMMARY_DAILY_CAP', 200, 1, 100000)
const summaryCache = new ExpiringCache(200, 1024 * 1024)
const summaryInflight = new Map()
let daily = { day: '', count: 0 }

function setSummaryCache(key, summary) {
  summaryCache.set(key, { summary, expires: Date.now() + 60 * 60 * 1000 })
}

const headersFor = (authToken) => {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Arsenic-Developer-Intelligence'
  }
  if (authToken) headers.Authorization = `Bearer ${authToken}`
  return headers
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function cacheKey(username, tierOrScope = 'public') {
  const normUser = String(username || '').toLowerCase()
  if (tierOrScope === true || tierOrScope === 'private') {
    return `v3:${normUser}::private`
  }
  if (tierOrScope === 'verified') {
    return `v3:${normUser}::verified`
  }
  if (tierOrScope === 'estimated') {
    return `v3:${normUser}::estimated`
  }
  return `v3:${normUser}::public`
}

async function cachedDashboard(key, producer, onStoreKey = null, signal) {
  const existing = cache.get(key)
  if (existing?.value?.intelligence && existing.value.score === undefined &&
      !existing.value.privateContributions && !existing.value.contributions?.privateContributionCount) {
    const hit = clone(existing.value)
    if (hit.api) hit.api.cached = true
    return hit
  }
  if (existing) cache.delete(key)
  const result = await sharedWork(inflight, key, async workSignal => {
    const value = await producer(workSignal)
    workSignal.throwIfAborted()
    if (!value.privateContributions && !value.contributions?.privateContributionCount) {
      const storeKey = onStoreKey?.(value) || key
      cache.set(storeKey, { value: clone(value), expires: Date.now() + TTL })
    }
    return value
  }, signal)
  return clone(result)
}

async function githubRest(pathname, authToken = defaultToken, options = {}) {
  const { signal, retry = false } = options
  const { body, rate, headers } = await requestJson('https://api.github.com' + pathname, {
    signal, headers: headersFor(authToken)
  }, retry)
  return { body, rate, scopes: parseGrantedScopes(headers.get('x-oauth-scopes')) }
}

async function githubGraphQL(query, variables, authToken, signal) {
  const { body, rate } = await requestJson('https://api.github.com/graphql', {
    method: 'POST', signal,
    headers: { ...headersFor(authToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables })
  })
  const user = body.data?.user
  if (!user || typeof user.login !== 'string' || !GITHUB_USERNAME_REGEX.test(user.login) ||
      !Array.isArray(user.repositories?.nodes) || user.repositories.nodes.some(repo => !repo || typeof repo !== 'object') ||
      !Array.isArray(user.contributionsCollection?.contributionCalendar?.weeks)) {
    throw Object.assign(new Error('Invalid GitHub profile.'), { status: 502 })
  }
  return { body: body.data, rate }
}

const dashboardQuery = `
query($login:String!,$from:DateTime!,$to:DateTime!,$cursor:String) {
  user(login:$login) {
    databaseId
    login
    name
    avatarUrl
    bio
    url
    location
    websiteUrl
    createdAt
    followers { totalCount }
    following { totalCount }
    ownedPublicRepositories: repositories(first:1, ownerAffiliations:OWNER, privacy:PUBLIC) { totalCount }
    repositories(first:100, after:$cursor, ownerAffiliations:OWNER, privacy:PUBLIC, isFork:false, orderBy:{field:PUSHED_AT,direction:DESC}) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        name
        url
        description
        stargazerCount
        forkCount
        updatedAt
        pushedAt
        isFork
        isArchived
        isPrivate
        primaryLanguage { name color }
        issues(states:OPEN) { totalCount }
        languages(first:10, orderBy:{field:SIZE,direction:DESC}) {
          totalSize
          edges { size node { name color } }
        }
      }
    }
    contributionsCollection(from:$from,to:$to) {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalPullRequestReviewContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays { date contributionCount contributionLevel weekday }
        }
      }
    }
  }
  rateLimit { limit remaining used resetAt cost }
}`

async function fetchPublicEvents(username, authToken, signal) {
  const endpoint = `/users/${encodeURIComponent(username)}/events/public?per_page=100`
  const read = async path => {
    const { body } = await githubRest(path, authToken, { signal })
    if (!Array.isArray(body) || body.some(event => !event || typeof event !== 'object')) throw new Error('Invalid events.')
    return body.slice(0, 100)
  }
  const first = await read(endpoint).catch(() => null)
  if (!first || first.length < 100) return { events: first }
  const second = await read(endpoint + '&page=2').catch(() => null)
  if (!second) return { events: first, pageState: 'incomplete' }
  return { events: first.concat(second), pageState: second.length === 100 ? 'limit_reached' : undefined }
}

async function fetchGraphQLBundle(username, authToken, subjectId, signal, now) {
  const window = utcWindow(now, CALENDAR_DAYS)
  const start = new Date(window.observationWindowStart)
  const end = now
  const data = await githubGraphQL(dashboardQuery, {
    login: username,
    from: start.toISOString(),
    to: end.toISOString(),
    cursor: null
  }, authToken, signal)

  const first = data.body.user
  if (subjectId && (first.databaseId !== subjectId || first.login?.toLowerCase() !== username.toLowerCase())) {
    throw expiredGithubIdentity()
  }
  let nodes = first.repositories.nodes.slice(0, 100)
  let pageInfo = first.repositories.pageInfo
  let paginationFailed = false

  for (let page = 0; page < 2 && pageInfo?.hasNextPage; page += 1) {
    try {
      const next = await githubGraphQL(dashboardQuery, {
        login: username, from: start.toISOString(), to: end.toISOString(), cursor: pageInfo.endCursor
      }, authToken, signal)
      const nextUser = next.body.user
      if (subjectId && nextUser.databaseId !== subjectId) throw expiredGithubIdentity()
      nodes = nodes.concat(nextUser.repositories.nodes.slice(0, 100))
      pageInfo = nextUser.repositories.pageInfo
    } catch (error) {
      if (signal.aborted || error.identityExpired || error.explicitThrottle || [401, 403, 429].includes(error.status)) throw error
      paginationFailed = true
      break
    }
  }

  const events = await fetchPublicEvents(username, authToken, signal)
  return {
    ...events, paginationFailed, hasNextPage: Boolean(pageInfo?.hasNextPage),
    retrievedRepos: nodes.length,
    user: {
      ...(subjectId ? { id: first.databaseId } : {}),
      login: first.login,
      name: first.name,
      avatar_url: first.avatarUrl,
      bio: first.bio,
      html_url: first.url,
      public_repos: first.ownedPublicRepositories?.totalCount ?? first.repositories.totalCount ?? null,
      followers: first.followers?.totalCount ?? null,
      following: first.following?.totalCount ?? null,
      created_at: first.createdAt || null,
      location: first.location || null,
      blog: first.websiteUrl || null
    },
    repos: nodes.filter(repo => !repo.isPrivate),
    contributions: first.contributionsCollection,
    graphqlRate: data.body.rateLimit,
    totalRepoCount: first.repositories.totalCount
  }
}

async function fetchPublicBundle(username, authToken, signal) {
  const controller = new AbortController()
  const group = globalThis.AbortSignal.any([signal, controller.signal])
  const profile = '/users/' + encodeURIComponent(username)
  const [userRes, reposRes, events] = await Promise.all([
    githubRest(profile, authToken, { signal: group, retry: true }),
    githubRest(profile + '/repos?per_page=100&sort=updated', authToken, { signal: group, retry: true }),
    fetchPublicEvents(username, authToken, group)
  ]).catch(error => {
    controller.abort()
    throw error
  })
  if (typeof userRes.body.login !== 'string' || !GITHUB_USERNAME_REGEX.test(userRes.body.login) ||
      !Array.isArray(reposRes.body) || reposRes.body.some(repo => !repo || typeof repo !== 'object')) {
    throw Object.assign(new Error('Invalid GitHub response.'), { status: 502 })
  }

  const { login, name, avatar_url, bio, html_url, public_repos, followers, following, created_at, location, blog } = userRes.body
  const user = { login, name, avatar_url, bio, html_url, public_repos, followers, following, created_at, location, blog }
  const repos = reposRes.body.slice(0, 100)
  let paginationFailed = false
  if (repos.length === 100) {
    try {
      const { body: next } = await githubRest(profile + '/repos?per_page=100&page=2&sort=updated', authToken, { signal })
      if (!Array.isArray(next) || next.some(repo => !repo || typeof repo !== 'object')) throw new Error('Invalid repositories.')
      repos.push(...next.slice(0, 100))
    } catch {
      paginationFailed = true
    }
  }

  return {
    user, ...events, retrievedRepos: repos.length, paginationFailed,
    hasNextPage: repos.length === 200 && (user.public_repos == null || user.public_repos > repos.length),
    repos: repos.filter(repo => !repo.fork && !repo.private),
    estimated: true, graphqlRate: null,
    restRate: reposRes.rate?.remaining ?? userRes.rate?.remaining ?? null
  }
}

async function fetchCommitTiming(username, repos, authToken, signal, now) {
  const candidates = repos
    .filter(repo => repo.name && !repo.fork && !repo.archived && repo.daysSince !== null)
    .sort((a, b) => timestamp(b.pushed_at) - timestamp(a.pushed_at))
    .slice(0, 3)

  const timingSignal = globalThis.AbortSignal.any([signal, globalThis.AbortSignal.timeout(3500)])
  const results = await Promise.all(candidates.map(async (repo) => {
    try {
      const { body } = await githubRest(`/repos/${encodeURIComponent(username)}/${encodeURIComponent(repo.name)}/commits?author=${encodeURIComponent(username)}&per_page=100`, authToken, { signal: timingSignal })
      return Array.isArray(body) ? body.slice(0, 100) : null
    } catch {
      return null
    }
  }))
  return sampleTiming(results, now)
}

function flattenCalendar(calendar) {
  return (calendar?.weeks || []).flatMap((week) => week?.contributionDays || [])
}

function getPreviousDate(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

function getNextDate(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

function calculateStreaks(days, today) {
  if (!Array.isArray(days) || days.length === 0) {
    return { current: 0, longest: 0 }
  }

  const countByDate = new Map()
  for (const day of days) {
    if (!day || !validDate(day.date) || day.isObserved === false || !Number.isSafeInteger(day.contributionCount) || day.contributionCount < 0) continue
    const date = day.date
    countByDate.set(date, Math.max(countByDate.get(date) || 0, day.contributionCount))
  }

  if (countByDate.size === 0) {
    return { current: 0, longest: 0 }
  }

  // Reference date defaults to server UTC date (YYYY-MM-DD). GitHub returns
  // contribution dates and commit timestamps in UTC, so the backend consistently evaluates
  // calendars against UTC today unless an explicit reference date is injected (e.g. in tests).
  let todayStr
  if (typeof today === 'string' && today.length >= 10) {
    todayStr = today.slice(0, 10)
  } else if (today instanceof Date && !Number.isNaN(today.getTime())) {
    todayStr = today.toISOString().slice(0, 10)
  } else {
    todayStr = new Date().toISOString().slice(0, 10)
  }

  const sortedDates = Array.from(countByDate.keys()).sort((a, b) => a.localeCompare(b))

  // Only consider dates up to the reference date so future-dated entries cannot anchor or inflate streaks
  const eligibleDates = sortedDates.filter((date) => date <= todayStr)

  let longest = 0
  let run = 0
  let prevDate = null

  for (const date of eligibleDates) {
    const count = countByDate.get(date) || 0
    if (count > 0) {
      if (prevDate && date === getNextDate(prevDate)) {
        run += 1
      } else {
        run = 1
      }
      if (run > longest) longest = run
    } else {
      run = 0
    }
    prevDate = date
  }

  const yesterdayStr = getPreviousDate(todayStr)
  const todayCount = countByDate.get(todayStr) || 0
  const yesterdayCount = countByDate.get(yesterdayStr) || 0

  let current = 0
  let startDate = null

  if (todayCount > 0) {
    startDate = todayStr
  } else if (yesterdayCount > 0) {
    startDate = yesterdayStr
  }

  if (startDate) {
    let curr = startDate
    while (countByDate.has(curr) && (countByDate.get(curr) || 0) > 0) {
      current += 1
      curr = getPreviousDate(curr)
    }
  }

  return { current, longest }
}


function normalizeRepo(repo) {
  return {
    id: repo.id,
    name: repo.name,
    html_url: repo.url || repo.html_url,
    description: repo.description,
    language: repo.primaryLanguage?.name || repo.language || null,
    languageColor: repo.primaryLanguage?.color || null,
    stargazers_count: repo.stargazerCount ?? repo.stargazers_count ?? 0,
    forks_count: repo.forkCount ?? repo.forks_count ?? 0,
    open_issues_count: repo.issues?.totalCount ?? repo.open_issues_count ?? 0,
    openIssueSource: repo.issues ? 'graphql' : 'rest',
    updated_at: repo.updatedAt || repo.updated_at,
    pushed_at: repo.pushedAt || repo.pushed_at,
    fork: repo.isFork ?? repo.fork ?? false,
    archived: Boolean(repo.isArchived ?? repo.archived ?? false),
    languages: repo.languages?.edges || []
  }
}

async function buildDashboard(username, authToken, subjectId = null, signal, now = new Date()) {
  const normalized = username.replace(/^@/, '').trim()
  if (!GITHUB_USERNAME_REGEX.test(normalized)) {
    const error = new Error('Invalid GitHub username.')
    error.status = 400
    throw error
  }

  const produce = async (workSignal) => {
    let bundle = null
    if (authToken) {
      try {
        bundle = await fetchGraphQLBundle(normalized, authToken, subjectId, workSignal, now)
      } catch (err) {
        if (workSignal.aborted || err.explicitThrottle || [401, 403, 404, 504].includes(err.status) ||
            (err.status === 503 && !err.rate) || (subjectId && err.status === 429)) throw err
      }
    }
    // Fallback never uses a personal credential for a public projection.
    const includePrivate = Boolean(subjectId && bundle)
    if (!bundle) {
      if (subjectId) authToken = defaultToken
      bundle = await fetchPublicBundle(normalized, authToken, workSignal)
    }
    if (!bundle) {
      throw Object.assign(new Error('GitHub user was not found.'), { status: 404 })
    }

    const user = bundle.user
    const repos = bundle.repos.map(normalizeRepo).filter(repo => !repo.fork)
    const repoHealth = repos.map(repo => repositoryHealth(repo, now))
    const timing = await fetchCommitTiming(normalized, repoHealth, authToken, workSignal, now)
    const isEstimated = Boolean(bundle.estimated)
    const { languages, languageCoverage } = languageDistribution(bundle.repos.filter(repo => !repo.isFork && !repo.fork), isEstimated)
    const feed = publicObservations(bundle.events, now, bundle.pageState)
    const calendar = isEstimated ? feed : calendarObservations(bundle.contributions, now)
    const { days, total: totalContrib, dataQuality } = calendar
    const { observationWindowDays } = dataQuality
    const observedDays = days.filter(day => day.isObserved)
    const positiveDays = observedDays.filter(day => day.contributionCount > 0).length
    const activeDays = positiveDays || (dataQuality.isTruncated ? null : 0)
    const streaks = calculateStreaks(observedDays, now)
    const currentStreak = dataQuality.isTruncated ? null : streaks.current
    const longestStreak = dataQuality.isTruncated ? null : streaks.longest
    const engagement = feed.engagement
    dataQuality.eventCount = feed.events.length
    dataQuality.publicEventsUnavailable = feed.dataQuality.eventsUnavailable

    const rawRestricted = bundle.contributions?.restrictedContributionsCount
    const hasRestrictedCount = Number.isSafeInteger(rawRestricted) && rawRestricted >= 0
    const privateContributionCount = includePrivate && hasRestrictedCount ? rawRestricted : 0

    let privateContributionsStatus = 'unavailable'
    if (includePrivate) {
      if (hasRestrictedCount && rawRestricted > 0) {
        privateContributionsStatus = 'included'
      } else {
        privateContributionsStatus = 'zero_or_hidden'
      }
    }

    const totalOwnedPublicRepos = user.public_repos ?? null
    const retrievalCap = isEstimated ? 200 : 300
    const observedNonForkRepos = repos.length
    const expected = isEstimated ? totalOwnedPublicRepos : bundle.totalRepoCount
    const isComplete = !bundle.paginationFailed && !bundle.hasNextPage &&
      (expected == null ? bundle.retrievedRepos < retrievalCap : expected === bundle.retrievedRepos)
    const repositoryCoverage = {
      source: isEstimated ? 'rest' : 'graphql',
      totalOwnedPublicRepos, observedNonForkRepos,
      totalEligibleNonForkRepos: isEstimated ? (isComplete ? observedNonForkRepos : null) : bundle.totalRepoCount ?? null,
      retrievedRepos: bundle.retrievedRepos, retrievalCap, isComplete,
      isTruncated: !isComplete, paginationFailed: bundle.paginationFailed
    }

    const archivedRepos = repos.filter((r) => r.archived)
    const nonArchivedRepos = repos.filter((r) => !r.archived)
    const archivedCount = archivedRepos.length
    const archivedRepoStarsCount = archivedRepos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0)
    const nonArchivedRepoStarsCount = nonArchivedRepos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0)
    const totalStargazersCount = archivedRepoStarsCount + nonArchivedRepoStarsCount
    const forksCount = repos.reduce((sum, r) => sum + (r.forks_count || 0), 0)
    const followersCount = user.followers

    const activeCount = repoHealth.filter(repo => repo.status === 'active' || repo.status === 'watch').length
    const inactiveCount = repoHealth.filter(repo => repo.status === 'stale').length
    const unknownCount = repoHealth.filter(repo => repo.status === 'unknown').length

    const adoption = {
      snapshotType: 'current_point_in_time',
      repositoryCoverage,
      totalStargazersCount: { state: totalStargazersCount > 0 ? 'observed' : 'zero', value: totalStargazersCount },
      nonArchivedRepoStarsCount: { state: nonArchivedRepoStarsCount > 0 ? 'observed' : 'zero', value: nonArchivedRepoStarsCount },
      archivedRepoStarsCount: { state: archivedRepoStarsCount > 0 ? 'observed' : 'zero', value: archivedRepoStarsCount },
      forksCount: { state: forksCount > 0 ? 'observed' : 'zero', value: forksCount }
    }

    const reach = {
      snapshotType: 'current_point_in_time',
      followersCount: metric(followersCount)
    }

    const maintenance = {
      repositoryCoverage,
      observationWindowStart: utcWindow(now, 91).observationWindowStart,
      observationWindowEnd: now.toISOString(),
      observationWindowDays: 91,
      maxPushAgeDays: 90,
      activeCount: { state: activeCount > 0 ? 'observed' : 'zero', value: activeCount },
      inactiveCount: { state: inactiveCount > 0 ? 'observed' : 'zero', value: inactiveCount },
      archivedCount: { state: archivedCount > 0 ? 'observed' : 'zero', value: archivedCount },
      unknownCount: { state: unknownCount > 0 ? 'observed' : 'zero', value: unknownCount }
    }

    const activity = isEstimated ? feed.activity : {
      source: 'graphql_calendar',
      ...utcWindow(now, CALENDAR_DAYS),
      recordedContributionDaysCount: metric(activeDays, dataQuality.collectionState),
      contributionCurrentStreakDays: metric(currentStreak),
      contributionLongestStreakDays: metric(longestStreak),
      totalRecordedContributions: metric(totalContrib),
      pullRequestContributions: metric(bundle.contributions.totalPullRequestContributions),
      reviewContributions: metric(bundle.contributions.totalPullRequestReviewContributions),
      issueContributions: metric(bundle.contributions.totalIssueContributions),
      commitContributions: metric(bundle.contributions.totalCommitContributions),
      privateContributionsCount: includePrivate
        ? (hasRestrictedCount && rawRestricted > 0
            ? { state: 'observed', value: rawRestricted }
            : { state: 'ambiguous_zero', value: 0, note: 'Zero or hidden by private contributions profile setting' })
        : { state: 'unavailable', value: null, note: 'Private contributions unobserved without OAuth authorization' }
    }

    const intelligence = {
      schemaVersion: '3.2.0',
      collectedAt: now.toISOString(),
      activity,
      adoption,
      reach,
      maintenance,
      engagement
    }

    assertTelemetryIntegrity({ intelligence })

    return {
      user,
      repos: repoHealth,
      events: feed.events.map(event => ({
        id: event.id, type: event.type, created_at: event.created_at,
        repo: event.repo ? { name: event.repo.name } : undefined
      })),
      contributions: {
        days,
        total: totalContrib,
        activeDays,
        currentStreak, longestStreak,
        privateContributionCount
      },
      dataQuality,
      observationWindowDays,
      languages,
      languageCoverage,
      timing,
      intelligence,
      authenticated: Boolean(authToken),
      estimated: isEstimated,
      privateContributions: Boolean(includePrivate),
      privateContributionsStatus,
      api: {
        cached: false,
        cacheTtlSeconds: TTL / 1000,
        graphqlRemaining: bundle.graphqlRate?.remaining ?? null,
        graphqlReset: bundle.graphqlRate?.resetAt ?? null,
        restRemaining: bundle.restRate ?? null
      }
    }
  }
  // Private representations never enter the shared cache or the in-flight registry.
  if (subjectId) return produce(signal)
  const key = cacheKey(normalized, authToken ? 'verified' : 'estimated')
  return cachedDashboard(key, produce, result => cacheKey(normalized, result.estimated ? 'estimated' : 'verified'), signal)
}

/** Parses the granted scope string returned by GitHub into an array of lowercase scopes. */
function parseGrantedScopes(scopeHeader) {
  if (typeof scopeHeader !== 'string') return []
  return scopeHeader
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

function validGithubUser(user) {
  return Number.isSafeInteger(user?.id) && user.id > 0 &&
    typeof user.login === 'string' && GITHUB_USERNAME_REGEX.test(user.login)
}

function hasGithubIdentity(session) {
  return !session?.googleUser && validGithubUser(session?.githubUser) &&
    (validToken(session.githubAccessToken) ||
      (session.githubAccessToken === undefined && session.hasPrivateContributionsScope === false &&
        Array.isArray(session.githubScopes) && session.githubScopes.length === 0)) &&
    (session.githubTokenExpiresAt === undefined || session.githubTokenExpiresAt > Date.now()) &&
    (session.authExpiresAt === undefined || session.authExpiresAt > Date.now())
}

function hasGoogleIdentity(session) {
  const user = session?.googleUser
  return !session?.githubUser && !session?.githubAccessToken &&
    typeof user?.id === 'string' && Boolean(user.id.trim()) &&
    typeof user.login === 'string' && Boolean(user.login.trim()) &&
    (session.authExpiresAt === undefined || session.authExpiresAt > Date.now())
}

function isSelfUser(req, username) {
  const user = req.session?.githubUser
  return typeof user?.login === 'string' && typeof username === 'string' &&
    user.login.toLowerCase() === username.toLowerCase()
}

function userCanSeePrivate(req, username) {
  const session = req.session
  return hasGithubIdentity(session) && isSelfUser(req, username) &&
    session.hasPrivateContributionsScope === true &&
    Array.isArray(session.githubScopes) && session.githubScopes.includes('read:user') &&
    session.githubScopes.every(scope => scope === 'read:user')
}

function sessionToken(req, targetUsername = null) {
  return hasGithubIdentity(req.session) && req.session.githubAccessToken && isSelfUser(req, targetUsername)
    ? req.session.githubAccessToken : defaultToken
}

function isAuthenticated(req) {
  return hasGithubIdentity(req.session) || hasGoogleIdentity(req.session)
}

function expiredGithubIdentity() {
  return Object.assign(new Error('GITHUB_IDENTITY_EXPIRED'), { status: 401, identityExpired: true })
}

function destroySession(req, res) {
  if (req.session.oauthBrowser) {
    const now = Date.now()
    pruneTransactions(now)
    if (currentFlows.size < 4096 || currentFlows.has(req.session.oauthBrowser)) {
      currentFlows.set(req.session.oauthBrowser, { state: null, expires: now + oauthTtl * 1000 })
    }
  }
  req.session.destroy()
  const cookies = res.getHeader('Set-Cookie')
  const list = Array.isArray(cookies) ? cookies : [cookies]
  res.setHeader('Set-Cookie', list.map(cookie => cookie.startsWith('session=;')
    ? cookie.replace(/Max-Age=0/i, 'Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT')
    : cookie))
}

function rejectExpiredIdentity(req, res) {
  destroySession(req, res)
  clearOAuthCookie(res)
  return res.status(401).json({
    error: 'GitHub authentication expired. Please sign in again.', authError: true, sessionExpired: true
  })
}

// Revalidate the credential before every self read, including summary and comparison.
async function dashboardForRequest(req, username, signal = req.workSignal, now = new Date()) {
  if (!userCanSeePrivate(req, username)) return buildDashboard(username, defaultToken, null, signal, now)
  const token = sessionToken(req, username)
  const user = req.session.githubUser
  try {
    const { body, scopes } = await githubRest('/user', token, { signal })
    if (!validGithubUser(body) || body.id !== user.id || body.login.toLowerCase() !== username.toLowerCase() ||
        !scopes.includes('read:user') || scopes.some(scope => scope !== 'read:user')) {
      throw expiredGithubIdentity()
    }
    return await buildDashboard(username, token, user.id, signal, now)
  } catch (error) {
    if (error.status === 401 || (error.status === 403 && error.rate?.remaining !== '0')) {
      throw expiredGithubIdentity()
    }
    throw error
  }
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    authenticated: Boolean(defaultToken),
    summaryConfigured: true,
    summaryMode: 'deterministic',
    oauthConfigured: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    googleOauthConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
  })
})

app.get('/api/me', (req, res) => {
  const provider = hasGithubIdentity(req.session) ? 'github' : hasGoogleIdentity(req.session) ? 'google' : null
  const active = provider === 'github' ? req.session.githubUser : provider === 'google' ? req.session.googleUser : null
  const user = active ? { id: active.id, login: active.login, name: active.name, avatar_url: active.avatar_url } : null
  if (provider === 'google') user.email = active.email
  const hasPrivateContributionsScope = provider === 'github' && userCanSeePrivate(req, user.login)
  const expiresAt = user ? Math.min(req.session.authExpiresAt ?? Infinity, req.session.githubTokenExpiresAt ?? Infinity) : undefined
  res.json({ user, provider, hasPrivateContributionsScope, expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined })
})

app.get('/api/search-history', (_req, res) => {
  res.json({ enabled: false })
})
function cleanUsername(value) {
  if (typeof value !== 'string') return null
  const name = value.replace(/^@/, '').trim()
  return GITHUB_USERNAME_REGEX.test(name) ? name : null
}

function profileRoute(load, preflight = false) {
  return async (req, res) => {
    const body = req.body ?? {}
    if (Array.isArray(body) || Object.keys(body).some(field => !preflight || field !== 'username')) {
      return res.status(400).json({ error: 'Invalid request body.' })
    }
    const names = Object.values(preflight ? body : req.params).map(cleanUsername)
    if (names.includes(null)) return res.status(400).json({ error: 'Invalid GitHub username.' })
    try {
      const data = await withGuestQuota(req, names, remaining => load(req, names, remaining), {
        authenticated: isAuthenticated(req), preflight: preflight && names.length > 0
      })
      req.workSignal.throwIfAborted()
      return res.json(data)
    } catch (caught) {
      if (res.destroyed) return
      const error = req.workSignal.aborted ? req.workSignal.reason : caught
      if (error.identityExpired) return rejectExpiredIdentity(req, res)
      if (error.guestLimit) {
        return res.status(401).json({
          error: error.message, loginRequired: true, authError: true,
          allowed: false, authenticated: false, searchesRemaining: 0, remaining: 0, requiresLogin: true
        })
      }
      if (error.status === 404) return res.status(404).json({ error: 'GitHub user not found.' })
      if (error.status === 429) {
        const { reset, retryAfter } = error.rate || {}
        if (retryAfter) res.set('Retry-After', retryAfter)
        return res.status(429).json({
          error: error.daily ? 'The daily summary limit has been reached. Please try again tomorrow.'
            : 'GitHub is rate-limiting requests. Please wait and try again.',
          rateLimit: true, secondary: Boolean(error.secondary), reset: reset ?? null, retryAfter: retryAfter ?? null
        })
      }
      if (error.status === 504 || error.name === 'TimeoutError') {
        return res.status(504).json({ error: 'GitHub took too long to respond. Please try again.', timeout: true })
      }
      if (error.status === 503 && !error.rate) {
        return res.set('Retry-After', '1').status(503).json({ error: 'Service busy. Please try again shortly.' })
      }
      return res.status(502).json({ error: 'Could not reach GitHub right now. Please try again.' })
    }
  }
}

function only(method) {
  return (req, res, next) => {
    if (req.method === method) return next()
    return res.set('Allow', method).status(405).json({ error: 'Method not allowed.' })
  }
}

const dashboardPath = '/api/dashboard/:username'
const comparisonPath = '/api/compare/:left/:right'
const summaryPath = '/api/summary/:username'
const consumePath = '/api/search/consume'
app.all([dashboardPath, comparisonPath], only('GET'))
app.all([summaryPath, consumePath], only('POST'))
app.all('/api/meta/:username', (req, res, next) => {
  if (['GET', 'HEAD'].includes(req.method)) return next()
  return res.set('Allow', 'GET, HEAD').status(405).json({ error: 'Method not allowed.' })
})

app.post(consumePath, profileRoute((_req, _names, remaining) => ({
  allowed: true, authenticated: remaining === null, searchesRemaining: remaining, remaining
}), true))

app.get(dashboardPath, profileRoute((req, [username]) => dashboardForRequest(req, username)))

app.get('/api/meta/:username', (req, res) => {
  const username = cleanUsername(req.params.username)
  if (!username) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    return res.status(400).send('Invalid username')
  }
  const displayUser = username || 'Developer'
  const title = `Arsenic — @${displayUser}`
  const description = `GitHub developer intelligence, contribution patterns and repository health for @${displayUser} on Arsenic.`
  const url = `https://arsenic-rho.vercel.app/u/${encodeURIComponent(username)}`
  const image = 'https://arsenic-rho.vercel.app/assets/social-preview.png'

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#11110F" />
    <meta name="description" content="${description}" />

    <!-- Open Graph -->
    <meta property="og:type" content="profile" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${title}" />

    <!-- Twitter -->
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:url" content="${url}" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <meta name="twitter:image" content="${image}" />
    <meta name="twitter:image:alt" content="${title}" />

    <!-- Canonical -->
    <link rel="canonical" href="${url}" />

    <!-- Favicon -->
    <link rel="icon" href="/favicon.ico" sizes="any" />
    <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml" />

    <title>${title}</title>
    <meta http-equiv="refresh" content="0;url=/u/${encodeURIComponent(username)}" />
  </head>
  <body>
    <p>Viewing <a href="/u/${encodeURIComponent(username)}">${title}</a> on Arsenic.</p>
  </body>
</html>`

  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  return res.status(200).send(html)
})

app.get(comparisonPath, profileRoute(async (req, [left, right]) => {
  const controller = new AbortController()
  const signal = globalThis.AbortSignal.any([req.workSignal, controller.signal])
  try {
    const now = new Date()
    const [leftData, rightData] = await Promise.all([
      dashboardForRequest(req, left, signal, now),
      dashboardForRequest(req, right, signal, now)
    ])
    return { left: leftData, right: rightData }
  } finally {
    controller.abort()
  }
}))

app.post(summaryPath, summaryLimiter, profileRoute(async (req, [username]) => {
  const isPrivate = userCanSeePrivate(req, username)
  const key = cacheKey(username, defaultToken ? 'verified' : 'estimated')
  const cached = isPrivate ? null : summaryCache.get(key)
  if (cached) return { summary: cached.summary, model: 'deterministic-rules', cached: true }

  const generate = async signal => {
    const day = new Date().toISOString().slice(0, 10)
    if (daily.day !== day) daily = { day, count: 0 }
    const budget = daily
    if (budget.count >= SUMMARY_DAILY_CAP) throw Object.assign(new Error('Daily limit.'), { status: 429, daily: true })
    budget.count++
    try {
      const data = await dashboardForRequest(req, username, signal)
      signal.throwIfAborted()
      const summary = generateDeveloperSummary(data)
      if (!isPrivate) setSummaryCache(cacheKey(username, data.estimated ? 'estimated' : 'verified'), summary)
      return {
        summary, model: 'deterministic-rules', cached: false,
        ...(data.privateContributions ? { privateSubjectId: data.user.id } : {})
      }
    } catch (error) {
      budget.count--
      throw error
    }
  }
  return isPrivate ? generate(req.workSignal) : sharedWork(summaryInflight, key, generate, req.workSignal)
}))

/** Shared helper: safely append a Set-Cookie header. */
function appendSetCookie(res, cookieStr) {
  const existing = res.getHeader('set-cookie') || res.getHeader('Set-Cookie')
  if (!existing) {
    res.setHeader('Set-Cookie', cookieStr)
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr])
  } else {
    res.setHeader('Set-Cookie', [existing, cookieStr])
  }
}

/** Shared helper: set the short-lived signed oauth_state cookie. */
function setOAuthStateCookie(res, signedState) {
  const sameSiteValue = sessionOptions.cookieOptions.sameSite === 'none' ? 'None' : 'Lax'
  const cookieParts = [
    `oauth_state=${signedState}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${oauthTtl}`,
    `SameSite=${sameSiteValue}`,
    sessionOptions.cookieOptions.secure ? 'Secure' : ''
  ].filter(Boolean)
  appendSetCookie(res, cookieParts.join('; '))
}

/** Shared helper: safely resolve OAuth callback redirect URI between local and production. */
function resolveOAuthCallbackUri(req, provider) {
  const envUrl = provider === 'github' ? process.env.GITHUB_CALLBACK_URL : process.env.GOOGLE_CALLBACK_URL

  if (isProd) {
    return envUrl || `https://arsenic-rho.vercel.app/auth/${provider}/callback`
  }

  // In local development:
  // If explicitly configured with a local URL (e.g. 127.0.0.1 or localhost), honor it
  if (envUrl && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//.test(envUrl)) {
    return envUrl
  }

  // If pointing to production while running locally, warn and use local host
  if (envUrl && (envUrl.includes('vercel.app') || envUrl.startsWith('https://'))) {
    console.warn('OAUTH_DEVELOPMENT_CALLBACK_OVERRIDE', provider)
  }

  // Derive local host from Vite proxy or direct Express request
  let host = req?.headers?.['x-forwarded-host'] || req?.headers?.host || `127.0.0.1:${PORT}`
  // If client origin is on 127.0.0.1, align callback host to 127.0.0.1 to avoid cross-host cookie drops
  if (clientOrigins[0]?.includes('127.0.0.1') && host.includes('localhost')) {
    host = host.replace('localhost', '127.0.0.1')
  }
  const proto = req?.headers?.['x-forwarded-proto'] || (req?.protocol === 'https' ? 'https' : 'http')
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || !['http', 'https'].includes(proto)) {
    throw new Error('INVALID_DEVELOPMENT_CALLBACK')
  }
  return `${proto}://${host}/auth/${provider}/callback`
}

/** Shared helper: resolve the trusted frontend origin for redirects. */
function resolveFrontendOrigin(req) {
  let reqOrigin = req?.get?.('origin')
  if (!reqOrigin && req?.get?.('referer')) {
    try {
      reqOrigin = new URL(req.get('referer')).origin
    } catch {
      reqOrigin = null
    }
  }
  if (reqOrigin && clientOrigins.includes(reqOrigin)) {
    return reqOrigin.replace(/\/+$/, '')
  }
  return (clientOrigins[0] || 'http://127.0.0.1:5173').replace(/\/+$/, '')
}

/** Shared helper: resolve the destination URL on the trusted frontend origin. */
function resolvePostLoginRedirect(req, fallbackPath = '/dashboard') {
  const origin = resolveFrontendOrigin(req)
  const path = fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`
  return `${origin}${path}`
}

const oauthTtl = 600
const transactionOptions = { password: sessionSecret, ttl: oauthTtl }
// One-use protection within this process. Providers enforce single-use codes across instances.
const consumedStates = new Map()
const currentFlows = new Map()

function pruneTransactions(now) {
  for (const [key, until] of consumedStates) if (until <= now) consumedStates.delete(key)
  for (const [key, entry] of currentFlows) if (entry.expires <= now) currentFlows.delete(key)
}

function clearOAuthCookie(res) {
  const { secure, sameSite } = sessionOptions.cookieOptions
  const expired = 'oauth_state=; Path=/; HttpOnly; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  appendSetCookie(res, expired + '; SameSite=' + (sameSite === 'lax' ? 'Lax' : 'None') + (secure ? '; Secure' : ''))
}

async function persistOAuthState(req, res, state, provider, redirectUri, frontendOrigin) {
  const now = Date.now()
  pruneTransactions(now)
  const browser = req.session.oauthBrowser || crypto.randomUUID()
  const transaction = {
    state, provider, redirectUri, frontendOrigin, browser, issuedAt: now,
    verifier: crypto.randomBytes(32).toString('base64url'),
    nonce: crypto.randomBytes(24).toString('hex')
  }
  const sealed = await sealData(transaction, transactionOptions)
  if (currentFlows.size >= 4096 && !currentFlows.has(browser)) throw busy()
  currentFlows.set(browser, { state, expires: now + oauthTtl * 1000 })
  req.session.oauthBrowser = browser
  req.session.oauthState = sealed
  await req.session.save()
  setOAuthStateCookie(res, sealed)
  return transaction
}

async function consumeOAuthState(req, res, returnedState, provider) {
  const cookie = req.headers?.cookie?.match(/(?:^|;\s*)oauth_state=([^;]*)/)
  const mirror = req.session?.oauthState
  if (typeof returnedState !== 'string' || !/^[a-f0-9]{48}$/.test(returnedState)) return { ok: false }
  if (cookie && mirror && cookie[1] !== mirror) return { ok: false }
  const seal = cookie ? cookie[1] : mirror
  if (!seal || typeof seal !== 'string' || seal.length > 4096) return { ok: false }

  let flow
  try {
    flow = await unsealData(seal, transactionOptions)
  } catch {
    return { ok: false }
  }
  const now = Date.now()
  const expires = flow.issuedAt + oauthTtl * 1000
  if (flow.state !== returnedState || flow.provider !== provider ||
      !Number.isSafeInteger(flow.issuedAt) || flow.issuedAt > now || expires <= now ||
      !flow.browser || !flow.verifier || !flow.nonce ||
      (req.session?.oauthBrowser && req.session.oauthBrowser !== flow.browser)) {
    return { ok: false }
  }
  pruneTransactions(now)
  const latest = currentFlows.get(flow.browser)
  if (consumedStates.size >= 4096 || consumedStates.has(returnedState) || (latest && latest.state !== returnedState)) return { ok: false }
  consumedStates.set(returnedState, expires)
  clearOAuthCookie(res)
  if (mirror) {
    delete req.session.oauthState
    await req.session.save()
  }
  return { ...flow, ok: true }
}

function oauthConfig(provider) {
  const github = provider === 'github'
  return {
    name: github ? 'GitHub' : 'Google',
    clientId: github ? process.env.GITHUB_CLIENT_ID : process.env.GOOGLE_CLIENT_ID,
    clientSecret: github ? process.env.GITHUB_CLIENT_SECRET : process.env.GOOGLE_CLIENT_SECRET
  }
}

async function beginOAuth(req, res, provider) {
  const { name, clientId, clientSecret } = oauthConfig(provider)
  if (!clientId || !clientSecret) return res.status(501).send(name + ' OAuth is not configured.')
  try {
    const redirectUri = resolveOAuthCallbackUri(req, provider)
    const frontendOrigin = resolveFrontendOrigin(req)
    const state = crypto.randomBytes(24).toString('hex')
    const flow = await persistOAuthState(req, res, state, provider, redirectUri, frontendOrigin)
    const challenge = crypto.createHash('sha256').update(flow.verifier).digest('base64url')
    const params = new URLSearchParams({
      client_id: clientId, redirect_uri: redirectUri, state,
      code_challenge: challenge, code_challenge_method: 'S256'
    })
    if (provider === 'github') {
      const github = { scope: 'read:user' }
      params.set('scope', github.scope)
      return res.redirect('https://github.com/login/oauth/authorize?' + params)
    }
    params.set('scope', 'openid email profile')
    params.set('response_type', 'code')
    params.set('nonce', flow.nonce)
    params.set('access_type', 'online')
    params.set('prompt', 'select_account')
    return res.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + params)
  } catch (error) {
    if (error.status === 503) return res.set('Retry-After', '1').status(503).send('Sign-in temporarily busy.')
    console.error('OAUTH_INITIATION_FAILED')
    return res.status(502).send(name + ' sign-in failed.')
  }
}

async function oauthJson(url, options) {
  const { body } = await requestJson(url, options).catch(() => {
    throw new Error('OAUTH_RESPONSE_REJECTED')
  })
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.error) {
    throw new Error('OAUTH_RESPONSE_INVALID')
  }
  return body
}

function validToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._~+/-]+=*$/.test(value) && value.length <= 2048
}

function avatar(value, host) {
  if (typeof value !== 'string' || !value) return '/assets/arsenic-mark.svg'
  const url = new URL(value)
  if (url.origin !== 'https://' + host || url.username || url.password) throw new Error('INVALID_AVATAR')
  return url.href
}

async function githubIdentity(params) {
  const token = await oauthJson('https://github.com/login/oauth/access_token', {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  })
  if (!validToken(token.access_token) ||
      (token.token_type !== undefined && String(token.token_type).toLowerCase() !== 'bearer') ||
      (token.scope !== undefined && typeof token.scope !== 'string')) throw new Error('INVALID_GITHUB_TOKEN')
  const scopes = parseGrantedScopes(token.scope)
  if (scopes.some(scope => scope !== 'read:user' && scope !== 'public_repo') ||
      (scopes.includes('read:user') && scopes.includes('public_repo'))) {
    throw new Error('UNEXPECTED_GITHUB_SCOPE')
  }
  const user = await oauthJson('https://api.github.com/user', { headers: headersFor(token.access_token) })
  if (!validGithubUser(user) || (user.name != null && typeof user.name !== 'string') ||
      (user.avatar_url != null && typeof user.avatar_url !== 'string')) throw new Error('INVALID_GITHUB_PROFILE')
  const identity = {
    githubUser: {
      id: user.id, login: user.login, name: user.name || null,
      avatar_url: avatar(user.avatar_url, 'avatars.githubusercontent.com')
    },
    hasPrivateContributionsScope: scopes.includes('read:user'),
    githubScopes: scopes.includes('read:user') ? scopes : []
  }
  // A limited login may identify the user, but only a read:user grant retains a token.
  if (identity.hasPrivateContributionsScope) identity.githubAccessToken = token.access_token
  if (token.expires_in !== undefined) {
    const expiresAt = Date.now() + token.expires_in * 1000
    if (!Number.isSafeInteger(token.expires_in) || token.expires_in <= 0 || !Number.isSafeInteger(expiresAt)) {
      throw new Error('INVALID_TOKEN_EXPIRY')
    }
    if (identity.hasPrivateContributionsScope) identity.githubTokenExpiresAt = expiresAt
  }
  return identity
}

let googleJWKS
async function googleIdentity(params, nonce) {
  const token = await oauthJson('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, grant_type: 'authorization_code' }).toString()
  })
  if (typeof token.id_token !== 'string' || !token.id_token) throw new Error('GOOGLE_TOKEN_MISSING')
  googleJWKS ??= createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {
    timeoutDuration: GITHUB_REQUEST_TIMEOUT_MS
  })
  const { payload } = await jwtVerify(token.id_token, googleJWKS, {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience: params.client_id, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub', 'nonce'],
    maxTokenAge: '10m'
  })
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 255 ||
      payload.nonce !== nonce || (payload.azp !== undefined && payload.azp !== params.client_id) ||
      (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== params.client_id)) {
    throw new Error('GOOGLE_CLAIMS_INVALID')
  }
  const email = typeof payload.email === 'string' && payload.email_verified !== false ? payload.email : null
  return {
    googleUser: {
      id: payload.sub, email, login: email || 'google:' + payload.sub,
      name: typeof payload.name === 'string' ? payload.name : email?.split('@')[0] || 'Google User',
      avatar_url: avatar(payload.picture, 'lh3.googleusercontent.com')
    }
  }
}

async function finishOAuth(req, res, provider) {
  const { name, clientId, clientSecret } = oauthConfig(provider)
  const { code, state, error } = req.query
  try {
    const flow = await consumeOAuthState(req, res, state, provider)
    if (!flow.ok || flow.redirectUri !== resolveOAuthCallbackUri(req, provider)) {
      return res.status(400).send('Invalid OAuth state.')
    }
    if (error === 'access_denied' && code === undefined) {
      return res.redirect(flow.frontendOrigin + '/register?auth_error=' + provider + '_denied')
    }
    if (error !== undefined || typeof code !== 'string' || !code.trim() || code.length > 2048 || !/^[!-~]+$/.test(code)) {
      return res.status(400).send('Missing authorization code.')
    }
    if (!clientId || !clientSecret) return res.status(501).send(name + ' OAuth is not configured.')
    const params = {
      code, client_id: clientId, client_secret: clientSecret,
      redirect_uri: flow.redirectUri, code_verifier: flow.verifier
    }
    const identity = provider === 'github' ? await githubIdentity(params) : await googleIdentity(params, flow.nonce)
    const latest = currentFlows.get(flow.browser)
    if (latest && latest.state !== state) {
      // The browser has moved on. Do not overwrite the newer flow or identity.
      res.removeHeader('Set-Cookie')
      return res.status(400).send('Invalid OAuth state.')
    }
    if (Date.now() >= flow.issuedAt + oauthTtl * 1000) return res.status(400).send('Invalid OAuth state.')

    // Build the complete identity first. A failed save must leave only the prior identity.
    const prior = { ...req.session }
    for (const key of Object.keys(req.session)) delete req.session[key]
    Object.assign(req.session, identity, {
      authExpiresAt: Date.now() + sessionOptions.ttl * 1000,
      oauthBrowser: flow.browser
    })
    try {
      await req.session.save()
    } catch {
      for (const key of Object.keys(req.session)) delete req.session[key]
      Object.assign(req.session, prior)
      throw new Error('SESSION_SAVE_FAILED')
    }
    return res.redirect(flow.frontendOrigin + '/dashboard')
  } catch (err) {
    console.error('OAUTH_CALLBACK_FAILED', provider)
    if (provider === 'google' && ['GOOGLE_TOKEN_MISSING', 'OAUTH_RESPONSE_REJECTED'].includes(err.message)) {
      return res.status(502).send('Google OAuth token exchange failed.')
    }
    return res.status(502).send(name + ' sign-in failed.')
  }
}

for (const provider of ['github', 'google']) {
  app.get('/auth/' + provider, (req, res) => beginOAuth(req, res, provider))
  app.get('/auth/' + provider + '/callback', (req, res) => finishOAuth(req, res, provider))
}

app.post(['/auth/logout', '/api/auth/logout'], verifySameOriginOrAllowed, (req, res) => {
  try {
    destroySession(req, res)
    clearOAuthCookie(res)
    res.json({ ok: true })
  } catch {
    console.error('LOGOUT_FAILED')
    res.status(500).json({ ok: false, error: 'Logout failed.' })
  }
})

const distPath = path.resolve(__dirname, '../client/dist')
const sourceIndexPath = path.resolve(__dirname, '../client/index.html')
const distIndexPath = path.join(distPath, 'index.html')
const spaIndexPath = fs.existsSync(distIndexPath) ? distIndexPath : sourceIndexPath
let spaIndexTemplate = null
try {
  spaIndexTemplate = fs.readFileSync(spaIndexPath, 'utf-8')
} catch {
  spaIndexTemplate = null
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

// Local development serves the built frontend from Express. On Vercel, the
// frontend is served by Vercel and this Express app is exposed as a function.
if (process.env.VERCEL !== '1') {
  app.use(express.static(distPath))
  // Match the raw path so malformed profile escapes reach the SPA recovery view.
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return next()
    if (!spaIndexTemplate) return next()
    const match = req.path.match(/^\/u\/([^/]+)\/*$/)
    if (match) {
      let rawUser = ''
      try {
        rawUser = decodeURIComponent(match[1]).replace(/^@/, '').trim()
      } catch {
        rawUser = ''
      }
      if (/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(rawUser)) {
        const username = rawUser
        const title = `Arsenic — @${username}`
        const desc = `GitHub developer intelligence, contribution patterns and repository health for @${username} on Arsenic.`
        const url = `https://arsenic-rho.vercel.app/u/${encodeURIComponent(username)}`
        const safeTitle = escapeHtml(title)
        const safeDesc = escapeHtml(desc)
        const safeUrl = escapeHtml(url)
        const content = spaIndexTemplate
          .replace(/<title>[^<]*<\/title>/, `<title>${safeTitle}</title>`)
          .replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${safeTitle}" />`)
          .replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${safeDesc}" />`)
          .replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${safeUrl}" />`)
          .replace(/<meta property="og:type" content="[^"]*" \/>/, `<meta property="og:type" content="profile" />`)
          .replace(/<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${safeTitle}" />`)
          .replace(/<meta name="twitter:description" content="[^"]*" \/>/, `<meta name="twitter:description" content="${safeDesc}" />`)
          .replace(/<meta name="twitter:url" content="[^"]*" \/>/, `<meta name="twitter:url" content="${safeUrl}" />`)
          .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${safeUrl}" />`)
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        return res.send(content)
      }
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.send(spaIndexTemplate)
  })
}

app.use((err, _req, res, _next) => {
  if (res.headersSent) return _next(err)
  if (err.message === 'Origin not allowed by CORS') return res.status(403).json({ error: 'Origin not allowed by CORS' })
  if (err.status === 413) return res.status(413).json({ error: 'Request body too large.' })
  if (err.status === 415) return res.status(415).json({ error: 'Unsupported request encoding.' })
  if (err instanceof URIError || err.status === 400) return res.status(400).json({ error: 'Malformed request.' })
  res.status(500).json({ error: 'Unexpected server error.' })
})

export {
  calculateStreaks,
  flattenCalendar,
  isValidGitHubUsername,
  GITHUB_USERNAME_REGEX,
  fallbackSessionSecret,
  isPlaceholderSecret,
  resolveSessionSecret,
  setOAuthStateCookie,
  consumeOAuthState,
  persistOAuthState,
  resolveOAuthCallbackUri,
  resolveFrontendOrigin,
  resolvePostLoginRedirect,
  sessionToken,
  userCanSeePrivate,
  parseGrantedScopes,
  isSelfUser,
  cacheKey,
  cachedDashboard,
  cache,
  inflight,
  summaryCache,
  setSummaryCache,
  contributionsFromEvents,
  buildDashboard,
  validateMetricValue,
  assertTelemetryIntegrity,
  compareMetric,
  METRIC_REGISTRY
}
export default app

if (process.env.VERCEL !== '1' && process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`Arsenic API running at http://localhost:${PORT}`)
    console.log(defaultToken ? 'GitHub authentication: ENABLED' : 'GitHub authentication: DISABLED — public API rate limit applies')
    console.log('Developer summary: ENABLED (deterministic, no external AI key required)')
    console.log(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET ? 'GitHub OAuth: ENABLED' : 'GitHub OAuth: DISABLED')
  })
}
