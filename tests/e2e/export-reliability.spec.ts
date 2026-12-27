import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { buildRichMockDashboard } from './dashboardFixture'

async function openCard(page: Page, avatar: string, displayName?: string) {
  await page.route('**/api/me', route => route.fulfill({ json: { user: null } }))
  await page.route('**/api/dashboard/**', route => {
    const data = buildRichMockDashboard('alice')
    data.user.avatar_url = avatar
    if (displayName) data.user.name = displayName
    return route.fulfill({ json: data })
  })
  await page.goto('/u/alice')
  await expect(page.locator('#share-card')).toBeVisible()
  await page.locator('#share-card img').evaluateAll(images => Promise.all(images.map(img => (img as HTMLImageElement).decode())))
}

function button(page: Page, format: 'png' | 'pdf') {
  return page.getByRole('button', { name: new RegExp('Export profile card as ' + format, 'i') })
}

async function downloadFile(page: Page, info: TestInfo, format: 'png' | 'pdf', label: string) {
  const card = await page.locator('#share-card').boundingBox()
  const pending = page.waitForEvent('download', { timeout: 15000 })
  await button(page, format).click()
  const download = await pending
  expect(await download.failure()).toBeNull()
  expect(download.suggestedFilename()).toBe('arsenic-developer-card.' + format)
  const path = info.outputPath(label + '.' + format)
  await download.saveAs(path)
  const bytes = await readFile(path)
  await expect(button(page, 'png')).toBeEnabled()
  await expect(button(page, 'pdf')).toBeEnabled()
  expect(bytes.length).toBeGreaterThan(1000)
  if (format === 'pdf') {
    expect(bytes.toString('ascii', 0, 5)).toBe('%PDF-')
    expect(bytes.toString('ascii').trimEnd()).toMatch(/%%EOF$/)
    expect(bytes.toString('latin1')).toContain('/Subtype /Image')
  } else {
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    const png = await page.evaluate(async data => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + data
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      const pixels = ctx.getImageData(0, 0, image.width, image.height).data
      let bright = 0
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 150 && pixels[i + 1] > 120) bright++
      return { width: image.width, height: image.height, bright }
    }, bytes.toString('base64'))
    expect(png.width).toBeCloseTo(card!.width * 2, -1)
    expect(png.height).toBeCloseTo(card!.height * 2, -1)
    expect(png.bright).toBeGreaterThan(100)
  }
}

for (const [label, avatar] of [['png-avatar', '/assets/icon-192.png'], ['svg-avatar', '/assets/arsenic-mark.svg']]) {
  test('ARS-AUD-024 downloads readable PNG and PDF with ' + label, async ({ page }, info) => {
    await openCard(page, avatar)
    await downloadFile(page, info, 'png', label)
    await downloadFile(page, info, 'pdf', label)
  })
}

test('ARS-AUD-045 exports markup-like display names as literal profile text', async ({ page }, info) => {
  const name = '<b>Ali & Co</b>'
  await openCard(page, '/assets/icon-192.png', name)
  const heading = page.locator('#share-card h3')
  await expect(heading).toHaveText(name)
  await expect(heading.locator('*')).toHaveCount(0)
  await downloadFile(page, info, 'png', 'literal-name')
  await downloadFile(page, info, 'pdf', 'literal-name')
})

test('ARS-AUD-024 restores both controls after a stalled image then retries', async ({ page }, info) => {
  await openCard(page, '/assets/icon-192.png')
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/delayed.png', async route => {
    await gate
    await route.abort().catch(() => {})
  })
  await page.locator('#share-card').evaluate(card => {
    const image = document.createElement('img')
    image.src = '/delayed.png'
    card.appendChild(image)
  })
  try {
    await button(page, 'png').click()
    await expect(button(page, 'pdf')).toBeDisabled()
    await expect(page.locator('.exportError')).toContainText('PNG export failed')
    await expect(button(page, 'png')).toBeEnabled()
    await expect(button(page, 'pdf')).toBeEnabled()
  } finally {
    release()
  }
  await page.locator('#share-card img').last().evaluate(img => img.remove())
  await downloadFile(page, info, 'png', 'retry')
})

test('ARS-AUD-024 handles a broken image and denied sharing with a download fallback', async ({ page }, info) => {
  await openCard(page, '/assets/icon-192.png')
  await page.route('**/broken.png', route => route.fulfill({ status: 404 }))
  await page.locator('#share-card').evaluate(card => {
    const image = document.createElement('img')
    image.src = '/broken.png'
    card.appendChild(image)
  })
  await button(page, 'pdf').click()
  await expect(page.locator('.exportError')).toContainText('PDF export failed')
  await page.locator('#share-card img').last().evaluate(img => img.remove())
  await page.evaluate(() => {
    const match = window.matchMedia.bind(window)
    window.matchMedia = query => query === '(pointer: coarse)' ? { matches: true } as MediaQueryList : match(query)
    Object.defineProperty(navigator, 'canShare', { value: () => true })
    Object.defineProperty(navigator, 'share', { value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) })
  })
  await downloadFile(page, info, 'pdf', 'denied')
})

test('ARS-AUD-024 recovers from a stalled encoder and retries without a late download', async ({ page }, info) => {
  await openCard(page, '/assets/icon-192.png')
  const downloads: string[] = []
  page.on('download', file => downloads.push(file.suggestedFilename()))
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      HTMLCanvasElement.prototype.toBlob = original
      setTimeout(() => callback(new Blob(['late'])), 5000)
    }
  })
  await button(page, 'png').click()
  await expect(page.locator('.exportError')).toContainText('PNG export failed')
  await downloadFile(page, info, 'png', 'encoder-retry')
  await expect.poll(() => downloads).toEqual(['arsenic-developer-card.png'])
})


test('ARS-AUD-024 times out a stalled font wait and restores controls', async ({ page }, info) => {
  await openCard(page, '/assets/arsenic-mark.svg')
  await page.evaluate(() => {
    Object.defineProperty(document.fonts, 'ready', { configurable: true, value: new Promise(() => {}) })
  })
  await button(page, 'png').click()
  await expect(page.locator('.exportError')).toContainText('PNG export failed')
  await expect(button(page, 'pdf')).toBeEnabled()
  await page.evaluate(() => { Reflect.deleteProperty(document.fonts, 'ready') })
  await downloadFile(page, info, 'png', 'font-retry')
})

test('ARS-AUD-024 bounds a stalled renderer and removes its clone', async ({ page }, info) => {
  await openCard(page, '/assets/icon-192.png')
  await page.route('**/assets/html2canvas-*.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `let first = true
    export default async function(...args) {
      if (!first) {
        const real = await import(import.meta.url + '?retry')
        return real.default(...args)
      }
      first = false
      const frame = document.createElement('iframe')
      frame.className = 'html2canvas-container'
      document.body.appendChild(frame)
      return new Promise(() => {})
    }`
  }), { times: 1 })
  await button(page, 'png').click()
  await expect(page.locator('.exportError')).toContainText('PNG export failed', { timeout: 12000 })
  await expect(page.locator('iframe.html2canvas-container')).toHaveCount(0)
  await expect(button(page, 'png')).toBeEnabled()
  await downloadFile(page, info, 'png', 'renderer-retry')
})

test('ARS-AUD-024 terminates stalled PDF serialization and permits a second attempt', async ({ page }, info) => {
  await openCard(page, '/assets/icon-192.png')
  await page.route('**/assets/pdfWorker-*.js', route => route.fulfill({
    contentType: 'text/javascript', body: 'self.onmessage = () => {}'
  }), { times: 1 })
  await button(page, 'pdf').click()
  await expect(page.locator('.exportError')).toContainText('PDF export failed', { timeout: 12000 })
  await expect(button(page, 'png')).toBeEnabled()
  await expect(button(page, 'pdf')).toBeEnabled()
  await downloadFile(page, info, 'pdf', 'worker-retry')
})
