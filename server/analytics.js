import { CALENDAR_DAYS, EVENT_DAYS, DAY, calendarDays, timestamp, utcWindow } from '../shared/observations.js'

export function metric(value, state = 'complete') {
  if (state === 'unavailable') return { state, value: null, note: 'Public event feed unavailable' }
  if (!Number.isSafeInteger(value) || value < 0 || (value === 0 && state !== 'complete')) {
    return { state: 'unknown', value: null, note: 'Insufficient observations' }
  }
  if (state !== 'complete') return { state: 'partial', value, isLowerBound: true, note: 'Partial observations' }
  return { state: value ? 'observed' : 'zero', value }
}

function contributionWeight(event) {
  const payload = event.payload || {}
  if (event.type === 'PushEvent') {
    const count = payload.distinct_size ?? payload.size ?? payload.commits?.length
    return Number.isSafeInteger(count) && count > 0 ? count : 0
  }
  if (event.type === 'PullRequestEvent' || event.type === 'IssuesEvent') return payload.action === 'opened' ? 1 : 0
  if (event.type === 'PullRequestReviewEvent') return payload.action === 'submitted' ? 1 : 0
  return 0
}

export function publicObservations(events, now, pageState) {
  const window = utcWindow(now, EVENT_DAYS)
  const start = Date.parse(window.observationWindowStart)
  const unavailable = !Array.isArray(events)
  const input = unavailable ? [] : events
  const valid = []
  const eventDates = new Set()
  const counts = new Map()
  const ids = new Set()
  let invalid = false
  let boundary = false
  const actions = { PullRequestEvent: 0, IssuesEvent: 0, PullRequestReviewEvent: 0, IssueCommentEvent: 0 }
  for (const event of input) {
    if (event?.public === false || (event?.id && ids.has(event.id))) continue
    const time = timestamp(event?.created_at)
    if (!Number.isFinite(time) || time > now.getTime() || typeof event.type !== 'string') {
      invalid = true
      continue
    }
    if (time < start) {
      boundary = true
      continue
    }
    if (event.id) ids.add(event.id)
    const date = new Date(time).toISOString().slice(0, 10)
    valid.push(event)
    eventDates.add(date)
    if (Object.hasOwn(actions, event.type)) actions[event.type]++
    const weight = contributionWeight(event)
    if (weight) counts.set(date, (counts.get(date) || 0) + weight)
  }
  const capped = pageState === 'limit_reached' || (!pageState && input.length >= 100)
  const state = unavailable ? 'unavailable'
    : invalid || pageState === 'incomplete' ? 'incomplete'
    : boundary && valid.length ? 'complete'
    : capped ? 'limit_reached' : 'incomplete'
  const count = value => metric(value, state)
  const feed = { ...window, source: 'rest_event_stream', collectionState: state, retrievedEventsCount: valid.length }
  const dates = [...eventDates].sort()
  let longest = 0
  let run = 0
  dates.forEach((date, index) => {
    run = Date.parse(date) - Date.parse(dates[index - 1]) === DAY ? run + 1 : 1
    longest = Math.max(longest, run)
  })
  const activity = {
    ...feed,
    observedPublicEventDaysCount: count(dates.length),
    observedPublicEventDateStreakDays: count(longest),
    totalObservedPublicEvents: count(valid.length)
  }
  const engagement = {
    ...feed,
    pullRequestEventActionsCount: count(actions.PullRequestEvent),
    pullRequestReviewEventActionsCount: count(actions.PullRequestReviewEvent),
    issueEventActionsCount: count(actions.IssuesEvent),
    issueCommentEventActionsCount: count(actions.IssueCommentEvent)
  }
  const observed = [...counts].map(([date, contributionCount]) => ({ date, contributionCount }))
  const days = calendarDays(observed, window.observationWindowEnd.slice(0, 10))
  const total = counts.size ? [...counts.values()].reduce((sum, value) => sum + value, 0) : null
  const dataQuality = {
    ...window, source: 'rest_event_stream', collectionState: state,
    isEstimated: true, isTruncated: state !== 'complete' || counts.size < EVENT_DAYS, eventsUnavailable: unavailable,
    oldestEventDate: dates[0] ?? null, eventCount: valid.length, observedDaysCount: counts.size
  }
  return { activity, engagement, events: valid, dataQuality, days, total }
}

export function contributionsFromEvents(events = [], options = {}) {
  const { dataQuality, days, total, engagement } = publicObservations(
    options.eventsUnavailable ? null : events, options.now || new Date(), options.collectionState
  )
  return {
    contributionCalendar: { totalContributions: total, weeks: [{ contributionDays: days }] },
    totalPullRequestContributions: engagement.pullRequestEventActionsCount.value,
    totalIssueContributions: engagement.issueEventActionsCount.value,
    totalPullRequestReviewContributions: engagement.pullRequestReviewEventActionsCount.value,
    restrictedContributionsCount: 0,
    dataQuality
  }
}

export function calendarObservations(collection, now) {
  const window = utcWindow(now, CALENDAR_DAYS)
  const calendar = collection.contributionCalendar
  const input = calendar.weeks.flatMap(week => week?.contributionDays || [])
  const days = calendarDays(input, window.observationWindowEnd.slice(0, 10))
  const observedDaysCount = days.filter(day => day.isObserved).length
  const complete = observedDaysCount === CALENDAR_DAYS
  const total = metric(calendar.totalContributions).value
  const dataQuality = {
    ...window, source: 'graphql_calendar', isEstimated: false, isTruncated: !complete,
    collectionState: complete ? 'complete' : 'incomplete', observedDaysCount,
    eventsUnavailable: false, oldestEventDate: null
  }
  return { days, total, dataQuality }
}

export function sampleTiming(pages, now) {
  const hours = Array(24).fill(0)
  const weekdays = Array(7).fill(0)
  const ids = new Set()
  let commitsSampled = 0
  let partial = false
  for (const page of pages) {
    if (!page || page.length >= 100) partial = true
    for (const item of page || []) {
      if (item?.sha && ids.has(item.sha)) continue
      const time = timestamp(item?.commit?.author?.date)
      if (!Number.isFinite(time) || time > now.getTime()) {
        partial = true
        continue
      }
      if (item.sha) ids.add(item.sha)
      const date = new Date(time)
      hours[date.getUTCHours()]++
      weekdays[date.getUTCDay()]++
      commitsSampled++
    }
  }
  return { commitsSampled, hours, weekdays, timezone: 'UTC', partial, repositoriesSampled: pages.filter(Boolean).length }
}

export function repositoryHealth(repo, now) {
  const push = timestamp(repo.pushed_at)
  const daysSince = Number.isFinite(push) && push <= now.getTime() ? Math.floor(now.getTime() / DAY) - Math.floor(push / DAY) : null
  const status = repo.archived ? 'archived' : daysSince === null ? 'unknown'
    : daysSince <= 30 ? 'active' : daysSince <= 90 ? 'watch' : 'stale'
  const issueBase = repo.stargazers_count + repo.forks_count + 1
  return {
    ...repo, status, daysSince,
    issueRatio: Number(((repo.open_issues_count / issueBase) * 100).toFixed(1))
  }
}

export function languageDistribution(repos, estimated) {
  const map = new Map()
  let unknownRepositories = 0
  let omittedBytes = 0
  let incomplete = false
  for (const repo of repos) {
    const edges = estimated ? (repo.language ? [{ size: 1, node: { name: repo.language } }] : []) : repo.languages?.edges || []
    let known = 0
    for (const edge of edges) {
      const name = edge?.node?.name
      const size = edge?.size
      if (!name || !Number.isSafeInteger(size) || size <= 0) continue
      known += size
      map.set(name, { name, size: (map.get(name)?.size || 0) + size, color: edge.node.color || null })
    }
    if (!known) unknownRepositories++
    if (!estimated) {
      const total = repo.languages?.totalSize
      if (Number.isSafeInteger(total) && total >= known) omittedBytes += total - known
      else incomplete = true
    }
  }
  const ranked = [...map.values()].sort((a, b) => b.size - a.size || a.name.localeCompare(b.name))
  const omitted = ranked.slice(8).reduce((sum, lang) => sum + lang.size, omittedBytes)
  const unknown = estimated ? unknownRepositories : 0
  const denominator = ranked.reduce((sum, lang) => sum + lang.size, unknown + omittedBytes)
  const percent = value => denominator ? Math.round(value * 1000 / denominator) / 10 : 0
  return {
    languages: ranked.slice(0, 8).map(item => ({ ...item, pct: percent(item.size) })),
    languageCoverage: {
      unit: estimated ? 'repositories' : 'bytes', denominator, unknownRepositories,
      omitted, omittedPct: percent(omitted), unknownPct: percent(unknown), incomplete
    }
  }
}
