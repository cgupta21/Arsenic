import { useMemo } from 'react'
import { CheckCircle2, FolderGit2, GitBranch, Sparkles } from 'lucide-react'
import type { Dashboard } from '../types'
import { compactNumber, contributionLabel, topTiming } from '../lib/analytics'
import { timingLabel } from '../../../shared/observations'
import { ChartData, DailyChartData } from './ChartData'
import { dashboardDays } from './ContributionHeatmap'

export interface DeveloperIntelligenceOverviewProps {
  data: Dashboard
  loading?: boolean
  isSample?: boolean
  sampleCaption?: string
  onExplore?: () => void
  className?: string
}

function getDensityLevelClass(day: { contributionCount: number; isObserved?: boolean } | null, eventsUnavailable?: boolean): string {
  if (eventsUnavailable || !day || day.isObserved === false) return 'lvl-unobserved'
  if (!day || day.contributionCount <= 0) return 'lvl-0'
  if (day.contributionCount < 2) return 'lvl-1'
  if (day.contributionCount < 5) return 'lvl-2'
  if (day.contributionCount < 10) return 'lvl-3'
  return 'lvl-4'
}

export function DeveloperIntelligenceOverview({
  data,
  loading = false,
  isSample = false,
  sampleCaption,
  onExplore,
  className = '',
}: DeveloperIntelligenceOverviewProps) {
  const user = data.user
  const intelligence = data.intelligence
  const repos = data.repos || []
  const days = useMemo(() => dashboardDays(data), [data])

  // Top non-fork active repo for title display
  const primaryRepo = useMemo(() => {
    return repos.find((r) => !r.fork) || repos[0] || null
  }, [repos])

  const hasActiveRepos = useMemo(() => {
    return repos.some((r) => r.status === 'active')
  }, [repos])

  // Total stars across analyzed repos
  const totalStars = useMemo(() => {
    if (intelligence?.adoption?.totalStargazersCount?.value != null) {
      return intelligence.adoption.totalStargazersCount.value
    }
    return repos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0)
  }, [intelligence?.adoption?.totalStargazersCount?.value, repos])

  const nonForkReposCount = useMemo(() => {
    if (intelligence?.maintenance?.repositoryCoverage?.observedNonForkRepos != null) {
      return intelligence.maintenance.repositoryCoverage.observedNonForkRepos
    }
    return repos.filter((r) => !r.fork).length
  }, [intelligence?.maintenance?.repositoryCoverage?.observedNonForkRepos, repos])

  const activeDaysCount = data.contributions.activeDays
  const eventsUnavailable = Boolean(data.dataQuality?.eventsUnavailable)
  const engagement = intelligence?.engagement
  const activity = intelligence?.activity
  const prCount = activity?.source === 'graphql_calendar' ? activity.pullRequestContributions?.value
    : engagement?.collectionState === 'complete' ? engagement.pullRequestEventActionsCount.value : null
  const prWindow = activity?.source === 'graphql_calendar' ? activity.observationWindowDays : engagement?.observationWindowDays
  const prRate = prCount != null && prWindow ? (prCount * 7 / prWindow).toFixed(1) : null
  const reach = intelligence?.reach?.followersCount
  const reachFollowers = reach ? (reach.state === 'observed' || reach.state === 'zero' ? reach.value : null) : user.followers

  // Trend calculation comparing the last 28 days vs prior 28 days (4-week periods)
  const commitTrend = useMemo(() => {
    if (eventsUnavailable || data.contributions.total == null) {
      return { text: 'Telemetry unavailable', positive: false }
    }
    if (days.slice(-56).some(day => !day.isObserved)) {
      return { text: 'Incomplete calendar', positive: false }
    }
    const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date))
    const recent28 = sorted.slice(-28).reduce((sum, d) => sum + (d.contributionCount || 0), 0)
    const prior28 = sorted.slice(-56, -28).reduce((sum, d) => sum + (d.contributionCount || 0), 0)

    if (prior28 > 0) {
      const pct = Math.round(((recent28 - prior28) / prior28) * 100)
      return {
        text: `${pct >= 0 ? '+' : ''}${pct}% vs prior 4w`,
        positive: pct >= 0,
      }
    }
    if (recent28 > 0) {
      return {
        text: `+${recent28} in last 4w`,
        positive: true,
      }
    }
    return { text: '0 recent contributions', positive: false }
  }, [days, eventsUnavailable, data.contributions.total])

  const recentDensityDays = days.slice(-64)
  const peak = topTiming(data)
  const timingInfo = peak ? timingLabel(peak) : 'No distinct timing peak'

  return (
    <div className={`dashboardOverviewWrap ${isSample ? 'landingOverviewWrap' : ''}`}>
      <div
        className={`dashboardPreviewCard ${isSample ? 'landingPreviewCard' : 'liveOverviewCard'} ${loading ? 'overviewLoading' : ''} ${className}`.trim()}
        aria-label={isSample ? 'Illustrative dashboard preview' : 'Developer Intelligence Overview'}
        id={isSample ? 'landing-sample-dashboard' : 'developer-intelligence-overview'}
      >
        {/* Card Header with Window Controls, Context & Status */}
        <div className="previewCardHeader">
          <div className="previewWindowControls" aria-hidden="true">
            <span className="dot dotRed" />
            <span className="dot dotYellow" />
            <span className="dot dotGreen" />
          </div>
          <div className="previewCardTitle">
            <FolderGit2 size={14} aria-hidden="true" />
            <span>
              @{user.login}
              {!isSample && primaryRepo ? ` / ${primaryRepo.name}` : ''}
            </span>
            <span className="previewStatusBadge">
              {isSample
                ? 'Developer Profile • Sample'
                : `${data.authenticated ? 'Authenticated' : 'Public API'} • ${repos.length === 0 ? 'No Repos' : `${repos.length} repos`}`}
            </span>
          </div>
          <div className="previewLivePill">
            <span className="pulseIndicator" aria-hidden="true" />
            <span>{isSample ? 'Sample analysis' : loading ? 'Refreshing Intelligence…' : 'Live Intelligence Overview'}</span>
          </div>
        </div>

        <div className="previewCardBody">
          <div className="previewScoreStrip">
            <div className="previewScoreMain">
              <div className="previewScoreValue" data-testid="overview-health-score">
                {activeDaysCount != null ? activeDaysCount : '—'}
              </div>
              <div className="previewScoreMeta">
                <div className="scoreGrade">Active Days Recorded</div>
                <div className="scoreSubtext" data-testid="overview-score-breakdown">
                  {activeDaysCount != null ? `${activeDaysCount} Active Days` : 'Activity Unobserved'} • {nonForkReposCount} Non-Fork Repos • {compactNumber(totalStars)} Stars • {compactNumber(reachFollowers)} Followers
                </div>
              </div>
            </div>
            <div className="previewScoreTags">
              {eventsUnavailable ? (
                <span className="previewTag tagSand"><Sparkles size={12} aria-hidden="true" /> Feed unavailable</span>
              ) : engagement?.pullRequestReviewEventActionsCount.value ? (
                <span className="previewTag tagSage">
                  <CheckCircle2 size={12} aria-hidden="true" /> {engagement.pullRequestReviewEventActionsCount.state === 'partial' ? '≥' : ''}{engagement.pullRequestReviewEventActionsCount.value} review events
                </span>
              ) : null}
              {hasActiveRepos && (
                <span className="previewTag tagSand"><GitBranch size={12} aria-hidden="true" /> Pushes within 30d</span>
              )}
              {data.estimated && (
                <span className="previewTag tagTerracotta"><Sparkles size={12} aria-hidden="true" /> Public Estimate</span>
              )}
            </div>
          </div>

          {/* Metric Cards Row: Calendar totals, streak, PR frequency and repositories */}
          <div className="previewMetricsGrid">
            <div className="previewMetricItem" data-testid="metric-commits-prs">
              <span className="metricLabel">{contributionLabel(data)}</span>
              <span className="metricVal">{data.contributions.total != null ? data.contributions.total.toLocaleString() : '—'}</span>
              <span className={`metricTrend ${commitTrend.positive ? 'positive' : ''}`}>
                {commitTrend.text}
              </span>
            </div>

            <div className="previewMetricItem" data-testid="metric-active-streak">
              <span className="metricLabel">Active Streak</span>
              <span className="metricVal">
                {eventsUnavailable || data.contributions.currentStreak == null
                  ? '—'
                  : `${data.contributions.currentStreak} ${data.contributions.currentStreak === 1 ? 'Day' : 'Days'}`}
              </span>
              <span className="metricTrend">
                {eventsUnavailable || data.contributions.longestStreak == null
                  ? 'Unobserved'
                  : `Longest: ${data.contributions.longestStreak}d`}
              </span>
            </div>

            <div className="previewMetricItem" data-testid="metric-pr-velocity">
              <span className="metricLabel">{activity?.source === 'graphql_calendar' ? 'PR contributions' : 'PR events'}</span>
              <span className="metricVal">{prRate ?? '—'} {prRate != null ? '/ wk' : ''}</span>
              <span className="metricTrend">
                {prCount != null ? `${prCount} in ${prWindow} days` : 'Rate unavailable'}
              </span>
            </div>

            <div className="previewMetricItem" data-testid="metric-tracked-repos">
              <span className="metricLabel">Tracked Repos</span>
              <span className="metricVal">{repos.length}</span>
              <span className="metricTrend">{compactNumber(totalStars)} Stars</span>
            </div>
          </div>

          {/* Contribution Timing & Density Section */}
          <div className="previewHeatmapSection">
            <div className="previewSectionLabel">
              <span>Contribution Timing & Density</span>
              <span className="heatmapLegendNote" data-testid="overview-timing-note">
                {timingInfo}
              </span>
            </div>
            <div
              className="previewHeatmapGrid"
              role="img"
              aria-label="Recent contribution timing and density grid"
            >
              {recentDensityDays.map((day, idx) => (
                <div
                  key={day ? day.date : `pad-${idx}`}
                  className={`heatmapCell ${getDensityLevelClass(day, eventsUnavailable)}`}
                  title={
                    eventsUnavailable || (day && day.isObserved === false)
                      ? `${day ? day.date : 'Unobserved'}: Activity unobserved`
                      : day
                        ? `${day.date}: ${day.contributionCount} ${data.estimated ? 'estimated ' : ''}contribution${day.contributionCount === 1 ? '' : 's'}`
                        : 'Activity unobserved'
                  }
                />
              ))}
            </div>
            <DailyChartData days={recentDensityDays} estimated={Boolean(data.estimated)} label="Recent 64-day contribution data" />
          </div>

          {/* Language Distribution */}
          {data.languages && data.languages.length > 0 ? (
            <div className="previewSummaryRow">
              <div className="previewLangBar" role="img" aria-label={data.estimated ? 'Primary language by repository count' : 'Share of reported language bytes'}>
                {data.languages.map((lang) => (
                  <div
                    key={lang.name}
                    className="langSegment"
                    style={{
                      width: `${lang.pct}%`,
                      backgroundColor: lang.color || 'var(--terracotta)',
                    }}
                    title={`${lang.name} ${lang.pct}%`}
                  />
                ))}
              </div>
              <div className="previewLangLegend">
                {data.languages.slice(0, 4).map((lang) => (
                  <span className="langLegendItem" key={lang.name}>
                    <span
                      className="langDot"
                      style={{ backgroundColor: lang.color || 'var(--terracotta)' }}
                      aria-hidden="true"
                    />
                    {lang.name} ({lang.pct}%)
                  </span>
                ))}
                {data.languageCoverage && data.languageCoverage.omittedPct + data.languageCoverage.unknownPct > 0 && (
                  <span className="langLegendItem">Other or unknown ({Number((data.languageCoverage.omittedPct + data.languageCoverage.unknownPct).toFixed(1))}%)</span>
                )}
              </div>
              <ChartData
                label="Language distribution data"
                columns={['Language', data.estimated ? 'Share of repositories' : 'Share of bytes']}
                rows={data.languages.map(lang => [lang.name, `${lang.pct}%`])}
              />
            </div>
          ) : (
            <div className="previewSummaryRow">
              <span className="mutedSmall">No language data available for analyzed repositories.</span>
            </div>
          )}
        </div>

        {/* Card Footer */}
        <div className="previewCardFooter">
          <span className="previewCaption">
            {isSample
              ? (sampleCaption || `Sample analysis based on public developer metrics for @${user.login}`)
              : `Live developer intelligence for @${user.login} · ${data.estimated ? 'Public event estimates' : 'GitHub contribution calendar'}`}
          </span>
          {isSample ? (
            onExplore && (
              <button
                type="button"
                className="previewExploreBtn"
                onClick={onExplore}
              >
                Inspect live dashboard →
              </button>
            )
          ) : (
            <div className="previewFooterActions">
              <a
                href="#activity"
                className="previewExploreBtn"
                onClick={(e) => {
                  e.preventDefault()
                  document.getElementById('activity')?.scrollIntoView({ behavior: 'smooth' })
                }}
              >
                Activity & Timing →
              </a>
              <a
                href="#repositories"
                className="previewExploreBtn"
                onClick={(e) => {
                  e.preventDefault()
                  document.getElementById('repositories')?.scrollIntoView({ behavior: 'smooth' })
                }}
              >
                Repositories ({repos.length}) →
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
