import type { Dashboard } from '../types'
import { validDate } from '../../../shared/observations'
import { validateMetricValue, assertTelemetryIntegrity } from '../../../shared/intelligence'
import { profileSegment } from './normalizeGithubInput'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function invalidResponse(): never {
  throw new Error('The server returned an invalid response. Please try again.')
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0
}

function validLink(value: unknown) {
  return typeof value === 'string' && /^https:\/\/(?:www\.)?github\.com\//i.test(value)
}

function validMetrics(value: unknown, fields: string[]) {
  if (!isRecord(value)) return false
  try {
    for (const field of fields) validateMetricValue(field, value[field] as Parameters<typeof validateMetricValue>[1])
    return true
  } catch {
    return false
  }
}

function validIntelligence(value: unknown) {
  if (!isRecord(value) || !isRecord(value.activity) || !isRecord(value.engagement) ||
      !isRecord(value.adoption) || !isRecord(value.maintenance) || !isRecord(value.reach)) return false
  const { activity, engagement, adoption, maintenance, reach } = value
  if (!isRecord(adoption.repositoryCoverage) || !isRecord(maintenance.repositoryCoverage) ||
      !count(maintenance.repositoryCoverage.observedNonForkRepos) || !count(activity.observationWindowDays) ||
      engagement.source !== 'rest_event_stream' || !count(engagement.observationWindowDays)) return false
  if (!validMetrics(reach, ['followersCount']) ||
      !validMetrics(adoption, ['totalStargazersCount', 'nonArchivedRepoStarsCount', 'archivedRepoStarsCount', 'forksCount']) ||
      !validMetrics(maintenance, ['activeCount', 'inactiveCount', 'archivedCount', 'unknownCount']) ||
      !validMetrics(engagement, ['pullRequestEventActionsCount', 'pullRequestReviewEventActionsCount', 'issueEventActionsCount', 'issueCommentEventActionsCount'])) return false
  if (activity.source === 'graphql_calendar') {
    if (!validMetrics(activity, ['recordedContributionDaysCount', 'totalRecordedContributions', 'contributionCurrentStreakDays', 'contributionLongestStreakDays'])) return false
    if (activity.pullRequestContributions !== undefined && !validMetrics(activity, ['pullRequestContributions'])) return false
  } else if (activity.source !== 'rest_event_stream' ||
      !validMetrics(activity, ['observedPublicEventDaysCount', 'observedPublicEventDateStreakDays', 'totalObservedPublicEvents'])) return false
  try {
    assertTelemetryIntegrity(value as Parameters<typeof assertTelemetryIntegrity>[0])
    return true
  } catch {
    return false
  }
}

// Only admit data the dashboard, comparison and export views can safely consume.
export function readDashboard(value: unknown, username: string): Dashboard {
  if (!isRecord(value) || !isRecord(value.user) || !isRecord(value.contributions) || !isRecord(value.timing) ||
      !isRecord(value.api) || !Array.isArray(value.repos) || !Array.isArray(value.events) || !Array.isArray(value.languages)) {
    return invalidResponse()
  }
  const { user, contributions, timing, api } = value
  if (typeof user.login !== 'string' || profileSegment(user.login) !== user.login ||
      user.login.toLowerCase() !== username.toLowerCase() || !validLink(user.html_url) ||
      !text(user.avatar_url) || ![user.name, user.bio, user.location, user.created_at].every(v => v == null || typeof v === 'string') ||
      !count(api.cacheTtlSeconds) || typeof value.authenticated !== 'boolean' || typeof value.privateContributions !== 'boolean') {
    return invalidResponse()
  }
  if (!Array.isArray(contributions.days) || !contributions.days.every(day =>
    isRecord(day) && typeof day.date === 'string' && validDate(day.date) && count(day.contributionCount) &&
    (day.isObserved === undefined || typeof day.isObserved === 'boolean')
  ) || !count(contributions.privateContributionCount) ||
      ![contributions.total, contributions.activeDays, contributions.currentStreak, contributions.longestStreak].every(v => v === null || count(v))) {
    return invalidResponse()
  }
  if (!count(timing.commitsSampled) || !Array.isArray(timing.hours) || timing.hours.length !== 24 ||
      !Array.isArray(timing.weekdays) || timing.weekdays.length !== 7 || !timing.hours.every(count) || !timing.weekdays.every(count)) {
    return invalidResponse()
  }
  if (!value.repos.every(repo => isRecord(repo) && text(repo.name) && validLink(repo.html_url) &&
      count(repo.stargazers_count) && count(repo.forks_count) && count(repo.open_issues_count) &&
      (repo.language == null || typeof repo.language === 'string') && (repo.description == null || typeof repo.description === 'string')) ||
      !value.events.every(event => isRecord(event) && text(event.type) && text(event.created_at) &&
      (event.repo == null || (isRecord(event.repo) && text(event.repo.name)))) ||
      !value.languages.every(lang => isRecord(lang) && text(lang.name) && count(lang.size) &&
      typeof lang.pct === 'number' && lang.pct >= 0 && lang.pct <= 100)) return invalidResponse()
  if (value.dataQuality !== undefined && (!isRecord(value.dataQuality) ||
      (value.dataQuality.observationWindowEnd !== undefined && !text(value.dataQuality.observationWindowEnd)))) return invalidResponse()
  if (value.intelligence !== undefined && !validIntelligence(value.intelligence)) return invalidResponse()
  return value as unknown as Dashboard
}
