import { expect, test } from '@playwright/test'
import { buildRichMockDashboard } from './dashboardFixture'

test.beforeEach(async ({ context }) => {
  await context.route('**/api/me', route => route.fulfill({ json: { user: null } }))
  await context.route('**/api/search/consume', route => route.fulfill({ json: { allowed: true, searchesRemaining: 2 } }))
  await context.route('**/api/dashboard/**', route => {
    const login = new URL(route.request().url()).pathname.split('/').pop()!
    return route.fulfill({ json: buildRichMockDashboard(login) })
  })
})

test('ARS-AUD-013 coordinates guest searches across tabs until the first response settles', async ({ page, context }) => {
  const other = await context.newPage()
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let started!: () => void
  const ready = new Promise<void>(resolve => { started = resolve })
  let secondStarted = false
  await page.route('**/api/dashboard/alice', async route => {
    started()
    await gate
    await route.fulfill({ json: buildRichMockDashboard('alice') })
  })
  await other.route('**/api/dashboard/bob', route => {
    secondStarted = true
    return route.fulfill({ json: buildRichMockDashboard('bob') })
  })
  await page.goto('/u/alice')
  await ready
  try {
    await other.goto('/u/bob')
    await expect.poll(() => other.evaluate(async () => {
      const state = await navigator.locks.query()
      return state.pending?.some(lock => lock.name === 'arsenic-guest-search')
    })).toBe(true)
    expect(secondStarted).toBe(false)
  } finally {
    release()
  }
  await expect(page.locator('#share-card')).toBeVisible()
  await expect(other.locator('#share-card')).toBeVisible()
  expect(secondStarted).toBe(true)
})

test('ARS-AUD-012 displays summary quota exhaustion and permits a retry', async ({ page }) => {
  await page.route('**/api/summary/alice', route => route.fulfill({ json: { summary: 'Recovered summary' } }))
  await page.route('**/api/summary/alice', route => route.fulfill({
    status: 401, json: { error: 'Sign in with GitHub to continue.', loginRequired: true, authError: true }
  }), { times: 1 })
  await page.goto('/u/alice')
  await page.getByRole('button', { name: 'Generate summary' }).click()
  await expect(page.locator('.summaryErrorState')).toContainText('Sign in with GitHub')
  await page.locator('.summaryRetryBtn').click()
  await expect(page.locator('.summaryNarrative')).toHaveText('Recovered summary')
})

for (const [status, title, button] of [
  [429, 'GitHub API rate limit reached', 'Retry request'],
  [504, 'Request timed out', 'Retry search']
] as const) {
  test('ARS-AUD-017 recovers from a dashboard HTTP ' + status, async ({ page }) => {
    await page.route('**/api/dashboard/alice', route => route.fulfill({
      status, json: { error: title, rateLimit: status === 429, timeout: status === 504 }
    }), { times: 1 })
    await page.goto('/u/alice')
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    await page.getByRole('button', { name: button }).click()
    await expect(page.locator('#share-card')).toBeVisible()
  })
}
