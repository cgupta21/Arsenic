import { defineConfig, devices } from '@playwright/test'
import { existsSync } from 'node:fs'

const cachedChromium = 'C:\\Users\\gupta\\AppData\\Local\\ms-playwright\\chromium-1259\\chrome-win64\\chrome.exe'
const cachedFirefox = 'C:\\Users\\gupta\\AppData\\Local\\ms-playwright\\firefox-1586\\firefox\\firefox.exe'
const cachedWebkit = 'C:\\Users\\gupta\\AppData\\Local\\ms-playwright\\webkit-2405\\Playwright.exe'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 2,
  timeout: 30_000,
  expect: {
    timeout: 7_000,
  },
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: existsSync(cachedChromium) ? { executablePath: cachedChromium } : undefined,
      },
    },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: existsSync(cachedFirefox) ? { executablePath: cachedFirefox } : undefined,
      },
    },
    {
      name: 'webkit',
      use: {
        ...devices['Desktop Safari'],
        launchOptions: existsSync(cachedWebkit) ? { executablePath: cachedWebkit } : undefined,
      },
    },
  ],
  webServer: process.env.PW_EXTERNAL_SERVER
    ? undefined
    : {
        command: 'node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4173 --strictPort',
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: false,
        timeout: 30_000,
      },
})
