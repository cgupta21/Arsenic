import { expect, test, type Page, type Route } from '@playwright/test'
import { buildRichMockDashboard } from './dashboardFixture'

const owner = { id: 101, login: 'owner', name: 'Owner', avatar_url: '/assets/arsenic-mark.svg' }
const google = { id: 202, login: 'owner@example.test', name: 'Google user', avatar_url: '/assets/arsenic-mark.svg' }

function dashboard(login: string, privateData: boolean) {
  const data = buildRichMockDashboard(login)
  if (privateData) Object.assign(data.user, { id: owner.id })
  data.privateContributions = privateData
  data.contributions.privateContributionCount = privateData ? 7 : 0
  data.contributions.total = privateData ? 427 : 420
  return data
}

async function setup(page: Page) {
  let user: typeof owner | null = owner
  await page.route('**/api/me', route => route.fulfill({ json: {
    user, provider: user === owner ? 'github' : user ? 'google' : null,
    hasPrivateContributionsScope: user === owner,
  } }))
  await page.route('**/auth/logout', route => {
    user = null
    return route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/dashboard/**', route => {
    const login = new URL(route.request().url()).pathname.split('/').pop()!
    return route.fulfill({ json: dashboard(login, user === owner && login === owner.login) })
  })
  await page.route('**/api/summary/**', route => route.fulfill({
    json: user === owner ? { summary: 'Private summary 427', privateSubjectId: owner.id } : { summary: 'Public summary 420' },
  }))
  await page.route('**/api/compare/**', route => route.fulfill({
    json: { left: dashboard('owner', user === owner), right: dashboard('other', false) },
  }))
  return (next: typeof owner | null) => { user = next }
}

test('ARS-AUD-001 sign-out clears private totals, summary and export target across history', async ({ page }) => {
  await setup(page)
  await page.goto('/u/owner')
  await expect(page.locator('.rateBar')).toContainText('(+7)')
  await expect(page.locator('#share-card')).toContainText('427')
  await page.getByRole('button', { name: 'Generate summary' }).click()
  await expect(page.locator('.summaryNarrative')).toContainText('Private summary')
  await page.locator('.accountBtn').click()
  await expect(page.locator('.authBtn').first()).toBeVisible()
  await expect(page.locator('#share-card')).toContainText('420', { timeout: 2500 })
  await expect(page.locator('.heatmapMeta')).toContainText('420')
  await expect(page.locator('.summaryNarrative')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Copy summary' })).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('427')
  await page.locator('.textLink').filter({ hasText: 'Compare developers' }).click()
  await page.goBack()
  await expect(page.locator('#share-card')).toContainText('420')
  await page.goForward()
  await expect(page.locator('.compareForm')).toBeVisible()
  await page.goBack()
  await expect(page.locator('#share-card')).toContainText('420')
})
async function holdResponse(page: Page, path: string, body: object) {
  let release!: () => void
  let started!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const ready = new Promise<void>(resolve => { started = resolve })
  const handler = async (route: Route) => {
    started()
    await gate
    await route.fulfill({ json: body }).catch(() => {})
  }
  await page.route(path, handler, { times: 1 })
  return { ready, release }
}

test('ARS-AUD-001 discards a private dashboard response still pending at logout', async ({ page }) => {
  await setup(page)
  const pending = await holdResponse(page, '**/api/dashboard/owner', dashboard('owner', true))
  await page.goto('/u/owner')
  await pending.ready
  await page.locator('.accountBtn').click()
  await expect(page.locator('#share-card')).toContainText('420')
  pending.release()
  await expect(page.locator('.rateBar')).not.toContainText('(+7)')
  await expect(page.locator('body')).not.toContainText('427')
})

test('ARS-AUD-001 clears comparison results and invalidates a delayed response on sign-out', async ({ page }) => {
  await setup(page)
  await page.goto('/compare')
  await page.locator('#compare-left').fill('owner')
  await page.locator('#compare-right').fill('other')
  await page.locator('.compareSubmitBtn').click()
  await expect(page.locator('.compareColumn').first()).toContainText('427')
  const pending = await holdResponse(page, '**/api/compare/**', {
    left: dashboard('owner', true), right: dashboard('other', false),
  })
  await page.locator('.compareSubmitBtn').click()
  await pending.ready
  await page.locator('.accountBtn').click()
  await expect(page.locator('.compareColumn')).toHaveCount(0)
  pending.release()
  await expect(page.locator('.authBtn').first()).toBeVisible()
  await page.locator('.compareSubmitBtn').click()
  await expect(page.locator('.compareColumn').first()).toContainText('420')
  await expect(page.locator('body')).not.toContainText('427')
})

test('ARS-AUD-001 prevents a pending private summary from repopulating the public view', async ({ page }) => {
  await setup(page)
  await page.goto('/u/owner')
  const pending = await holdResponse(page, '**/api/summary/owner', { summary: 'Old private narrative' })
  await page.locator('.generateSummaryBtn').click()
  await pending.ready
  await page.locator('.accountBtn').click()
  await expect(page.locator('#share-card')).toContainText('420')
  pending.release()
  await page.locator('.generateSummaryBtn').click()
  await expect(page.locator('.summaryNarrative')).toHaveText('Public summary 420')
  await expect(page.locator('body')).not.toContainText('Old private narrative')
})

test('ARS-AUD-001 invalidates both pending exports before rasterization after logout', async ({ page }) => {
  await setup(page)
  for (const format of ['PNG', 'PDF']) {
    await page.goto('/u/owner')
    await expect(page.locator('#share-card')).toContainText('427')
    const pending = await holdResponse(page, '**/pending-avatar.png', {})
    await page.evaluate(() => {
      const img = document.createElement('img')
      img.src = '/pending-avatar.png'
      document.getElementById('share-card')!.append(img)
    })
    await pending.ready
    const exports: string[] = []
    const markExport = (url: string) => { if (/html2canvas|jspdf/.test(url)) exports.push(url) }
    page.on('request', req => markExport(req.url()))
    await page.getByRole('button', { name: new RegExp('Export profile card as ' + format) }).click()
    await expect(page.locator('.exportActions')).toContainText('Exporting')
    await page.locator('.accountBtn').click()
    await expect(page.locator('#share-card')).toContainText('420')
    pending.release()
    await expect(page.locator('.exportActions')).not.toContainText('Exporting')
    expect(exports).toEqual([])
    if (format === 'PNG') await setup(page)
  }
})

test('ARS-AUD-001 clears private views before history restoration and rechecks changed identities', async ({ page }) => {
  const setUser = await setup(page)
  await page.goto('/u/owner')
  await expect(page.locator('#share-card')).toContainText('427')
  setUser(google)
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  await expect(page.locator('#share-card')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await expect(page.locator('.accountBtn')).toContainText('Google')
  await expect(page.locator('#share-card')).toContainText('420')
  await expect(page.locator('body')).not.toContainText('427')
})

test('ARS-AUD-003 rejects a stale private response after Google replaces GitHub', async ({ page }) => {
  const setUser = await setup(page)
  setUser(google)
  await page.route('**/api/dashboard/owner', route => route.fulfill({ json: dashboard('owner', true) }))
  await page.goto('/u/owner')
  await expect(page.locator('.accountBtn')).toContainText('Google')
  await expect(page.locator('[role=alert]')).toContainText('Private profile unavailable')
  await expect(page.locator('#share-card')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('427')
})

test('ARS-AUD-007 reauthenticates an expired session without a guest-quota prompt', async ({ page }) => {
  const setUser = await setup(page)
  await page.goto('/u/owner')
  await expect(page.locator('#share-card')).toContainText('427')
  await page.route('**/api/summary/owner', route => {
    setUser(null)
    return route.fulfill({ status: 401, json: { sessionExpired: true, authError: true, error: 'GitHub authentication expired.' } })
  })
  await page.locator('.generateSummaryBtn').click()
  await expect(page.locator('.authBtn').first()).toBeVisible()
  await expect(page.locator('#share-card')).toContainText('420')
  await expect(page.locator('.loginPrompt')).toHaveCount(0)
  await expect(page.locator('.toast')).toContainText('Please sign in again')
})

test('ARS-AUD-001 does not restore a late identity response after sign-out', async ({ page }) => {
  await setup(page)
  await page.goto('/u/owner')
  await expect(page.locator('#share-card')).toContainText('427')
  const pending = await holdResponse(page, '**/api/me', { user: owner, provider: 'github', hasPrivateContributionsScope: true })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await pending.ready
  await page.locator('.accountBtn').click()
  await expect(page.locator('#share-card')).toContainText('420')
  pending.release()
  await expect(page.locator('.authBtn').first()).toBeVisible()
  await expect(page.locator('body')).not.toContainText('427')
})

test('ARS-AUD-020 clears a delayed summary when the subject changes', async ({ page }) => {
  await setup(page)
  await page.goto('/u/owner')
  const pending = await holdResponse(page, '**/api/summary/owner', { summary: 'Stale owner summary' })
  await page.locator('.generateSummaryBtn').click()
  await pending.ready
  await page.locator('.searchBox input').fill('other')
  await page.locator('.searchBox input').press('Enter')
  await expect(page.locator('.handle')).toHaveText('@other')
  pending.release()
  await expect(page.locator('.generateSummaryBtn')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('Stale owner summary')
})

test('ARS-AUD-011 only displays approved authentication messages', async ({ page }) => {
  const setUser = await setup(page)
  setUser(null)
  await page.goto('/register?auth_error=fixture-private-marker')
  await expect(page.locator('[role=alert]')).toContainText('Authentication was not completed')
  await expect(page.locator('body')).not.toContainText('fixture-private-marker')
  await expect(page).toHaveURL(/\/register$/)
})

test('ARS-AUD-001 keeps private views hidden when logout cannot be confirmed', async ({ page }) => {
  await setup(page)
  await page.goto('/u/owner')
  await expect(page.locator('#share-card')).toContainText('427')
  await page.route('**/auth/logout', route => route.fulfill({ status: 500, json: { error: 'fixture-private-marker' } }), { times: 1 })
  await page.locator('.accountBtn').click()
  await expect(page.getByRole('button', { name: 'Retry sign-out' })).toBeVisible()
  await expect(page.locator('#share-card')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('fixture-private-marker')
  await page.getByRole('button', { name: 'Retry sign-out' }).click()
  await expect(page.locator('#share-card')).toContainText('420')
})

test('ARS-AUD-001 removes private data from an already open tab when another tab signs out', async ({ page, context }) => {
  const setUser = await setup(page)
  const second = await context.newPage()
  await setup(second)
  await page.goto('/u/owner')
  await second.goto('/u/owner')
  await expect(page.locator('#share-card')).toContainText('427')
  await expect(second.locator('#share-card')).toContainText('427')
  setUser(null)
  await second.locator('.accountBtn').click()
  await expect(page.locator('#share-card')).toContainText('420')
  await expect(page.locator('body')).not.toContainText('427')
  await second.close()
})

test('ARS-AUD-001 prevents a delayed rasterization from downloading an obsolete card', async ({ page }) => {
  await setup(page)
  await page.goto('/u/owner')
  await expect(page.locator('#share-card')).toContainText('427')
  const downloads: string[] = []
  page.on('download', file => downloads.push(file.suggestedFilename()))
  await page.route('**/assets/html2canvas-*.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export default async function() {
      window.dispatchEvent(new Event('render-start'))
      await new Promise(resolve => window.addEventListener('render-done', resolve, { once: true }))
      const canvas = document.createElement('canvas')
      canvas.width = 100
      canvas.height = 100
      return canvas
    }`,
  }))
  await page.evaluate(() => window.addEventListener('render-start', () => {
    document.body.dataset.renderStarted = 'yes'
  }, { once: true }))
  await page.locator('.exportActions button').first().click()
  await expect(page.locator('body')).toHaveAttribute('data-render-started', 'yes')
  await page.locator('.accountBtn').click()
  await expect(page.locator('#share-card')).toContainText('420')
  await page.evaluate(() => window.dispatchEvent(new Event('render-done')))
  await expect(page.locator('.exportActions')).not.toContainText('Exporting')
  expect(downloads).toEqual([])
})

test('ARS-AUD-020 updates copy and refresh to the current subject after a failed prior summary', async ({ page }) => {
  await setup(page)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { document.body.dataset.copied = text } }
    })
  })
  await page.goto('/u/owner')
  const pending = await holdResponse(page, '**/api/summary/owner', { summary: 'Outdated owner summary' })
  await page.locator('.generateSummaryBtn').click()
  await pending.ready
  await page.locator('.searchBox input').fill('other')
  await page.locator('.searchBox input').press('Enter')
  await expect(page.locator('.handle')).toHaveText('@other')
  await page.route('**/api/summary/other', route => route.fulfill({ json: { summary: 'Current other summary' } }))
  await page.locator('.generateSummaryBtn').click()
  pending.release()
  await page.locator('.refreshSummaryBtn').click()
  await page.locator('.copySummaryBtn').click()
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'Current other summary')
  await expect(page.locator('.summaryNarrative')).toHaveText('Current other summary')
})

test('ARS-AUD-004 rejects stale data for a different subject with the same login', async ({ page }) => {
  await setup(page)
  const other = dashboard('owner', true)
  Object.assign(other.user, { id: 202 })
  await page.route('**/api/dashboard/owner', route => route.fulfill({ json: other }))
  await page.goto('/u/owner')
  await expect(page.locator('[role=alert]')).toContainText('Private profile unavailable')
  await expect(page.locator('#share-card')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('427')
})
