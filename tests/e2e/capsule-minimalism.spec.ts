import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'

const SCREENSHOT_DIR = resolve(process.env.ARSENIC_SCREENSHOT_DIR ?? 'test-results/screenshots', 'capsule-minimalism')

const VIEWPORTS = [
  { width: 320, height: 740 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 480, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
] as const

function buildMockDashboard(username: string) {
  const days = Array.from({ length: 90 }, (_, i) => {
    const d = new Date('2026-12-20T00:00:00Z')
    d.setUTCDate(d.getUTCDate() - (89 - i))
    return {
      date: d.toISOString().slice(0, 10),
      contributionCount: i % 3 === 0 ? (i % 5) + 1 : 0,
      weekday: d.getUTCDay(),
      isObserved: true,
    }
  })

  return {
    user: {
      login: username,
      name: username === 'octocat' ? 'The Octocat' : username === 'torvalds' ? 'Linus Torvalds' : 'Chandan Kumar Gupta',
      avatar_url: '/assets/arsenic-mark.svg',
      bio: 'Mocked profile fixture for Playwright UI verification.',
      html_url: `https://github.com/${username}`,
      public_repos: 12,
      followers: 128,
      following: 16,
      created_at: '2021-03-10T00:00:00Z',
      location: 'Bengaluru, India',
      blog: 'https://github.com',
    },
    repos: [
      {
        id: 1,
        name: 'arsenic-demo',
        html_url: `https://github.com/${username}/arsenic-demo`,
        description: 'Lightweight developer intelligence interface.',
        language: 'TypeScript',
        languageColor: '#3178c6',
        stargazers_count: 84,
        forks_count: 14,
        open_issues_count: 2,
        updated_at: '2026-12-20T10:00:00Z',
        pushed_at: '2026-12-20T10:00:00Z',
        fork: false,
        archived: false,
        status: 'active',
        daysSince: 6,
        issueRatio: 2.0,
      },
      {
        id: 2,
        name: 'capsule-tokens',
        html_url: `https://github.com/${username}/capsule-tokens`,
        description: 'Reusable design system CSS tokens.',
        language: 'CSS',
        languageColor: '#563d7c',
        stargazers_count: 24,
        forks_count: 4,
        open_issues_count: 0,
        updated_at: '2026-11-18T10:00:00Z',
        pushed_at: '2026-11-18T10:00:00Z',
        fork: false,
        archived: false,
        status: 'watch',
        daysSince: 38,
        issueRatio: 0,
      },
    ],
    events: [
      {
        id: 'ev-1',
        type: 'PushEvent',
        repo: { name: `${username}/arsenic-demo` },
        created_at: '2026-12-20T09:00:00Z',
        payload: { commits: [{ message: 'ui: capsule minimalism polish' }] },
      },
    ],
    contributions: {
      days,
      total: 420,
      activeDays: 30,
      currentStreak: 5,
      longestStreak: 12,
      privateContributionCount: 0,
    },
    languages: [
      { name: 'TypeScript', size: 70000, pct: 70, color: '#3178c6' },
      { name: 'CSS', size: 30000, pct: 30, color: '#563d7c' },
    ],
    timing: {
      commitsSampled: 32,
      hours: Array.from({ length: 24 }, (_, h) => (h === 14 ? 8 : 1)),
      weekdays: [2, 6, 5, 7, 6, 4, 2],
      timezone: 'UTC',
    },
    score: {
      score: 78,
      breakdown: { consistency: 74, collaboration: 68, impact: 82 },
      raw: {
        activeDays: 30,
        totalContributions: 420,
        prs: 12,
        issues: 4,
        reviews: 6,
        stars: 108,
        forks: 18,
        currentStreak: 5,
        longestStreak: 12,
        timingSamples: 32,
      },
    },
    authenticated: true,
    estimated: false,
    privateContributions: false,
    api: {
      cached: true,
      cacheTtlSeconds: 600,
      graphqlRemaining: 4990,
      graphqlReset: null,
      restRemaining: null,
    },
  }
}

async function visitWithSession(page: Page, path: string) {
  // A route can render before its initial session check completes.
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/me') && response.ok()),
    page.goto(path),
  ])
}

async function setupMockApi(
  page: Page,
  options: { guestAllowed?: boolean } = {}
) {
  const guestAllowed = options.guestAllowed ?? true

  await page.route('**/api/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user: null }),
    })
  })

  await page.route('**/api/search/consume', async (route) => {
    await route.fulfill({
      status: guestAllowed ? 200 : 429,
      contentType: 'application/json',
      body: JSON.stringify(
        guestAllowed
          ? { allowed: true, searchesRemaining: 2 }
          : { allowed: false, searchesRemaining: 0, error: 'You have used your 3 free searches. Sign in with GitHub to continue.' }
      ),
    })
  })

  await page.route('**/api/dashboard/**', async (route) => {
    const url = new URL(route.request().url())
    const username = decodeURIComponent(url.pathname.split('/').pop() || 'cgupta21')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildMockDashboard(username)),
    })
  })

  await page.route('**/api/compare**', async (route) => {
    const url = new URL(route.request().url())
    const a = url.searchParams.get('a') || 'octocat'
    const b = url.searchParams.get('b') || 'torvalds'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        left: buildMockDashboard(a),
        right: buildMockDashboard(b),
      }),
    })
  })
}

function trackErrors(page: Page) {
  const jsErrors: string[] = []
  const failedAssets: string[] = []

  page.on('pageerror', (err) => jsErrors.push(err.message))
  page.on('requestfailed', (req) => {
    const url = req.url()
    if (url.startsWith('http://127.0.0.1:4173') && !url.includes('/auth/')) {
      failedAssets.push(`${req.method()} ${url} — ${req.failure()?.errorText || 'failed'}`)
    }
  })

  return { jsErrors, failedAssets }
}

test.describe('ARSENIC Capsule Minimalism — E2E Verification', () => {
  test('landing page renders cleanly with approved typography, capsule nav, and sample visualization', async ({ page }) => {
    await setupMockApi(page)
    const { jsErrors, failedAssets } = trackErrors(page)

    await page.setViewportSize({ width: 1440, height: 900 })
    await visitWithSession(page, '/')

    await expect(page.locator('#hero-heading')).toHaveText('Beyond the commits.')
    await expect(page.getByText('Understand developer activity, repositories and contribution patterns.')).toBeVisible()
    await expect(page.getByText('3 free searches · No account required')).toBeVisible()
    await expect(page.locator('.cmSampleBadge')).toHaveText('Sample')

    // Single Sign in entry point in landing nav — no duplicate OAuth links
    const landingNav = page.locator('.cmTopbarPill')
    await expect(landingNav.getByRole('link', { name: 'Explore' })).toBeVisible()
    await expect(landingNav.getByRole('link', { name: 'Compare' })).toBeVisible()
    await expect(landingNav.locator('#topbar-sign-in-btn')).toHaveText('Sign in')
    await expect(landingNav.locator('a[href="/auth/github"]')).toHaveCount(0)
    await expect(landingNav.locator('a[href="/auth/google"]')).toHaveCount(0)

    // Verify approved typography & control dimensions
    const metrics = await page.evaluate(() => {
      const h1 = document.querySelector('#hero-heading') as HTMLElement
      const searchBar = document.querySelector('.cmSearchBar') as HTMLElement
      const input = document.querySelector('#landing-search-input') as HTMLElement
      const analyze = document.querySelector('#landing-analyze-btn') as HTMLElement
      return {
        h1Size: parseFloat(getComputedStyle(h1).fontSize),
        searchHeight: searchBar.getBoundingClientRect().height,
        inputSize: parseFloat(getComputedStyle(input).fontSize),
        analyzeSize: parseFloat(getComputedStyle(analyze).fontSize),
        analyzeHeight: analyze.getBoundingClientRect().height,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      }
    })

    expect(metrics.h1Size).toBeGreaterThanOrEqual(48)
    expect(metrics.h1Size).toBeLessThanOrEqual(64)
    expect(metrics.searchHeight).toBeGreaterThanOrEqual(56)
    expect(metrics.searchHeight).toBeLessThanOrEqual(64)
    expect(metrics.inputSize).toBeGreaterThanOrEqual(16)
    expect(metrics.analyzeSize).toBeGreaterThanOrEqual(16)
    expect(metrics.analyzeHeight).toBeGreaterThanOrEqual(44)
    expect(metrics.overflowX).toBe(false)

    expect(jsErrors).toEqual([])
    expect(failedAssets).toEqual([])
  })

  test('valid GitHub username search navigates to dashboard', async ({ page }) => {
    await setupMockApi(page)
    await visitWithSession(page, '/')

    await page.locator('#landing-search-input').fill('torvalds')
    await page.locator('#landing-analyze-btn').click()

    await expect(page).toHaveURL(/\/u\/torvalds$/)
    await expect(page.locator('.profileCard .handle')).toHaveText('@torvalds')
  })

  test('GitHub profile URL search normalizes input and navigates to dashboard', async ({ page }) => {
    await setupMockApi(page)
    await visitWithSession(page, '/')

    await page.locator('#landing-search-input').fill('https://github.com/octocat')
    await page.locator('#landing-search-input').press('Enter')

    await expect(page).toHaveURL(/\/u\/octocat$/)
    await expect(page.locator('.profileCard .handle')).toHaveText('@octocat')
  })

  test('invalid search input shows accessible error without navigating', async ({ page }) => {
    await setupMockApi(page)
    await visitWithSession(page, '/')

    await page.locator('#landing-search-input').fill('https://github.com/octocat/Hello-World')
    await page.locator('#landing-analyze-btn').click()

    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('#landing-search-error')).toBeVisible()
    await expect(page.locator('#landing-search-error')).toHaveAttribute('role', 'alert')
    await expect(page.locator('#landing-search-input')).toHaveAttribute('aria-invalid', 'true')
  })

  test('guest search exhaustion opens sign-in dialog with recovery options', async ({ page }) => {
    await setupMockApi(page, { guestAllowed: false })
    await visitWithSession(page, '/')

    await page.locator('#landing-search-input').fill('torvalds')
    await page.locator('#landing-analyze-btn').click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('You’ve used your 3 free searches.')).toBeVisible()
    await expect(dialog.locator('a[href="/auth/github"]')).toBeVisible()
    await expect(dialog.locator('a[href="/auth/google"]')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Return to Landing Page' })).toBeVisible()
  })

  test('login page renders single-column capsule auth view with no duplicate header', async ({ page }) => {
    await setupMockApi(page)
    const { jsErrors, failedAssets } = trackErrors(page)

    await page.setViewportSize({ width: 1440, height: 900 })
    await visitWithSession(page, '/register')

    await expect(page.locator('.cmTopbarWrap')).toHaveCount(0)
    await expect(page.locator('.topbar')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Back to home' })).toBeVisible()
    await expect(page.locator('.cmAuthTitle')).toHaveText('Welcome to Arsenic.')
    await expect(page.getByText('Your developer intelligence workspace.')).toBeVisible()

    const githubBtn = page.locator('#register-github-btn')
    const googleBtn = page.locator('#register-google-btn')
    const guestBtn = page.locator('#register-try-free-btn')

    await expect(githubBtn).toHaveAttribute('href', '/auth/github')
    await expect(googleBtn).toHaveAttribute('href', '/auth/google')
    await expect(guestBtn).toBeVisible()

    const authMetrics = await page.evaluate(() => {
      const h1 = document.querySelector('.cmAuthTitle') as HTMLElement
      const gh = document.querySelector('#register-github-btn') as HTMLElement
      const gg = document.querySelector('#register-google-btn') as HTMLElement
      const ghSvg = gh.querySelector('svg') as SVGElement
      const ggSvg = gg.querySelector('svg') as SVGElement
      return {
        h1Size: parseFloat(getComputedStyle(h1).fontSize),
        ghHeight: gh.getBoundingClientRect().height,
        ggHeight: gg.getBoundingClientRect().height,
        ghFontSize: parseFloat(getComputedStyle(gh).fontSize),
        ggFontSize: parseFloat(getComputedStyle(gg).fontSize),
        ghWidth: Math.round(gh.getBoundingClientRect().width),
        ggWidth: Math.round(gg.getBoundingClientRect().width),
        ghIconSize: Math.round(ghSvg.getBoundingClientRect().width),
        ggIconSize: Math.round(ggSvg.getBoundingClientRect().width),
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      }
    })

    expect(authMetrics.h1Size).toBeGreaterThanOrEqual(30)
    expect(authMetrics.h1Size).toBeLessThanOrEqual(36)
    expect(authMetrics.ghHeight).toBe(52)
    expect(authMetrics.ggHeight).toBe(52)
    expect(authMetrics.ghFontSize).toBe(16)
    expect(authMetrics.ggFontSize).toBe(16)
    expect(authMetrics.ghWidth).toBe(authMetrics.ggWidth)
    expect(authMetrics.ghIconSize).toBe(20)
    expect(authMetrics.ggIconSize).toBe(20)
    expect(authMetrics.overflowX).toBe(false)

    expect(jsErrors).toEqual([])
    expect(failedAssets).toEqual([])
  })

  test('ARS-AUD-042 guest registration has one action per provider and opens the showcase', async ({ page }) => {
    await setupMockApi(page)
    await visitWithSession(page, '/register')
    await expect(page.getByRole('link', { name: 'Continue with GitHub' })).toHaveCount(1)
    await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveCount(1)
    const guest = page.getByRole('button', { name: 'Continue as guest' })
    await expect(guest).toHaveCount(1)
    await guest.click()
    await expect(page).toHaveURL(/\/u\/cgupta21$/)
    await expect(page.locator('.profileCard .handle')).toHaveText('@cgupta21')
  })

  for (const provider of ['github', 'google']) {
    test(`ARS-AUD-042 signed-in ${provider} registration opens the dashboard`, async ({ page }) => {
      await setupMockApi(page)
      await page.route('**/api/me', route => route.fulfill({ json: {
        user: { id: 101, login: 'owner', name: 'Owner', avatar_url: '/assets/arsenic-mark.svg' },
        provider, hasPrivateContributionsScope: provider === 'github',
      } }))
      await visitWithSession(page, '/register')
      await expect(page).toHaveURL(/\/dashboard$/)
      await expect(page.locator('.accountBtn')).toContainText('Owner')
      await expect(page.locator('.profileCard')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Continue as guest' })).toHaveCount(0)
    })
  }

  for (const provider of ['github', 'google']) {
    test(`ARS-AUD-036 registration initiates ${provider} sign-in at the canonical endpoint`, async ({ page }) => {
      await setupMockApi(page)
      await page.route('**/auth/**', route => route.fulfill({ status: 200, contentType: 'text/plain', body: 'mocked oauth' }))
      await visitWithSession(page, '/register')
      const request = page.waitForRequest('**/auth/**')
      await page.locator(`#register-${provider}-btn`).click()
      expect(new URL((await request).url()).pathname).toBe(`/auth/${provider}`)
      await expect(page.locator('body')).toHaveText('mocked oauth')
    })
  }

  test('OAuth cancellation error query displays accessible alert banner', async ({ page }) => {
    await setupMockApi(page)
    await visitWithSession(page, '/register?auth_error=google_denied')

    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('Sign-in was canceled or access was denied')
  })

  test('browser back/forward navigation and guest/compare/legal links work', async ({ page }) => {
    await setupMockApi(page)
    await visitWithSession(page, '/')

    await page.locator('#topbar-sign-in-btn').click()
    await expect(page).toHaveURL(/\/register$/)

    await page.goBack()
    await expect(page).toHaveURL(/\/$/)

    await page.goForward()
    await expect(page).toHaveURL(/\/register$/)

    await page.locator('#main-content').getByRole('button', { name: 'Privacy Policy' }).click()
    await expect(page).toHaveURL(/\/privacy$/)
    await expect(page.locator('.legalTitle')).toBeVisible()

    await page.getByRole('button', { name: 'Terms of Service' }).first().click()
    await expect(page).toHaveURL(/\/terms$/)

    await page.getByRole('button', { name: 'Cookie Policy' }).first().click()
    await expect(page).toHaveURL(/\/cookies$/)

    await page.getByRole('link', { name: 'Compare' }).first().click()
    await expect(page).toHaveURL(/\/compare/)
  })

  test('mobile navigation menu toggles cleanly on 390x844', async ({ page }) => {
    await setupMockApi(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await visitWithSession(page, '/')

    const toggle = page.getByRole('button', { name: 'Open navigation' })
    await expect(toggle).toBeVisible()
    await toggle.click()

    await expect(page.locator('#primary-navigation.open')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Explore' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Compare' })).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.locator('#primary-navigation.open')).toHaveCount(0)
  })

  test('keyboard navigation reaches primary landing controls with visible focus', async ({ page }) => {
    await setupMockApi(page)
    await visitWithSession(page, '/')

    await page.locator('#landing-search-input').focus()
    await expect(page.locator('#landing-search-input')).toBeFocused()

    await page.keyboard.press('Tab')
    await expect(page.locator('#landing-analyze-btn')).toBeFocused()
  })

  test('respects prefers-reduced-motion media feature', async ({ page }) => {
    await setupMockApi(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await visitWithSession(page, '/')
    await expect(page.locator('#landing-analyze-btn')).toBeVisible()

    const durations = await page.evaluate(() => {
      const btn = document.querySelector('#landing-analyze-btn') as HTMLElement
      return getComputedStyle(btn)
        .transitionDuration.split(',')
        .map((d) => parseFloat(d.trim()))
    })
    expect(durations.every((s) => Number.isFinite(s) && s <= 0.001)).toBe(true)
  })

  test('responsive overflow check & full-page screenshots across all 10 viewports', async ({ page, browserName }) => {
    test.setTimeout(120_000)
    await setupMockApi(page)

    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp)
      await visitWithSession(page, '/')
      await expect(page.locator('#hero-heading')).toBeVisible()

      const landingOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
      expect(landingOverflow, `Landing overflow at ${vp.width}px on ${browserName}`).toBe(false)

      if (browserName === 'chromium') {
        await page.screenshot({
          path: resolve(SCREENSHOT_DIR, `landing-${vp.width}.png`),
          fullPage: true,
        })
      }

      await visitWithSession(page, '/register')
      await expect(page.locator('.cmAuthTitle')).toBeVisible()

      const authOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
      expect(authOverflow, `Register overflow at ${vp.width}px on ${browserName}`).toBe(false)

      if (browserName === 'chromium') {
        await page.screenshot({
          path: resolve(SCREENSHOT_DIR, `register-${vp.width}.png`),
          fullPage: true,
        })
      }
    }

    if (browserName === 'chromium') {
      await page.setViewportSize({ width: 1440, height: 900 })
      await visitWithSession(page, '/u/cgupta21')
      await expect(page.locator('.profileCard .handle')).toHaveText('@cgupta21')
      await page.screenshot({
        path: resolve(SCREENSHOT_DIR, 'dashboard-1440.png'),
        fullPage: true,
      })

      await page.setViewportSize({ width: 390, height: 844 })
      await page.screenshot({
        path: resolve(SCREENSHOT_DIR, 'dashboard-390.png'),
        fullPage: true,
      })

      await page.setViewportSize({ width: 1440, height: 900 })
      await visitWithSession(page, '/compare')
      await expect(page.locator('.compareForm')).toBeVisible()
      await page.screenshot({
        path: resolve(SCREENSHOT_DIR, 'compare-1440.png'),
        fullPage: true,
      })

      await page.setViewportSize({ width: 390, height: 844 })
      await page.screenshot({
        path: resolve(SCREENSHOT_DIR, 'compare-390.png'),
        fullPage: true,
      })
    }
  })
})
