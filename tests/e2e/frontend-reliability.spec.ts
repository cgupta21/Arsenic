import { expect, test, type Page } from '@playwright/test'
import { buildRichMockDashboard } from './dashboardFixture'

async function setup(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/me', route => route.fulfill({ json: { user: null } }))
  await page.route('**/api/search/consume', route => route.fulfill({ json: { allowed: true, searchesRemaining: 2 } }))
  await page.route('**/api/dashboard/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!
    return route.fulfill({ json: buildRichMockDashboard(name) })
  })
  await page.route('**/api/compare/**', route => {
    const [a, b] = new URL(route.request().url()).pathname.split('/').slice(-2)
    return route.fulfill({ json: { left: buildRichMockDashboard(a), right: buildRichMockDashboard(b) } })
  })
  return errors
}

async function hold(page: Page, path: string, data: object) {
  let release!: () => void
  let start!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const ready = new Promise<void>(resolve => { start = resolve })
  await page.route(path, async route => {
    start()
    await gate
    await route.fulfill({ json: data }).catch(() => {})
  }, { times: 1 })
  return { ready, release }
}

test('ARS-AUD-018 direct malformed paths survive refresh and history traversal', async ({ page }) => {
  const errors = await setup(page)
  const invalid = page.getByRole('alert').filter({ hasText: 'Invalid GitHub profile URL' })
  await page.goto('/u/%E0%A4%A')
  await expect(invalid).toBeVisible()
  await page.reload()
  await expect(invalid).toBeVisible()
  await page.getByRole('button', { name: 'Return to search' }).click()
  await expect(page.locator('#landing-search-input')).toBeVisible()
  await page.goBack()
  await expect(invalid).toBeVisible()
  await page.goForward()
  await expect(page.locator('#landing-search-input')).toBeVisible()
  for (const segment of ['%', '%25', '%2F', '%252F', 'a--b', 'a/b']) {
    await page.goto('/u/' + segment)
    await expect(invalid).toBeVisible()
  }
  await page.goto('/u/%40Alice/')
  await expect(page.locator('.handle')).toHaveText('@Alice')
  // The error page can render before the restored document finishes its session lookup.
  const session = page.waitForResponse(response => response.url().endsWith('/api/me') && response.ok())
  await page.goBack()
  await expect(invalid).toBeVisible()
  await session
  expect(errors).toEqual([])
})

test('ARS-AUD-021 a later Enter wins over a delayed preflight and history cancels a pending search', async ({ page }) => {
  const errors = await setup(page)
  await page.goto('/')
  const input = page.locator('#landing-search-input')
  const slow = await hold(page, '**/api/search/consume', { allowed: true })
  await input.fill('alice')
  await input.press('Enter')
  await slow.ready
  await input.fill('bob')
  await input.press('Enter')
  await expect(page.locator('.handle')).toHaveText('@bob')
  slow.release()
  await expect(page).toHaveURL(/\/u\/bob$/)
  const pending = await hold(page, '**/api/search/consume', { allowed: true })
  await page.locator('.searchBox input').fill('carol')
  await page.locator('.searchBox input').press('Enter')
  await pending.ready
  await page.goBack()
  await expect(input).toBeVisible()
  pending.release()
  await page.goForward()
  await expect(page.locator('.handle')).toHaveText('@bob')
  expect(errors).toEqual([])
})

for (const storage of ['blocked', 'full', 'malformed', 'object']) {
  test('ARS-AUD-021 searches with ' + storage + ' storage', async ({ page }) => {
    const errors = await setup(page)
    await page.addInitScript(mode => {
      if (mode === 'blocked') Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError') } })
      else if (mode === 'full') Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') }
      else localStorage.setItem('arsenic-recent-searches', mode === 'malformed' ? '{' : '{"a":"alice"}')
    }, storage)
    await page.goto('/')
    await page.locator('#landing-search-input').fill('alice')
    await page.locator('#landing-search-input').press('Enter')
    await expect(page.locator('.handle')).toHaveText('@alice')
    await expect(page.locator('.recentHint')).toContainText('alice')
    expect(errors).toEqual([])
  })
}

test('ARS-AUD-021 shows recoverable preflight and history errors', async ({ page }) => {
  const errors = await setup(page)
  await page.goto('/')
  const input = page.locator('#landing-search-input')
  await input.fill('alice')
  await page.route('**/api/search/consume', route => route.abort(), { times: 1 })
  await input.press('Enter')
  await expect(page.locator('#landing-search-error')).toContainText('check search availability')
  await page.evaluate(() => {
    const push = history.pushState
    history.pushState = () => {
      history.pushState = push
      throw new DOMException('Denied', 'SecurityError')
    }
  })
  await input.press('Enter')
  await expect(page.locator('#landing-search-error')).toContainText('Could not open')
  await input.press('Enter')
  await expect(page.locator('.handle')).toHaveText('@alice')
  expect(errors).toEqual([])
})

for (const [path, chunk] of [
  ['/compare', 'CompareView'], ['/privacy', 'PrivacyPolicy'], ['/terms', 'TermsOfService'],
  ['/cookies', 'CookiePolicy'], ['/u/alice', 'WeeklyTrendChart']
]) {
  test('ARS-AUD-022 recovers from a blocked ' + chunk + ' chunk', async ({ page }) => {
    await setup(page)
    await page.route('**/assets/' + chunk + '-*.js', route => route.abort(), { times: 1 })
    await page.goto(path)
    const alert = page.getByRole('alert').filter({ hasText: 'Reload to retry' })
    await expect(alert).toBeVisible()
    if (chunk === 'WeeklyTrendChart') await expect(page.locator('#share-card')).toBeVisible()
    await alert.getByRole('button', { name: 'Reload page' }).click()
    await expect(alert).toHaveCount(0)
    if (chunk === 'WeeklyTrendChart') await expect(page.locator('.cardWeeklyTrend svg').first()).toBeVisible()
    else if (chunk === 'CompareView') await expect(page.locator('.compareForm')).toBeVisible()
    else await expect(page.locator('main').getByRole('heading').first()).toBeVisible()
  })
}

test('ARS-AUD-022 rejects malformed dashboard and summary successes and retries', async ({ page }) => {
  const errors = await setup(page)
  await page.route('**/api/dashboard/alice', route => route.fulfill({ json: {} }), { times: 1 })
  await page.route('**/api/dashboard/alice', route => route.fulfill({ contentType: 'text/html', body: '<html>error</html>' }), { times: 1 })
  await page.goto('/u/alice')
  for (let i = 0; i < 2; i++) {
    await expect(page.getByRole('alert')).toContainText('invalid response')
    await expect(page.locator('#share-card')).toHaveCount(0)
    await page.getByRole('button', { name: 'Try again' }).click()
  }
  await expect(page.locator('#share-card')).toBeVisible()
  await page.route('**/api/summary/alice', route => route.fulfill({ json: { summary: 'Recovered' } }))
  await page.route('**/api/summary/alice', route => route.fulfill({ json: { summary: {} } }), { times: 1 })
  await page.locator('.generateSummaryBtn').click()
  await expect(page.locator('.summaryErrorState')).toContainText('invalid response')
  await page.locator('.summaryRetryBtn').click()
  await expect(page.locator('.summaryNarrative')).toHaveText('Recovered')
  expect(errors).toEqual([])
})

test('ARS-AUD-023 invalidates results on edits, failed requests and history changes', async ({ page }) => {
  const errors = await setup(page)
  await page.goto('/compare?a=alice&b=bob')
  const left = page.locator('#compare-left')
  const run = page.locator('.compareSubmitBtn')
  await run.click()
  await expect(page.locator('.compareColumn').first()).toContainText('@alice')
  await left.fill('missing')
  await expect(page.locator('.compareColumn')).toHaveCount(0)
  await page.route('**/api/compare/missing/bob', route => route.fulfill({ status: 404, json: { error: 'User not found.' } }))
  await run.click()
  await expect(page.getByRole('alert')).toContainText('User not found')
  await expect(page.locator('.compareColumn')).toHaveCount(0)
  await left.fill('carol')
  const old = await hold(page, '**/api/compare/carol/bob', { left: buildRichMockDashboard('carol'), right: buildRichMockDashboard('bob') })
  await run.click()
  await old.ready
  await left.fill('dave')
  await expect(run).toBeEnabled()
  await run.click()
  await expect(page.locator('.compareColumn').first()).toContainText('@dave')
  old.release()
  await page.goBack()
  await expect(left).toHaveValue('carol')
  await expect(page.locator('.compareColumn')).toHaveCount(0)
  await page.goForward()
  await expect(left).toHaveValue('dave')
  await run.click()
  await expect(page.locator('.compareColumn').first()).toContainText('@dave')
  await page.route('**/api/compare/dave/bob', route => route.fulfill({ json: { left: {} } }), { times: 1 })
  await run.click()
  await expect(page.getByRole('alert')).toContainText('invalid response')
  await expect(page.locator('.compareColumn')).toHaveCount(0)
  expect(errors).toEqual([])
})
