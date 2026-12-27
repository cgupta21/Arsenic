import { expect, test, type Page } from '@playwright/test'
import { buildRichMockDashboard } from './dashboardFixture'

test.use({ reducedMotion: 'reduce' })

test.beforeEach(async ({ page }) => {
  await page.route('**/api/me', route => route.fulfill({ json: { user: null } }))
  await page.route('**/api/dashboard/**', route => route.fulfill({ json: buildRichMockDashboard('alice') }))
  await page.route('**/api/search/consume', route => route.fulfill({
    status: 401, json: { allowed: false, authError: true, error: 'You have used your 3 free searches.' },
  }))
})

async function openLogin(page: Page) {
  await page.goto('/')
  const input = page.locator('#landing-search-input')
  await input.fill('alice')
  await input.press('Enter')
  await expect(page.getByRole('dialog', { name: /3 free searches/ })).toBeVisible()
  return input
}

for (const width of [1440, 320]) {
  test(`ARS-AUD-025 nested dialogs isolate the page and restore focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 })
    const input = await openLogin(page)
    const login = page.getByRole('dialog', { name: /3 free searches/ })
    const close = login.getByRole('button', { name: 'Close', exact: true })
    const details = login.getByRole('button', { name: /privacy details/ })
    await expect(close).toBeFocused()
    await expect(login).toContainText('API, service and summary limits still apply')
    await input.evaluate(element => element.focus())
    await expect(close).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(details).toBeFocused()
    await expect(details).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('Tab')
    await expect(close).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(login.getByRole('link', { name: 'Sign in with GitHub' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(login.getByRole('link', { name: 'Sign in with Google' })).toBeFocused()
    await details.focus()
    await page.keyboard.press('Enter')

    const privacy = page.getByRole('dialog', { name: /Privacy Transparency/ })
    const privacyClose = privacy.getByRole('button', { name: 'Close privacy note' })
    await expect(privacyClose).toBeFocused()
    await expect(page.locator('dialog:modal')).toHaveCount(2)
    await expect(login).toHaveAttribute('inert', '')
    await page.locator('.privacyLinkBtn').evaluate(element => element.focus())
    await expect(privacyClose).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(privacy.getByRole('button', { name: 'Understood' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(privacyClose).toBeFocused()
    await page.keyboard.press('Tab')
    const region = privacy.getByRole('region', { name: 'Privacy details' })
    await expect(region).toBeFocused()
    await page.keyboard.press('PageDown')
    await expect.poll(() => region.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await expect(privacy).toContainText('Google and other public requests share the server token')
    await expect(privacy).toContainText('API, service and summary limits still apply')
    await expect(privacy).toContainText('A copied session can remain valid')
    await expect(privacy).toContainText('Summary requests may fetch data from GitHub')
    await expect(privacy).toContainText('Private self-analytics and their summaries bypass shared caches')
    await expect(privacy).toContainText('read:user (GitHub)')
    await expect(privacy).toContainText('openid, email, profile (Google)')
    await expect(privacy).toContainText('Zero write operations')
    await expect(privacy).toContainText('Encrypted session cookie')
    await expect(privacy).toContainText('No persistent database')
    await expect(privacy).toContainText('Third-Party Sharing')
    await expect(privacy).toContainText('Provider grants require separate revocation')
    await expect(privacy).toContainText('Expired entries can remain in memory until eviction')
    expect(await privacy.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.keyboard.press('Escape')
    await expect(details).toBeFocused()
    await expect(login).toBeVisible()
    await expect(login).not.toHaveAttribute('inert', '')
    await page.keyboard.press('Escape')
    await expect(input).toBeFocused()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')
  })
}

test('ARS-AUD-025 direct privacy dismissal and policy navigation return control to the page', async ({ page }) => {
  await page.goto('/compare')
  const trigger = page.getByRole('button', { name: 'Privacy', exact: true })
  await trigger.click()
  await expect(page.getByRole('button', { name: 'Close privacy note' })).toBeFocused()
  await page.getByRole('button', { name: 'Understood' }).click()
  await expect(trigger).toBeFocused()
  await openLogin(page)
  await page.getByRole('button', { name: /privacy details/ }).click()
  await page.getByRole('button', { name: /View Full Privacy Policy/ }).click()
  await expect(page).toHaveURL(/\/privacy$/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Privacy Policy')
})

test('ARS-AUD-026 keyboard-accessible chart values preserve estimates, missing dates and observed zeros', async ({ page }) => {
  const data = buildRichMockDashboard('alice')
  data.contributions.days[119].isObserved = false
  await page.route('**/api/dashboard/**', route => route.fulfill({ json: data }))
  await page.goto('/u/alice')
  const tables = [
    ['Recent 64-day contribution data', 64],
    ['Language distribution data', data.languages.length],
    ['Weekly contribution data', 8],
    ['Commit timing data', 31],
    ['Daily contribution data', 365],
  ] as const
  for (const [name, count] of tables) {
    const toggle = page.locator('summary').filter({ hasText: name })
    await toggle.focus()
    await page.keyboard.press('Enter')
    const table = page.getByRole('table', { name })
    await expect(table.getByRole('columnheader')).toHaveCount(2)
    await expect(table.getByRole('rowheader')).toHaveCount(count)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('region', { name, exact: true })).toBeFocused()
    if (count > 31) {
      await page.keyboard.press('End')
      await expect.poll(() => table.evaluate(el => el.parentElement!.scrollTop)).toBeGreaterThan(0)
    }
    if (name.includes('day contribution') || name.startsWith('Daily')) {
      await expect(table.getByRole('row').last()).toContainText('Unobserved')
      await expect(table.getByRole('row').nth(count - 2).getByRole('cell')).toHaveText('0')
      await expect(table.getByRole('rowheader').last()).toHaveText('2026-12-20')
    }
    if (name.startsWith('Weekly')) await expect(table.getByRole('row').last()).toContainText('6 of 7 days observed')
    if (name.startsWith('Language')) await expect(table).toContainText('TypeScript62%')
    if (name.startsWith('Commit')) {
      await expect(table.getByRole('row').filter({ hasText: '14:00' })).toContainText('12')
      await expect(table.getByRole('row').filter({ hasText: 'Wed' })).toContainText('10')
    }
    await page.keyboard.press('Shift+Tab')
    await expect(toggle).toBeFocused()
    await page.keyboard.press('Space')
    await expect(table).toHaveCount(0)
  }
})

test('ARS-AUD-026 heading levels, 24px targets and contrast on the rendered dashboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/u/alice')
  await expect(page.locator('#share-card')).toBeVisible()
  const headingLevels = await page.getByRole('heading').evaluateAll(nodes => nodes.map(node => Number(node.tagName.slice(1))))
  expect(headingLevels[0]).toBe(1)
  expect(headingLevels.filter(level => level === 1)).toHaveLength(1)
  for (let i = 1; i < headingLevels.length; i++) expect(headingLevels[i]).toBeLessThanOrEqual(headingLevels[i - 1] + 1)
  const targets = page.locator('.profileName a, .textLink, .chartData summary, .footerTextLink, .privacyBtn, .previewExploreBtn, .footerLegal button')
  for (const target of await targets.all()) {
    const box = await target.boundingBox()
    const targetName = await target.evaluate(el => el.className || el.textContent || el.tagName)
    expect(box?.width, targetName).toBeGreaterThanOrEqual(24)
    expect(box?.height, targetName).toBeGreaterThanOrEqual(24)
  }
  const ratios = await page.evaluate(() => {
    function luminance(color: string) {
      const rgb = color.match(/[\d.]+/g)!.slice(0, 3).map(v => Number(v) / 255)
      const linear = rgb.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
    }
    return ['.shareFooter', '.profileName a', '.textLink', '.handle', '.chartData summary'].map(selector => {
      const element = document.querySelector(selector)!
      const foreground = luminance(getComputedStyle(element).color)
      let parent = element.parentElement!
      while (getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)') parent = parent.parentElement!
      const background = luminance(getComputedStyle(parent).backgroundColor)
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
    })
  })
  for (const ratio of ratios) expect(ratio, JSON.stringify(ratios)).toBeGreaterThanOrEqual(4.5)
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await page.locator('summary').last().focus()
    await expect(page.locator('summary').last()).toHaveCSS('outline-style', 'solid')
    // ResponsiveContainer updates the SVG on the next ResizeObserver delivery.
    await expect.poll(() => page.locator('.app, main').evaluateAll(nodes =>
      Math.max(...nodes.map(el => el.scrollWidth - el.clientWidth))
    ), { message: `Overflow at ${width}px` }).toBeLessThanOrEqual(1)
  }
  await page.getByRole('button', { name: 'Compare developers', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Compare developers')
})

test('ARS-AUD-034 and 035 rendered disclosures match profile search, service limits and session retention', async ({ page }) => {
  await page.goto('/register')
  await expect(page.locator('.cmAuthAllowance')).toContainText('guest search cap')
  await expect(page.locator('.cmAuthAllowance')).toContainText('API and service rate limits still apply')
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /guest search cap/)
  await page.goto('/terms')
  await expect(page.locator('article')).toContainText('API, summary and service rate limits still apply')
  await expect(page.locator('article')).toContainText('Only verified GitHub self-analysis with read:user')
  await expect(page.locator('article')).toContainText('Google and other public requests use the shared server token')
  await page.goto('/privacy')
  await expect(page.locator('article')).toContainText('GitHub username or profile URL')
  await expect(page.locator('article')).toContainText('public summaries are fresh for one hour')
  await expect(page.locator('article')).toContainText('Expired public entries may remain in memory until eviction')
  await expect(page.locator('article')).toContainText('may request fresh inputs from GitHub')
  await expect(page.locator('article')).toContainText('Previously copied session cookies can remain valid')
  await expect(page.locator('article')).toContainText('Only a verified read:user grant retains that token')
  await page.goto('/cookies')
  await expect(page.locator('article')).toContainText('The guest allowance uses session cookies')
  await expect(page.locator('article')).toContainText('Separate IP-based service limits still apply')
  await expect(page.locator('footer')).toContainText('repository maintenance status')
  await page.route('**/api/dashboard/limited', route => route.fulfill({
    status: 429, json: { error: 'GitHub limit reached', rateLimit: true, reset: 1800000000 },
  }))
  await page.goto('/u/limited')
  await expect(page.getByRole('alert')).toContainText('Rate limit window resets at')
  await expect(page.getByRole('alert')).toContainText('Only verified GitHub self-analysis with read:user')
  await expect(page.getByRole('alert')).toContainText('Google sign-in uses the public path')
  await expect(page.getByRole('alert')).not.toContainText('5,000')
  await expect(page.getByRole('alert').getByRole('link')).toHaveCount(2)
})

test('ARS-AUD-037 cold dashboard navigation keeps keyboard focus stable during session, data and chart loading', async ({ page, browserName }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.addInitScript(() => {
      if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return
      const entries: { time: number; value: number; sources: string[] }[] = []
      Object.assign(window, { shifts: entries })
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & { hadRecentInput: boolean; value: number; sources: { node: Element | null }[] }
          if (!shift.hadRecentInput) entries.push({
            time: shift.startTime, value: shift.value,
            sources: shift.sources.map(source => source.node?.className || source.node?.nodeName || 'unknown'),
          })
        }
      }).observe({ type: 'layout-shift', buffered: true })
    })
    await page.route('**/api/me', async route => {
      await new Promise(resolve => setTimeout(resolve, 150))
      await route.fulfill({ json: { user: null } })
    })
    await page.route('**/api/dashboard/**', async route => {
      await new Promise(resolve => setTimeout(resolve, 350))
      await route.fulfill({ json: buildRichMockDashboard('alice') })
    })
    await page.route('**/WeeklyTrendChart-*.js', async route => {
      await new Promise(resolve => setTimeout(resolve, 250))
      await route.continue()
    })
    await page.goto('/u/alice')
    const input = page.getByRole('textbox', { name: 'GitHub username or profile URL' })
    await input.focus()
    await expect(page.locator('.recharts-surface').first()).toBeVisible()
    await expect(input).toBeFocused()
    await page.evaluate(() => document.fonts.ready.then(() => true))
    if (browserName === 'chromium') {
      const shifts = await page.evaluate(() => (window as Window & {
        shifts?: { time: number; value: number; sources: string[] }[]
      }).shifts)
      expect(shifts).toBeDefined()
      let start = 0
      let last = 0
      let total = 0
      let largest = 0
      for (const shift of shifts!) {
        if (shift.time - last > 1000 || shift.time - start > 5000) {
          start = shift.time
          total = 0
        }
        total += shift.value
        largest = Math.max(total, largest)
        last = shift.time
      }
      expect(largest, JSON.stringify(shifts)).toBeLessThan(0.05)
    }
  }
})
