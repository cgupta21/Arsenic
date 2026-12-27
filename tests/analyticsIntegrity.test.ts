import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { calendarDays, DAY, timingPeaks, utcWindow, weeklyBins } from '../shared/observations'
import { compareMetric } from '../shared/intelligence'
import { extractSummaryMetrics, generateDeveloperSummary } from '../shared/summary'
// @ts-expect-error JavaScript server module
import { buildDashboard, cache, calculateStreaks } from '../server/index.js'
// @ts-expect-error JavaScript server module
import { publicObservations, repositoryHealth, sampleTiming, languageDistribution } from '../server/analytics.js'

const now = new Date('2024-03-01T12:00:00Z')
const ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString()
const date = (days: number) => ago(days).slice(0, 10)
const event = (type: string, days = 0, payload = {}) => ({ type, created_at: ago(days), payload })
const commit = (stamp: string) => ({ commit: { author: { date: stamp } } })
const repository = (index: number) => ({ name: 'repo' + index, id: index, language: 'Rust', pushed_at: ago(2) })

beforeEach(() => { cache.clear() })
afterEach(() => { vi.restoreAllMocks(); cache.clear() })

function graphFixture(total = 0, events: object[] | null = [], failedPage = false) {
  const days = calendarDays([], date(0)).map((day, i) => ({ date: day.date, contributionCount: i === 0 ? 208 : 0 }))
  const calls: { from: string; to: string; cursor: string | null }[] = []
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).endsWith('/graphql')) {
      const { variables } = JSON.parse(String(init?.body))
      calls.push(variables)
      if (failedPage && calls.length > 1) return new Response(null, { status: 500 })
      const offset = (calls.length - 1) * 100
      const nodes = Array.from({ length: Math.min(100, total - offset) }, (_, i) => ({
        id: offset + i, name: 'repo' + (offset + i), isFork: false, isPrivate: false,
        languages: { totalSize: 1000, edges: [
          { node: { name: 'Rust' }, size: 800 }, { node: { name: 'Go' }, size: 100 }
        ] }
      }))
      return Response.json({ data: { user: {
        login: variables.login, repositories: { totalCount: total, nodes, pageInfo: {
          hasNextPage: total > offset + 100, endCursor: String(offset + 100)
        } },
        ownedPublicRepositories: { totalCount: total + 2 },
        contributionsCollection: {
          totalPullRequestContributions: 208, totalIssueContributions: 0,
          contributionCalendar: { totalContributions: 208, weeks: [{ contributionDays: days }] }
        }
      } } })
    }
    if (String(url).includes('/events/public')) return events ? Response.json(events) : new Response(null, { status: 503 })
    throw new Error('Unexpected upstream')
  })
  return { fetch, calls }
}

function restFixture(total: number, events: object[] = [], failedPage = false) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    const path = String(url)
    if (path.includes('/commits?')) return Response.json([])
    if (path.includes('page=2') && failedPage) return new Response(null, { status: 500 })
    if (path.includes('/events/public')) return Response.json(events.slice(...(path.includes('page=2') ? [100, 200] : [0, 100])))
    if (path.includes('/repos?')) {
      const offset = path.includes('page=2') ? 100 : 0
      return Response.json(Array.from({ length: Math.min(100, total - offset) }, (_, i) => ({
        ...repository(i + offset), fork: i + offset === 0, language: i + offset === 1 ? null : i + offset === 2 ? 'Go' : 'Rust'
      })))
    }
    return Response.json({ login: 'alice', public_repos: total })
  })
}

const dashboard = (token = '') => buildDashboard('alice', token, null, undefined, now)

describe('ARS-AUD-027 and 029 – provenance and comparison', () => {
  it('keeps 208 annual PR contributions separate from one public issue comment', async () => {
    const { calls } = graphFixture(0, [event('IssueCommentEvent')])
    const data = await dashboard('fixture')
    expect(calls[0]).toMatchObject({ from: '2023-03-03T00:00:00.000Z', to: now.toISOString() })
    expect(data.intelligence.activity).toMatchObject({
      source: 'graphql_calendar', observationWindowDays: 365, pullRequestContributions: { value: 208 }
    })
    expect(data.intelligence.engagement).toMatchObject({
      source: 'rest_event_stream', observationWindowDays: 30, collectionState: 'incomplete',
      issueCommentEventActionsCount: { value: 1, state: 'partial' },
      pullRequestEventActionsCount: { value: null, state: 'unknown' }
    })
    expect(data.contributions.total).toBe(208)
    expect(data.contributions.activeDays).toBe(1)
    expect(generateDeveloperSummary(data)).toContain('208 calendar contributions')
    expect(compareMetric(data, data, 'rest_pr_event_actions').eligible).toBe(false)
  })

  it('preserves the calendar when the public feed fails', async () => {
    graphFixture(0, null)
    const data = await dashboard('fixture')
    expect(data.intelligence.engagement.collectionState).toBe('unavailable')
    expect(data.intelligence.engagement.issueCommentEventActionsCount.value).toBeNull()
    expect(data.contributions.total).toBe(208)
    expect(extractSummaryMetrics(data).contributions.total).toBe(208)
  })

  it('checks engagement windows independently and locks mixed visibility', async () => {
    graphFixture(0, [event('PullRequestEvent'), event('WatchEvent', 30)])
    const data = await dashboard('fixture')
    const changed = structuredClone(data)
    expect(compareMetric(data, changed, 'rest_pr_event_actions').eligible).toBe(true)
    changed.intelligence.engagement.observationWindowEnd = ago(1)
    expect(compareMetric(data, changed, 'rest_pr_event_actions').eligible).toBe(false)
    expect(compareMetric(data, changed, 'graphql_total_recorded_contributions').eligible).toBe(true)
    changed.privateContributions = true
    expect(compareMetric(data, changed, 'graphql_total_recorded_contributions').eligible).toBe(false)
  })
})

describe('ARS-AUD-028 – missing and incomplete observations', () => {
  it.each([0, 1, 99, 100, 200])('preserves unknown dates for %i watch events', count => {
    const result = publicObservations(Array.from({ length: count }, () => event('WatchEvent')), now)
    expect(result.dataQuality.observedDaysCount).toBe(0)
    expect(result.dataQuality.isTruncated).toBe(true)
    expect(result.days.every((day: { isObserved: boolean }) => !day.isObserved)).toBe(true)
    expect(result.total).toBeNull()
    expect(result.activity.totalObservedPublicEvents.value).toBe(count || null)
    expect(result.activity.observedPublicEventDaysCount.value).toBe(count ? 1 : null)
    expect(result.activity.collectionState).toBe(count >= 100 ? 'limit_reached' : 'incomplete')
  })

  it('counts only eligible actions, deduplicates IDs and honors the UTC boundary', () => {
    const push = { ...event('PushEvent', 0, { distinct_size: 2, size: 5 }), id: 'push' }
    const result = publicObservations([
      push, push, event('PullRequestEvent', 1, { action: 'opened' }), event('IssuesEvent', 2, { action: 'closed' }),
      event('PullRequestReviewEvent', 3, { action: 'submitted' }), event('IssueCommentEvent'),
      event('WatchEvent'), event('ForkEvent'), event('PushEvent', 30, { size: 8 }),
      event('PushEvent', -1, { size: 9 }), { type: 'PushEvent' },
      { ...event('IssuesEvent', 0, { action: 'opened' }), created_at: '2024-02-01T00:00:00Z' }
    ], now)
    expect(result.total).toBe(5)
    expect(result.dataQuality.observedDaysCount).toBe(4)
    expect(result.activity.collectionState).toBe('incomplete')
    expect(result.engagement.issueCommentEventActionsCount.value).toBe(1)
    expect(result.engagement.issueEventActionsCount.value).toBe(2)
  })

  it('retains first-page evidence after a second-page failure', async () => {
    restFixture(1, Array.from({ length: 100 }, () => event('PushEvent', 1, { size: 1 })), true)
    const data = await dashboard()
    expect(data.intelligence.engagement.collectionState).toBe('incomplete')
    expect(data.intelligence.activity.totalObservedPublicEvents.value).toBe(100)
    expect(data.contributions.total).toBe(100)
    expect(data.contributions.currentStreak).toBeNull()
    expect(data.dataQuality.observedDaysCount).toBe(1)
  })
})

describe('ARS-AUD-030 – independent commit peaks', () => {
  it.each([0, 9, 10, 24])('counts %i valid commits, ignoring invalid dates and missing pages', count => {
    const timing = sampleTiming([
      [...Array.from({ length: count }, () => commit('2024-02-29T21:00:00Z')), commit('2024-02-30T00:00:00Z'), commit('invalid')],
      null
    ], now)
    expect(timing.commitsSampled).toBe(count)
    expect(timing.partial).toBe(true)
    expect(timing.hours[21]).toBe(count)
    expect(timing.weekdays[4]).toBe(count)
    const peak = count >= 10 ? { hour: 21, weekday: 'Thursday', sampled: count } : null
    expect(timingPeaks(timing)).toEqual(peak)
    expect(extractSummaryMetrics({ timing }).timing).toEqual(peak)
  })

  it('handles tied hours and UTC day changes independently', () => {
    const dates = Array.from({ length: 5 }, () => [commit('2024-03-01T00:00:00Z'), commit('2024-02-29T20:00:00-05:00')]).flat()
    const timing = sampleTiming([dates], now)
    expect(timingPeaks(timing)).toEqual({ hour: null, weekday: 'Friday', sampled: 10 })
    expect(generateDeveloperSummary({ timing })).not.toContain('00:00 UTC')
    expect(timingPeaks({ ...timing, weekdays: Array(7).fill(0) })).toBeNull()
  })
})

describe('ARS-AUD-031 – repository budgets and units', () => {
  it('caps GraphQL at 300 eligible repositories and includes omitted language bytes', async () => {
    const { calls } = graphFixture(301)
    const data = await dashboard('fixture')
    expect(calls).toHaveLength(3)
    expect(data.intelligence.adoption.repositoryCoverage).toMatchObject({
      retrievalCap: 300, retrievedRepos: 300, totalOwnedPublicRepos: 303,
      totalEligibleNonForkRepos: 301, isComplete: false
    })
    expect(data.languageCoverage).toMatchObject({ unit: 'bytes', denominator: 300000, omittedPct: 10 })
    expect(data.languages[0]).toMatchObject({ name: 'Rust', pct: 80 })
    expect(extractSummaryMetrics(data).language?.pct).toBe(80)
    expect(compareMetric(data, data, 'repo_total_stars').eligible).toBe(false)
  })

  it('caps REST before fork filtering and preserves unknown primary languages', async () => {
    restFixture(201)
    const data = await dashboard()
    expect(data.intelligence.adoption.repositoryCoverage).toMatchObject({
      retrievalCap: 200, retrievedRepos: 200, observedNonForkRepos: 199,
      totalEligibleNonForkRepos: null, isComplete: false
    })
    expect(data.languageCoverage).toMatchObject({ unit: 'repositories', denominator: 199, unknownRepositories: 1 })
    expect(data.languages[0].size).toBe(197)
  })

  it.each([true, false])('reports failed pagination for GraphQL=%s', async graph => {
    if (graph) graphFixture(201, [], true)
    else restFixture(201, [], true)
    const data = await dashboard(graph ? 'fixture' : '')
    expect(data.intelligence.adoption.repositoryCoverage).toMatchObject({
      retrievedRepos: 100, paginationFailed: true, isComplete: false
    })
  })

  it('keeps the omitted tail when more than ten languages contribute bytes', () => {
    const edges = Array.from({ length: 10 }, (_, index) => ({ node: { name: 'lang' + index }, size: 10 }))
    const result = languageDistribution([{ languages: { edges, totalSize: 125 } }], false)
    expect(result.languages).toHaveLength(8)
    expect(result.languageCoverage).toMatchObject({ denominator: 125, omitted: 45, omittedPct: 36 })
    expect(result.languages[0].pct).toBe(8)
  })

  it('uses repository units on a token-backed REST fallback', async () => {
    const fetch = restFixture(3)
    fetch.mockResolvedValueOnce(new Response(null, { status: 500 }))
    const data = await dashboard('fixture')
    expect(data).toMatchObject({ authenticated: true, estimated: true, languageCoverage: { unit: 'repositories' } })
    expect(data.languages[0].pct).toBe(50)
  })
})

describe('ARS-AUD-032 – maintenance and issue denominator', () => {
  it.each([[0, 'active'], [30, 'active'], [31, 'watch'], [90, 'watch'], [91, 'stale']] as const)(
    'uses UTC age %i for %s', (age, status) => {
      const result = repositoryHealth({ pushed_at: ago(age), open_issues_count: 3, stargazers_count: 0, forks_count: 0 }, now)
      expect(result).toMatchObject({ daysSince: age, status, issueRatio: 300 })
    }
  )

  it('keeps unknown pushes out of the active count and gives archives precedence', () => {
    for (const pushed_at of [null, 'invalid', ago(-1)]) {
      const repo = { pushed_at, updated_at: ago(0), open_issues_count: 0, stargazers_count: 0, forks_count: 0 }
      expect(repositoryHealth(repo, now)).toMatchObject({ daysSince: null, status: 'unknown', issueRatio: 0 })
      expect(repositoryHealth({ ...repo, archived: true }, now).status).toBe('archived')
    }
  })
})

describe('ARS-AUD-033 – UTC alignment', () => {
  it.each(['2024-03-01', '2025-03-01'])('anchors 365 UTC dates ending on %s', end => {
    const window = utcWindow(new Date(end + 'T23:59:00Z'), 365)
    const days = calendarDays([], end)
    expect(days[0].date).toBe(window.observationWindowStart.slice(0, 10))
    expect(days[days.length - 1].date).toBe(end)
    expect(days.filter(day => day.date.endsWith('02-29'))).toHaveLength(end.startsWith('2024') ? 1 : 0)
  })

  it('deduplicates dates, ignores future values and preserves empty weeks', () => {
    const days = calendarDays([
      { date: date(0), contributionCount: 3 }, { date: date(0), contributionCount: 3 },
      { date: date(1), contributionCount: 2 }, { date: date(-1), contributionCount: 55 }
    ], date(0), 14)
    expect(calculateStreaks(days, now)).toEqual({ current: 2, longest: 2 })
    expect(weeklyBins(days)).toEqual([
      { week: 'Feb 17 *', activity: null, observedDays: 0, partial: true },
      { week: 'Feb 24 *', activity: 5, observedDays: 2, partial: true }
    ])
  })
})
