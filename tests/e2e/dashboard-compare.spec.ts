import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { buildRichMockDashboard } from './dashboardFixture'

const SCREENSHOT_DIR = resolve(process.env.ARSENIC_SCREENSHOT_DIR ?? 'test-results/screenshots', 'dashboard-redesign')

const TARGET_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
] as const

async function setupDashboardMocks(page: Page) {
  await page.route('**/api/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user: null }),
    })
  })

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url())
    const username = decodeURIComponent(url.pathname.split('/').pop() || 'cgupta21')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildRichMockDashboard(username)),
    })
  })

  await page.route('**/api/summary/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        summary: 'Deterministic synthesis of verified public GitHub activity across 3 repositories.\n\nConsistent commits led by TypeScript (62%) with active repository maintenance.',
      }),
    })
  })

  await page.route('**/api/compare/**', async (route) => {
    const url = new URL(route.request().url())
    const parts = url.pathname.split('/').filter(Boolean)
    const right = decodeURIComponent(parts[parts.length - 1] || 'torvalds')
    const left = decodeURIComponent(parts[parts.length - 2] || 'octocat')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        left: buildRichMockDashboard(left, 84, 128, 42),
        right: buildRichMockDashboard(right, 160, 240, 42),
      }),
    })
  })
}

test.describe('ARSENIC Phase 04 — Dashboard & Comparison UI', () => {
  test('dashboard renders compact capsule controls, filters, repository badges, and summary copy action', async ({ page }) => {
    await setupDashboardMocks(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/u/cgupta21')

    await expect(page.locator('.profileCard')).toBeVisible()
    await expect(page.locator('.repoStatus--active')).toBeVisible()
    await expect(page.locator('.repoLangBadge').first()).toBeVisible()
    await expect(page.locator('.repoCard')).toHaveCount(3)

    // Filter repositories by status
    await page.getByLabel('Repository status filter').selectOption('archived')
    await expect(page.locator('.repoCard')).toHaveCount(1)
    await page.getByLabel('Repository status filter').selectOption('all')
    await expect(page.locator('.repoCard')).toHaveCount(3)

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (text: string) => { document.body.dataset.copied = text } },
      })
    })
    await page.getByRole('button', { name: 'Generate summary' }).click()
    await expect(page.getByRole('button', { name: 'Copy summary' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Refresh summary' })).toBeVisible()
    await page.getByRole('button', { name: 'Copy summary' }).click()
    await expect(page.locator('body')).toHaveAttribute('data-copied',
      'Deterministic synthesis of verified public GitHub activity across 3 repositories.\n\nConsistent commits led by TypeScript (62%) with active repository maintenance.')

    // Check shared dashboard nav link typography
    const navFontSize = await page.evaluate(() => {
      const link = document.querySelector('.topbar .nav a') as HTMLElement
      return parseFloat(getComputedStyle(link).fontSize)
    })
    expect(navFontSize).toBeGreaterThanOrEqual(15)
  })

  test('comparison page submits capsule form and displays leader, tie, and factual maintenance breakdown', async ({ page }) => {
    await setupDashboardMocks(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/compare')

    await page.locator('#compare-left').fill('octocat')
    await page.locator('#compare-right').fill('torvalds')
    await page.locator('.compareSubmitBtn').click()

    await expect(page.locator('.compareColumn')).toHaveCount(2)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Compare developers')
    await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText('Multidimensional Metric Comparisons')
    await expect(page.locator('main')).not.toContainText('Language comparison')
    await expect(page.locator('.compareSectionTitle')).toContainText('Multidimensional Metric Comparisons')
    await expect(page.locator('.compareMetricBadge.leader').first()).toContainText('torvalds leads')
    await expect(page.locator('.compareMetricBadge.tie').first()).toContainText('Tie')
    await expect(page.locator('.compareMaintenanceCard')).toHaveCount(4)
  })

  test('dashboard and comparison responsive overflow check & Chromium screenshots (390/768/1440/1920)', async ({ page, browserName }) => {
    test.setTimeout(90_000)
    await setupDashboardMocks(page)

    for (const vp of TARGET_VIEWPORTS) {
      await page.setViewportSize(vp)
      await page.goto('/u/cgupta21')
      await expect(page.locator('.profileCard')).toBeVisible()

      const dashOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
      expect(dashOverflow, `Dashboard overflow at ${vp.width}px on ${browserName}`).toBe(false)

      if (browserName === 'chromium') {
        await page.screenshot({
          path: resolve(SCREENSHOT_DIR, `dashboard-${vp.width}.png`),
          fullPage: true,
        })
      }

      await page.goto('/compare')
      await expect(page.locator('.compareForm')).toBeVisible()
      await page.locator('.compareSubmitBtn').click()
      await expect(page.locator('.compareColumn')).toHaveCount(2)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Compare developers')
      await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText('Multidimensional Metric Comparisons')
      await expect(page.locator('main')).not.toContainText('Language comparison')

      const compareOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
      expect(compareOverflow, `Compare overflow at ${vp.width}px on ${browserName}`).toBe(false)

      if (browserName === 'chromium') {
        await page.screenshot({
          path: resolve(SCREENSHOT_DIR, `compare-${vp.width}.png`),
          fullPage: true,
        })
      }
    }
  })
})
