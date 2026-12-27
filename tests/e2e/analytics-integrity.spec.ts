import { expect, test } from '@playwright/test'
import { buildRichMockDashboard } from './dashboardFixture'

test.use({ timezoneId: 'America/Los_Angeles' })

function profile(name: string) {
  const data = buildRichMockDashboard(name)
  return {
    ...data,
    contributions: { ...data.contributions, total: 208 },
    intelligence: {
      ...data.intelligence,
      activity: { ...data.intelligence.activity, pullRequestContributions: { state: 'observed', value: 208 } },
      engagement: {
        ...data.intelligence.engagement, observationWindowDays: 30,
        observationWindowStart: '2026-11-21T00:00:00Z', collectionState: 'incomplete',
        issueCommentEventActionsCount: { state: 'partial', value: 1, isLowerBound: true, note: 'Partial public feed' },
        pullRequestEventActionsCount: { state: 'unknown', value: null, note: 'Partial public feed' }
      }
    },
    timing: { commitsSampled: 24, hours: Array.from({ length: 24 }, (_, h) => h === 21 ? 24 : 0),
      weekdays: [0, 0, 0, 0, 24, 0, 0], timezone: 'UTC' }
  }
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/me', route => route.fulfill({ json: { user: null } }))
  await page.route('**/api/summary/**', route => route.fulfill({ json: { summary: '208 calendar contributions' } }))
})

test('ARS-AUD-027, 029 and 030 separate calendar totals, public actions and commit peaks', async ({ page }) => {
  await page.route('**/api/dashboard/**', route => route.fulfill({ json: profile('alice') }))
  await page.goto('/u/alice')
  await expect(page.getByTestId('metric-pr-velocity')).toContainText('4.0 / wk')
  await expect(page.getByTestId('metric-pr-velocity')).toContainText('208 in 365 days')
  await expect(page.locator('.cardDimensions')).toContainText('REST · 30 days')
  await expect(page.locator('.cardDimensions')).toContainText('≥1')
  await expect(page.locator('body')).not.toContainText(/Top 5%|High Velocity|Low Collaboration|Commits & PRs/i)
  await expect(page.locator('#share-card')).toContainText('Calendar contributions')
  await expect(page.locator('.peakValue')).toHaveText('Hour 21:00 UTC · Day Thursday')
  await page.getByRole('button', { name: 'Generate summary' }).click()
  await expect(page.locator('.summaryMetricsGrid')).toContainText('Hour 21:00 UTC · Day Thursday')
})

test('ARS-AUD-028, 031 and 032 show missing days and repository units on authenticated fallback', async ({ page }) => {
  const data = profile('alice')
  await page.route('**/api/dashboard/**', route => route.fulfill({ json: {
    ...data, estimated: true, intelligence: undefined,
    dataQuality: { ...data.dataQuality, isEstimated: true, observationWindowDays: 30, isTruncated: true, observationWindowEnd: '2026-12-20T00:00:00Z' },
    contributions: { ...data.contributions, days: [], total: null, activeDays: null, currentStreak: null, longestStreak: null },
    timing: { commitsSampled: 0, hours: Array(24).fill(0), weekdays: Array(7).fill(0) },
    languageCoverage: { unit: 'repositories', unknownRepositories: 1, unknownPct: 33.3, omitted: 0, omittedPct: 0 },
    repos: [{ ...data.repos[0], status: 'unknown', pushed_at: null, daysSince: null, openIssueSource: 'rest', issueRatio: 300 }]
  } }))
  await page.goto('/u/alice')
  await expect(page.locator('.heatmap .levelUnobserved')).toHaveCount(365)
  await expect(page.locator('.estimatePrompt')).toContainText('For your own profile, GitHub sign-in with read:user')
  await expect(page.locator('.estimateNotice')).not.toContainText('higher rate limits')
  await page.locator('summary').filter({ hasText: 'Weekly contribution data' }).press('Enter')
  const weekly = page.getByRole('table', { name: 'Weekly contribution data' })
  await expect(weekly).toContainText('Estimated contributions')
  await expect(weekly.getByRole('cell', { name: 'Unobserved' })).toHaveCount(8)
  await page.locator('summary').filter({ hasText: 'Commit timing data' }).press('Enter')
  await expect(page.getByRole('table', { name: 'Commit timing data' })).toContainText('No valid samples')
  await expect(page.locator('.heatmap .level0')).toHaveCount(0)
  await expect(page.locator('.peakValue')).not.toContainText('00:00')
  await expect(page.locator('.cardLanguages')).toContainText('Primary language by repository')
  await expect(page.locator('.cardLanguages')).toContainText('33.3%')
  await expect(page.locator('.repoCard')).toContainText('300%')
  await expect(page.locator('.repoCard')).toContainText('open issues and PRs / (stars + forks + 1)')
  await expect(page.locator('.repoStatus')).toHaveText('unknown')
  await expect(page.locator('.cardWeeklyTrend')).toContainText('Partial week')
})

test('ARS-AUD-033 weekly labels retain UTC dates west of Greenwich', async ({ page }) => {
  await page.route('**/api/dashboard/**', route => route.fulfill({ json: profile('alice') }))
  await page.goto('/u/alice')
  await expect(page.locator('.cardWeeklyTrend')).toContainText('Oct 26')
  await expect(page.locator('.cardWeeklyTrend')).not.toContainText('Oct 25')
  await expect(page.locator('.heatmap [title^="2026-12-20"]')).toHaveCount(1)
})

test('ARS-AUD-027 locks partial engagement without suppressing comparable snapshots', async ({ page }) => {
  await page.route('**/api/compare/**', route => route.fulfill({ json: { left: profile('alice'), right: profile('bob') } }))
  await page.goto('/compare')
  await page.locator('#compare-left').fill('alice')
  await page.locator('#compare-right').fill('bob')
  await page.locator('.compareSubmitBtn').click()
  await expect(page.locator('.compareMetricCard').filter({ hasText: 'Public PR event actions' })).toContainText('Comparison Locked')
  await expect(page.locator('.compareMetricCard').filter({ hasText: 'Current Followers' })).toContainText('Tie')
})
