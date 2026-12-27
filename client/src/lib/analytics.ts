import { timingPeaks } from '../../../shared/observations'
import type { Dashboard } from '../types'

export function clamp(value: number, min = 0, max = 100) {
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function buildInsights(data: Dashboard) {
  const { user, repos, languages, contributions } = data
  const insights: string[] = []
  const stale = repos.filter((repo) => repo.status === 'stale').length
  const active = repos.filter((repo) => repo.status === 'active').length
  const watch = repos.filter((repo) => repo.status === 'watch').length
  const archived = repos.filter((repo) => repo.status === 'archived').length

  const eventsUnavailable = Boolean(data.dataQuality?.eventsUnavailable)
  const isTruncated = Boolean(data.dataQuality?.isTruncated)

  if (eventsUnavailable || contributions.activeDays == null) {
    insights.push(`Contribution cadence is currently unobserved due to limited public events data.`)
  } else if ((contributions.currentStreak ?? 0) >= 7) {
    insights.push(`${user.name || `@${user.login}`} currently has a ${contributions.currentStreak}-day contribution streak.`)
  } else {
    insights.push(`${user.name || `@${user.login}`} has ${contributions.activeDays} active contribution days ${data.estimated ? 'in the public event sample' : 'in the 365-day calendar'}.`)
  }
  if (languages[0]) {
    const unit = data.languageCoverage?.unit === 'repositories' || data.estimated ? 'repositories by primary language' : 'reported language bytes'
    insights.push(`${languages[0].name} accounts for ${languages[0].pct}% of ${unit}.`)
  }
  const engagement = data.intelligence?.engagement
  if (engagement && engagement.collectionState === 'complete' && !isTruncated && !eventsUnavailable) {
    const prs = engagement.pullRequestEventActionsCount.value ?? 0
    const issues = engagement.issueEventActionsCount.value ?? 0
    const reviews = engagement.pullRequestReviewEventActionsCount.value ?? 0
    if (prs + reviews + issues > 0) {
      insights.push(`The ${engagement.observationWindowDays}-day public feed contains ${prs} pull request actions, ${issues} issue actions and ${reviews} review actions.`)
    }
  }
  const repoBreakdownParts: string[] = []
  if (active > 0) repoBreakdownParts.push(`${active} active`)
  if (watch > 0) repoBreakdownParts.push(`${watch} watch`)
  if (stale > 0) repoBreakdownParts.push(`${stale} stale`)
  if (archived > 0) repoBreakdownParts.push(`${archived} archived`)
  if (repoBreakdownParts.length > 0) {
    insights.push(`Repository health across ${repos.length} total projects: ${repoBreakdownParts.join(', ')}.`)
  }
  return insights.slice(0, 4)
}

// Pads the start so the first column begins on the correct weekday (Sunday = row 1)
// and pads the end so the final column completes all 7 weekdays, matching GitHub's 53-week calendar.
export function heatmapCells(days: Dashboard['contributions']['days']) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date)).slice(-371)
  if (!sorted.length) return []
  const firstWeekday = new Date(`${sorted[0].date}T00:00:00Z`).getUTCDay()
  const leadingPads = Array.from({ length: firstWeekday }, () => null)
  const allCells = [...leadingPads, ...sorted] as (Dashboard['contributions']['days'][number] | null)[]
  const remainder = allCells.length % 7
  const trailingPads = remainder > 0 ? Array.from({ length: 7 - remainder }, () => null) : []
  return [...allCells, ...trailingPads]
}

export function topTiming(data: Dashboard) {
  return timingPeaks(data.timing)
}

export function contributionLabel(data: Dashboard) {
  return data.estimated ? 'Estimated contributions' : 'Calendar contributions'
}

export function relativeDays(value: string | null | undefined) {
  if (!value) return 0
  const time = new Date(value).getTime()
  if (isNaN(time)) return 0
  return Math.max(0, Math.floor((Date.now() - time) / 86400000))
}

export const compactNumber = (value: number | null | undefined) => {
  if (value == null) return '—'
  return new Intl.NumberFormat('en', { notation: value > 999 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value)
}
export const formatDate = (value: string | null) => value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—'
