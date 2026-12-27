import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { LandingPage } from '../client/src/components/LandingPage'
import { RegisterPage } from '../client/src/components/RegisterPage'
// @ts-expect-error – server/index.js is plain JS without declaration files
import app from '../server/index.js'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

function inProcessFetch(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ status: number; json: () => Record<string, unknown>; headers: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      ;(app as (req: unknown, res: unknown) => void)(req, res)
    })
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      const url = `http://127.0.0.1:${port}${path}`
      fetch(url, {
        method: options.method ?? 'GET',
        headers: {
          Origin: 'http://127.0.0.1:5173',
          ...(options.headers ?? {}),
        },
        body: options.body,
      })
        .then(async (r) => {
          const text = await r.text()
          const hdrs: Record<string, string> = {}
          r.headers.forEach((value, key) => {
            hdrs[key] = value
          })
          resolve({
            status: r.status,
            json: () => {
              try {
                return JSON.parse(text) as Record<string, unknown>
              } catch {
                return { raw: text }
              }
            },
            headers: hdrs,
          })
        })
        .catch(reject)
        .finally(() => server.close())
    })
    server.on('error', reject)
  })
}

describe('Arsenic Capsule Minimalism Landing & Registration Flow', () => {
  const rootDir = resolve(__dirname, '..')
  const appCode = readFileSync(resolve(rootDir, 'client/src/App.tsx'), 'utf-8')
  const landingCss = readFileSync(resolve(rootDir, 'client/src/landing.css'), 'utf-8')
  const stylesCss = readFileSync(resolve(rootDir, 'client/src/styles.css'), 'utf-8')

  const landingHtml = renderToStaticMarkup(
    React.createElement(LandingPage, {
      onSearch: () => {},
      onCompare: () => {},
      onExplore: () => {},
      onOpenPrivacy: () => {},
    })
  )

  const registerHtml = renderToStaticMarkup(
    React.createElement(RegisterPage, {
      onBackToHome: () => {},
      onTryFree: () => {},
      onOpenPrivacy: () => {},
      onOpenTerms: () => {},
    })
  )

  describe('1. Landing Page Structure, Branding, and Content', () => {
    it('renders compact capsule landing navigation with Logo, Explore, Compare, and single Sign in entry point', () => {
      expect(appCode).toContain('cmTopbarPill')
      expect(appCode).toContain('src="/assets/arsenic-logo.svg"')
      expect(appCode).toContain('Explore')
      expect(appCode).toContain('Compare')
      expect(appCode).toContain('Sign in')
      expect(appCode).toContain('id="primary-navigation"')
      // Ensure landing nav does not duplicate separate Google/GitHub buttons
      const landingHeaderSlice = appCode.slice(
        appCode.indexOf('className="cmTopbarWrap"'),
        appCode.indexOf('<header className="topbar"')
      )
      expect(landingHeaderSlice).not.toContain('/auth/google')
      expect(landingHeaderSlice).not.toContain('/auth/github')
    })

    it('renders approved hero headline "Beyond the commits." and supporting copy', () => {
      expect(landingHtml).toContain('Beyond the commits.')
      expect(landingHtml).toContain(
        'Understand developer activity, repositories and contribution patterns.'
      )
    })

    it('renders capsule profile search bar with Analyze action, free search allowance, and example suggestions', () => {
      expect(landingHtml).toContain('role="search"')
      expect(landingHtml).toContain('aria-label="Developer profile search"')
      expect(landingHtml).toContain('id="landing-search-input"')
      expect(landingHtml).toContain('GitHub username or profile URL')
      expect(landingHtml).toContain('Analyze')
      expect(landingHtml).toContain('3 free searches · No account required')
      expect(landingHtml).toContain('@cgupta21')
      expect(landingHtml).toContain('@torvalds')
      expect(landingHtml).toContain('@octocat')
    })

    it('renders lightweight sample contribution visualization clearly labeled as a sample', () => {
      expect(landingHtml).toContain('Contribution activity')
      expect(landingHtml).toContain('Sample')
      expect(landingHtml).toContain('Illustrative pattern')
      // Must not render the heavy full dashboard overview card on the landing page
      expect(landingHtml).not.toContain('dashboardPreviewCard')
    })

    it('covers developer activity analytics, repository insights, comparison, and read-only privacy concisely', () => {
      expect(landingHtml).toContain('Developer activity analytics')
      expect(landingHtml).toContain('Repository insights')
      expect(landingHtml).toContain('Developer comparison')
      expect(landingHtml).toContain('Read-only access and privacy')
    })

    it('does not invent unverified customer counts, fake star ratings, or testimonials', () => {
      expect(landingHtml).not.toContain('Loved by 2,000+ creators')
      expect(landingHtml).not.toContain('★★★★★')
      expect(landingHtml).not.toContain('Sarah Chen')
      expect(landingHtml).not.toContain('Product Manager, Linear')
    })
  })

  describe('2. Single-Column Registration / Sign-In Page (/register)', () => {
    it('app routeState parses /register route mode', () => {
      expect(appCode).toContain("path === '/register'")
      expect(appCode).toContain("mode: 'register'")
    })

    it('renders required heading, subtitle, logo, and Back to home action', () => {
      expect(registerHtml).toContain('Back to home')
      expect(registerHtml).toContain('/assets/arsenic-logo.svg')
      expect(registerHtml).toContain('Welcome to Arsenic.')
      expect(registerHtml).toContain('Your developer intelligence workspace.')
    })

    it('renders GitHub (primary) and Google OAuth capsule links pointing to canonical endpoints', () => {
      expect(registerHtml).toContain('Continue with GitHub')
      expect(registerHtml).toContain('href="/auth/github"')
      expect(registerHtml).toContain('Continue with Google')
      expect(registerHtml).toContain('href="/auth/google"')
      // GitHub appears before Google as the primary provider
      expect(registerHtml.indexOf('Continue with GitHub')).toBeLessThan(
        registerHtml.indexOf('Continue with Google')
      )
    })

    it('renders subtle OR separator, Continue as guest button, accurate allowance note, and legal links', () => {
      expect(registerHtml).toContain('role="separator"')
      expect(registerHtml).toContain('OR')
      expect(registerHtml).toContain('Continue as guest')
      expect(registerHtml).toContain('3 free guest searches without an account')
      expect(registerHtml).toContain('API and service rate limits still apply')
      expect(registerHtml).toContain('Privacy Policy')
      expect(registerHtml).toContain('Terms of Service')
    })

    it('removes redundant marketing column, duplicate sign-in prompts, and unsupported quota claims', () => {
      expect(registerHtml).not.toContain('Already have an account?')
      expect(registerHtml).not.toContain('5,000 Requests/Hour')
      expect(registerHtml).not.toContain('Developer Tier Access')
      expect(registerHtml).not.toContain('type="password"')
      expect(registerHtml).not.toContain('confirmPassword')
    })

    it('handles OAuth cancellation and configuration error query parameters cleanly', () => {
      const registerSource = readFileSync(resolve(rootDir, 'client/src/components/RegisterPage.tsx'), 'utf-8')
      expect(registerSource).toContain('auth_error')
      expect(registerSource).toContain('google_denied')
      expect(registerSource).toContain('github_denied')
      expect(registerSource).toContain('not_configured')
      expect(registerSource).toContain('role="alert"')
    })
  })

  describe('3. Navigation, Auth Routes & Popstate Behaviour', () => {
    it('does not render duplicate topbar on /register', () => {
      expect(appCode).toContain("route.mode === 'register' ? null")
    })

    it('preserves dashboard/compare navigation and popstate history handling', () => {
      expect(appCode).toContain("pushRoute('/register')")
      expect(appCode).toContain('pushRoute(`/u/${encodeURIComponent(fallbackUser)}`)')
      expect(appCode).toContain("window.addEventListener('popstate', handler)")
      expect(appCode).toContain("window.removeEventListener('popstate', handler)")
    })

    it('preserves Google and GitHub OAuth links in non-landing dashboard/compare header', () => {
      expect(appCode).toMatch(/href="\/auth\/google"[\s\S]*?title="Google Sign in"/)
      expect(appCode).toMatch(/href="\/auth\/github"[\s\S]*?title="Sign in with GitHub"/)
    })
  })

  describe('4. Preservation of Three Free Guest Searches', () => {
    it('showcase profile check preserves full 3 search allowance', async () => {
      const res = await inProcessFetch('/api/search/consume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'cgupta21' }),
      })
      expect(res.status).toBe(200)
      expect(res.json().allowed).toBe(true)
      expect(res.json().searchesRemaining).toBe(3)
    })

  })

  describe('5. Capsule Design Tokens, Contrast & Accessibility', () => {
    it('defines brand colours and capsule design tokens in styles.css', () => {
      expect(stylesCss).toContain('--terracotta: #C96A45')
      expect(stylesCss).toContain('--sage: #87966A')
      expect(stylesCss).toContain('--sand: #E5D3B3')
      expect(stylesCss).toContain('--ink: #11110F')
      expect(stylesCss).toContain('--radius-pill: 999px')
      expect(stylesCss).toContain('--control-h-auth: 52px')
      expect(stylesCss).toContain('--control-h-search: 58px')
    })

    it('uses accessible focus indicators and reduced-motion rules', () => {
      expect(landingCss).toContain(':focus-visible')
      expect(landingCss).toContain('@media (prefers-reduced-motion: reduce)')
    })

    it('provides responsive rules covering desktop through 320px narrow screens', () => {
      expect(landingCss).toContain('@media (max-width: 768px)')
      expect(landingCss).toContain('@media (max-width: 520px)')
      expect(landingCss).toContain('@media (max-width: 360px)')
    })
  })
})
