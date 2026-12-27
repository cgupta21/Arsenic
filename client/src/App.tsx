import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import {
  Activity, AlertTriangle, ArrowUpRight, BarChart3, CalendarDays, CheckCircle2,
  CircleDot, Code2, FolderGit2, Github, Globe2, LogIn, LogOut, Menu,
  RefreshCw, Search, SearchX, ShieldCheck, Sparkles, Users, WifiOff, X,
} from 'lucide-react'
import type { Dashboard } from './types'
import { buildInsights, compactNumber, contributionLabel, formatDate, relativeDays } from './lib/analytics'
import { consumeGuestSearch, generateSummary, useDashboard, type SessionIdentity } from './hooks/useDashboard'
import { useSession } from './hooks/useSession'
import { normalizeGithubInput, profileSegment, recentHandles } from './lib/normalizeGithubInput'
import { ChartData } from './components/ChartData'
import { Modal } from './components/Modal'
import { RouteBoundary } from './components/RouteBoundary'
import { weeklyBins } from '../../shared/observations'
import { ContributionHeatmap, dashboardDays } from './components/ContributionHeatmap'
import { ExportButtons } from './components/ExportButtons'
import { RepoCard } from './components/RepoCard'
import { ScoreBreakdown } from './components/ScoreBreakdown'
import { TimingPatterns } from './components/TimingPatterns'
import { LandingPage } from './components/LandingPage'
import { RegisterPage } from './components/RegisterPage'
import { DeveloperIntelligenceOverview } from './components/DeveloperIntelligenceOverview'
import { DeveloperSummaryCard } from './components/DeveloperSummaryCard'

const WeeklyTrendChart = lazy(() => import('./components/WeeklyTrendChart'))
const CompareView = lazy(() => import('./components/CompareView').then((m) => ({ default: m.CompareView })))
const PrivacyPolicy = lazy(() => import('./components/legal/PrivacyPolicy').then((m) => ({ default: m.PrivacyPolicy })))
const TermsOfService = lazy(() => import('./components/legal/TermsOfService').then((m) => ({ default: m.TermsOfService })))
const CookiePolicy = lazy(() => import('./components/legal/CookiePolicy').then((m) => ({ default: m.CookiePolicy })))

function RouteFallback() {
  return (
    <div className="loading" role="status">
      <span className="pulseDot" /> Loading…
    </div>
  )
}

const fallbackUser = 'cgupta21'

/** Minimal SVG Google logo using official brand colours. */
function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>
  )
}

function routeState() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/'
  if (path === '/privacy') {
    return { mode: 'privacy' as const, username: '', left: '', right: '' }
  }
  if (path === '/terms') {
    return { mode: 'terms' as const, username: '', left: '', right: '' }
  }
  if (path === '/cookies') {
    return { mode: 'cookies' as const, username: '', left: '', right: '' }
  }
  if (path === '/register') {
    return { mode: 'register' as const, username: '', left: '', right: '' }
  }
  if (path === '/compare') {
    const params = new URLSearchParams(window.location.search)
    return { mode: 'compare' as const, username: '', left: params.get('a') || 'octocat', right: params.get('b') || 'torvalds' }
  }
  const match = path.match(/^\/u\/([^/]+)$/)
  if (path === '/u' || path.startsWith('/u/')) {
    const username = match && profileSegment(match[1])
    if (!username) return { mode: 'invalid' as const, username: '', left: '', right: '' }
    return { mode: 'dashboard' as const, username, left: '', right: '' }
  }
  if (path === '/dashboard') {
    return { mode: 'dashboard' as const, username: fallbackUser, left: '', right: '' }
  }
  return { mode: 'landing' as const, username: '', left: '', right: '' }
}

function pushRoute(next: string) {
  try {
    window.history.pushState({}, '', next)
  } catch {
    window.dispatchEvent(new Event('arsenic-navigation-failed'))
    return false
  }
  window.dispatchEvent(new PopStateEvent('popstate'))
  return true
}

function useRoute() {
  const [route, setRoute] = useState(routeState)
  useEffect(() => {
    const handler = () => setRoute(routeState())
    window.addEventListener('popstate', handler)
    return () => window.removeEventListener('popstate', handler)
  }, [])
  return route
}

// Theme handling removed; always using original dark theme
// No useTheme hook needed

function useRecentSearches() {
  const [items, setItems] = useState<string[]>(() => {
    try { return recentHandles(localStorage.getItem('arsenic-recent-searches')) } catch { return [] }
  })
  const add = (value: string) => {
    const next = [value.replace(/^@/, '').trim(), ...items.filter((item) => item.toLowerCase() !== value.toLowerCase())].slice(0, 8)
    setItems(next)
    try {
      localStorage.setItem('arsenic-recent-searches', JSON.stringify(next))
    } catch {
      // History is optional when storage is denied or full.
    }
  }
  return { items, add }
}

export default function App() {
  const route = useRoute()
  const recent = useRecentSearches()
  const [query, setQuery] = useState(route.username || fallbackUser)
  const [menu, setMenu] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [loginPrompt, setLoginPrompt] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const { session, loggingOut, signOut, logoutFailed } = useSession(setToast)
  const sessionUser = session?.user ?? null
  const identityKey = JSON.stringify([
    session?.provider, sessionUser?.id, sessionUser?.login, session?.hasPrivateContributionsScope, session?.expiresAt
  ])
  const searchRequest = useRef<AbortController | null>(null)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const headerRef = useRef<HTMLElement>(null)

  const cancelSearch = () => {
    searchRequest.current?.abort()
    searchRequest.current = null
    setValidationError(null)
  }

  useLayoutEffect(() => {
    setQuery(route.username || fallbackUser)
    setValidationError(null)
    const cancel = () => searchRequest.current?.abort()
    const failed = () => setToast({ type: 'error', message: 'Navigation failed. Please try again.' })
    window.addEventListener('popstate', cancel)
    window.addEventListener('pagehide', cancel)
    window.addEventListener('arsenic-navigation-failed', failed)
    return () => {
      cancel()
      window.removeEventListener('popstate', cancel)
      window.removeEventListener('pagehide', cancel)
      window.removeEventListener('arsenic-navigation-failed', failed)
    }
  }, [route, identityKey])
  useEffect(() => { if (!session) setLoginPrompt(false) }, [session])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const err = params.get('auth_error')
    if (err) {
      const message = err === 'google_denied'
        ? 'Google sign-in was canceled or access was denied.'
        : err.includes('not_configured')
          ? 'OAuth authentication is not configured on this server.'
          : 'Authentication could not be completed.'
      setToast({ message, type: 'error' })
      params.delete('auth_error')
      const nextQuery = params.toString() ? `?${params.toString()}` : ''
      try {
        window.history.replaceState({}, '', `${window.location.pathname}${nextQuery}`)
      } catch {
        // The sign-in message remains visible when history replacement is unavailable.
      }
    }
  }, [])
  useEffect(() => {
    const title = route.mode === 'landing'
      ? 'Arsenic — GitHub Developer Intelligence'
      : route.mode === 'register'
        ? 'Arsenic — Sign in'
        : route.mode === 'compare'
          ? 'Arsenic — Compare Developers'
          : route.mode === 'privacy'
            ? 'Privacy Policy — Arsenic'
            : route.mode === 'terms'
              ? 'Terms of Service — Arsenic'
              : route.mode === 'cookies'
                ? 'Cookie Policy — Arsenic'
                : route.username
                  ? `Arsenic — @${route.username}`
                  : 'Arsenic — Developer Intelligence'
    document.title = title

    const desc = route.mode === 'landing'
      ? 'Analyze public GitHub developer profiles. Turn contribution activity and developer cadence into useful insights.'
      : route.mode === 'register'
        ? 'Sign in with GitHub or Google to remove the guest search cap. API and service limits still apply.'
        : route.mode === 'compare'
          ? 'Compare GitHub developers head-to-head across streaks, collaboration and repository health.'
          : route.mode === 'privacy'
            ? 'Arsenic Privacy Policy: Learn how we process public GitHub information, handle OAuth sessions, and protect your privacy.'
            : route.mode === 'terms'
              ? 'Arsenic Terms of Service: Free developer analytics, acceptable use, disclaimers, and service terms.'
              : route.mode === 'cookies'
                ? 'Arsenic Cookie Policy: Transparent inventory of essential first-party cookies and browser local storage.'
                : route.username
                  ? `GitHub developer intelligence, contribution patterns and repository health for @${route.username} on Arsenic.`
                  : 'Arsenic — GitHub developer intelligence, contribution patterns and repository health.'

    const url = route.mode === 'landing'
      ? 'https://arsenic-rho.vercel.app/'
      : route.mode === 'register'
        ? 'https://arsenic-rho.vercel.app/register'
        : route.mode === 'compare'
          ? 'https://arsenic-rho.vercel.app/compare'
          : route.mode === 'privacy'
            ? 'https://arsenic-rho.vercel.app/privacy'
            : route.mode === 'terms'
              ? 'https://arsenic-rho.vercel.app/terms'
              : route.mode === 'cookies'
                ? 'https://arsenic-rho.vercel.app/cookies'
                : route.username
                  ? `https://arsenic-rho.vercel.app/u/${encodeURIComponent(route.username)}`
                  : 'https://arsenic-rho.vercel.app/'

    const setMeta = (attr: string, key: string, content: string) => {
      let el = document.querySelector(`meta[${attr}="${key}"]`)
      if (!el) {
        el = document.createElement('meta')
        el.setAttribute(attr, key)
        document.head.appendChild(el)
      }
      el.setAttribute('content', content)
    }

    setMeta('name', 'description', desc)
    setMeta('property', 'og:title', title)
    setMeta('property', 'og:description', desc)
    setMeta('property', 'og:url', url)
    setMeta('property', 'og:type', route.mode === 'compare' ? 'website' : route.username ? 'profile' : 'website')
    setMeta('name', 'twitter:title', title)
    setMeta('name', 'twitter:description', desc)
    setMeta('name', 'twitter:url', url)

    let canonical = document.querySelector('link[rel="canonical"]')
    if (!canonical) {
      canonical = document.createElement('link')
      canonical.setAttribute('rel', 'canonical')
      document.head.appendChild(canonical)
    }
    canonical.setAttribute('href', url)
  }, [route])

  const search = async (name: string) => {
    cancelSearch()
    const { username, error } = normalizeGithubInput(name)
    if (!username) {
      setValidationError(error || 'Enter a GitHub username.')
      return
    }
    const controller = new AbortController()
    searchRequest.current = controller
    try {
      if (!sessionUser) {
        const usage = await consumeGuestSearch(username, controller.signal)
        if (controller.signal.aborted) return
        if (!usage.allowed) {
          setLoginPrompt(true)
          return
        }
      }
      if (controller.signal.aborted) return
      if (!pushRoute(`/u/${encodeURIComponent(username)}`)) {
        setValidationError('Could not open this profile. Please try again.')
        return
      }
      recent.add(username)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (caught) {
      if (controller.signal.aborted) return
      const failure = caught as { status?: number; authError?: boolean; message?: string }
      if ((failure.status === 401 && failure.authError) || failure.message?.includes('3 free searches')) {
        setLoginPrompt(true)
      } else {
        setValidationError('Could not check search availability. Please try again.')
      }
    } finally {
      if (searchRequest.current === controller) searchRequest.current = null
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void search(query)
  }

  const navigateTo = (sectionOrRoute: 'overview' | 'activity' | 'repositories' | 'insights' | 'compare') => {
    setMenu(false)
    if (sectionOrRoute === 'compare') {
      pushRoute('/compare')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }

    const targetUser = route.username || fallbackUser
    if (route.mode !== 'dashboard') {
      pushRoute(`/u/${encodeURIComponent(targetUser)}`)
      if (sectionOrRoute === 'overview') {
        window.scrollTo({ top: 0, behavior: 'smooth' })
      } else {
        setTimeout(() => {
          document.getElementById(sectionOrRoute)?.scrollIntoView({ behavior: 'smooth' })
        }, 100)
      }
    } else {
      if (sectionOrRoute === 'overview') {
        const el = document.getElementById('overview')
        if (el) {
          el.scrollIntoView({ behavior: 'smooth' })
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' })
        }
      } else {
        document.getElementById(sectionOrRoute)?.scrollIntoView({ behavior: 'smooth' })
      }
    }
  }

  useEffect(() => {
    setMenu(false)
  }, [route])

  useEffect(() => {
    if (!menu) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false)
    }

    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setMenu(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown, { passive: true })

    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
    }
  }, [menu])

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth > 768) {
        setMenu(false)
      }
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  return (
    <div className='app dark'>
      <a href="#main-content" className="skipToContent">
        Skip to main content
      </a>
      {route.mode === 'register' ? null : route.mode === 'landing' ? (
        <header className="cmTopbarWrap" ref={headerRef}>
          <div className="cmTopbarPill">
            <button
              type="button"
              className="brand brandButton"
              onClick={() => {
                window.scrollTo({ top: 0, behavior: 'smooth' })
                setMenu(false)
              }}
              aria-label="Go to Arsenic home"
            >
              <img className="brandLogo" src="/assets/arsenic-logo.svg" alt="Arsenic" />
            </button>

            <nav
              id="primary-navigation"
              className={menu ? 'cmNav open' : 'cmNav'}
              aria-label="Primary navigation"
            >
              <a
                href={`/u/${encodeURIComponent(fallbackUser)}`}
                onClick={(e) => {
                  e.preventDefault()
                  setMenu(false)
                  pushRoute(`/u/${encodeURIComponent(fallbackUser)}`)
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
              >
                Explore
              </a>
              <a
                href="/compare"
                onClick={(e) => {
                  e.preventDefault()
                  navigateTo('compare')
                }}
              >
                Compare
              </a>
            </nav>

            <div className="cmTopbarActions">
              {sessionUser ? (
                <button
                  type="button"
                  className="accountBtn"
                  onClick={signOut}
                  disabled={loggingOut}
                  title={loggingOut ? 'Signing out…' : `Sign out ${sessionUser.name || sessionUser.login}`}
                >
                  <img src={sessionUser.avatar_url || '/assets/arsenic-mark.svg'} alt="" />
                  <span className="accountName">{sessionUser.name ? sessionUser.name.split(' ')[0] : sessionUser.login}</span>
                  <LogOut size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  className="cmSignInBtn"
                  onClick={() => {
                    setMenu(false)
                    pushRoute('/register')
                    window.scrollTo({ top: 0, behavior: 'smooth' })
                  }}
                  id="topbar-sign-in-btn"
                >
                  Sign in
                </button>
              )}
              <button
                type="button"
                className="iconBtn mobileOnly"
                onClick={() => setMenu((value) => !value)}
                aria-label={menu ? 'Close navigation' : 'Open navigation'}
                aria-expanded={menu}
                aria-controls="primary-navigation"
              >
                {menu ? <X size={20} /> : <Menu size={20} />}
              </button>
            </div>
          </div>
        </header>
      ) : (
        <header className="topbar" ref={headerRef}>
          <button
            type="button"
            className="brand brandButton"
            onClick={() => {
              pushRoute('/')
              window.scrollTo({ top: 0, behavior: 'smooth' })
              setMenu(false)
            }}
            aria-label="Go to Arsenic home"
          >
            <img className="brandLogo" src="/assets/arsenic-logo.svg" alt="Arsenic" />
          </button>

          <nav
            id="primary-navigation"
            className={menu ? 'nav open' : 'nav'}
            aria-label="Primary navigation"
          >
            <a
              href={`/u/${encodeURIComponent(route.username || fallbackUser)}#overview`}
              onClick={(e) => {
                e.preventDefault()
                navigateTo('overview')
              }}
            >
              Overview
            </a>
            <a
              href="#activity"
              onClick={(e) => {
                e.preventDefault()
                navigateTo('activity')
              }}
            >
              Activity
            </a>
            <a
              href="#repositories"
              onClick={(e) => {
                e.preventDefault()
                navigateTo('repositories')
              }}
            >
              Repositories
            </a>
            <a
              href="#insights"
              onClick={(e) => {
                e.preventDefault()
                navigateTo('insights')
              }}
            >
              Insights
            </a>
            <a
              href="/compare"
              onClick={(e) => {
                e.preventDefault()
                navigateTo('compare')
              }}
            >
              Compare
            </a>
          </nav>

          <div className="actions">
            <button
              type="button"
              className="privacyBtn"
              onClick={event => { event.currentTarget.focus(); setPrivacyOpen(true) }}
              title="Privacy"
              aria-label="Privacy"
            >
              <ShieldCheck size={18} />
              <span className="privacyBtnText">Privacy</span>
            </button>
            {sessionUser ? (
              <button
                type="button"
                className="accountBtn"
                onClick={signOut}
                disabled={loggingOut}
                title={loggingOut ? 'Signing out…' : `Sign out ${sessionUser.name || sessionUser.login}`}
              >
                <img src={sessionUser.avatar_url || '/assets/arsenic-mark.svg'} alt="" />
                <span className="accountName">{sessionUser.name ? sessionUser.name.split(' ')[0] : sessionUser.login}</span>
                <LogOut size={16} />
              </button>
            ) : (
              <div className="authBtnGroup">
                <a
                  className="outlineBtn authBtn"
                  href="/auth/github"
                  title="Sign in with GitHub"
                  aria-label="Sign in with GitHub"
                >
                  <Github size={16} />
                  <span className="authBtnText">GitHub</span>
                </a>
                <a
                  className="outlineBtn authBtn googleAuthBtn"
                  href="/auth/google"
                  title="Google Sign in"
                  aria-label="Google Sign in"
                >
                  <GoogleIcon />
                  <span className="authBtnText">Google</span>
                </a>
              </div>
            )}
            <button
              type="button"
              className="iconBtn mobileOnly"
              onClick={() => setMenu((value) => !value)}
              aria-label={menu ? 'Close navigation' : 'Open navigation'}
              aria-expanded={menu}
              aria-controls="primary-navigation"
            >
              {menu ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </header>
      )}
      {menu && route.mode !== 'register' && (
        <div className="navBackdrop mobileOnly" onClick={() => setMenu(false)} aria-hidden="true" />
      )}

      <RouteBoundary key={route.mode}>
        {logoutFailed ? (
          <main id="main-content">
            <div className="stateCard" role="alert">
              <p>Could not confirm sign-out.</p>
              <button className="primaryBtn" onClick={signOut}>Retry sign-out</button>
            </div>
          </main>
        ) : route.mode === 'invalid' ? (
          <main id="main-content">
            <div className="stateCard" role="alert">
              <h1 className="stateTitle">Invalid GitHub profile URL</h1>
              <p>Enter a GitHub username or profile URL on the search page.</p>
              <button className="primaryBtn" onClick={() => pushRoute('/')}>Return to search</button>
            </div>
          </main>
        ) : route.mode === 'landing' ? (
          <main id="main-content">
            <LandingPage
              onSearch={search}
              onSearchEdit={cancelSearch}
              searchError={validationError}
              onCompare={() => {
                pushRoute('/compare')
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
              onExplore={() => {
                pushRoute(`/u/${encodeURIComponent(fallbackUser)}`)
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
              onOpenPrivacy={() => setPrivacyOpen(true)}
            />
          </main>
        ) : route.mode === 'register' ? (
          <main id="main-content">
            <RegisterPage
              onBackToHome={() => {
                pushRoute('/')
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
              onTryFree={() => {
                pushRoute(`/u/${encodeURIComponent(fallbackUser)}`)
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
              onOpenPrivacy={() => {
                pushRoute('/privacy')
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
              onOpenTerms={() => {
                pushRoute('/terms')
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
              sessionUser={sessionUser}
            />
          </main>
        ) : route.mode === 'compare' ? (
          <main id="main-content">
            <Suspense fallback={<RouteFallback />}>
              {session ? <CompareView key={identityKey} session={session} initialLeft={route.left} initialRight={route.right} /> : <RouteFallback />}
            </Suspense>
          </main>
        ) : route.mode === 'privacy' ? (
          <main id="main-content">
            <Suspense fallback={<RouteFallback />}>
              <PrivacyPolicy
                onBackToHome={() => {
                  pushRoute('/')
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                onNavigateTo={(nextRoute) => {
                  pushRoute(nextRoute)
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
              />
            </Suspense>
          </main>
        ) : route.mode === 'terms' ? (
          <main id="main-content">
            <Suspense fallback={<RouteFallback />}>
              <TermsOfService
                onBackToHome={() => {
                  pushRoute('/')
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                onNavigateTo={(nextRoute) => {
                  pushRoute(nextRoute)
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
              />
            </Suspense>
          </main>
        ) : route.mode === 'cookies' ? (
          <main id="main-content">
            <Suspense fallback={<RouteFallback />}>
              <CookiePolicy
                onBackToHome={() => {
                  pushRoute('/')
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                onNavigateTo={(nextRoute) => {
                  pushRoute(nextRoute)
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
              />
            </Suspense>
          </main>
        ) : (
          session ? <DashboardView
            key={JSON.stringify([identityKey, route.username])}
            session={session}
            username={route.username}
            query={query}
            setQuery={value => { cancelSearch(); setQuery(value) }}
            cancelSearch={cancelSearch}
            onSubmit={submit}
            recentSearches={recent.items}
            onRecentSearch={search}
            sessionUser={sessionUser}
            validationError={validationError}
            setLoginPrompt={setLoginPrompt}
          /> : <main id="main-content" className="dashboardPending"><RouteFallback /></main>
        )}

      </RouteBoundary>

      {loginPrompt && (
        <Modal className="loginPromptOverlay" titleId="loginPromptTitle" onClose={() => setLoginPrompt(false)}>
          <div className="loginPrompt">
            <button className="loginPromptClose" onClick={() => setLoginPrompt(false)} aria-label="Close"><X size={17} /></button>
            <div className="loginPromptIcon"><Github size={22} /></div>
            <h2 id="loginPromptTitle">You’ve used your 3 free searches.</h2>
            <p>Either sign-in removes the guest search cap. API, service and summary limits still apply.</p>
            <div className="loginPromptButtons">
              <a className="primaryBtn loginPromptButton" href="/auth/github"><Github size={16} /> Sign in with GitHub</a>
              <a className="outlineBtn loginPromptButton googleAuthBtn" href="/auth/google"><GoogleIcon /> Sign in with Google</a>
            </div>
            <div className="loginPromptSecondaryActions">
              <button
                type="button"
                className="outlineBtn loginPromptHomeBtn"
                onClick={() => {
                  setLoginPrompt(false)
                  pushRoute('/')
                }}
              >
                Return to Landing Page
              </button>
              <button className="ghostBtn loginPromptLater" onClick={() => setLoginPrompt(false)}>Maybe later</button>
            </div>
            <button type="button" className="privacyLinkBtn" onClick={event => { event.currentTarget.focus(); setPrivacyOpen(true) }}>
              <ShieldCheck size={13} /> View OAuth scopes & privacy details
            </button>
          </div>
        </Modal>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      {privacyOpen && (
        <PrivacyModal
          onClose={() => setPrivacyOpen(false)}
          onViewPolicy={() => {
            setPrivacyOpen(false)
            setLoginPrompt(false)
            pushRoute('/privacy')
            window.scrollTo({ top: 0, behavior: 'smooth' })
          }}
        />
      )}
      <Footer onOpenPrivacy={() => setPrivacyOpen(true)} />
    </div>
  )
}

function DashboardView({
  username, query, setQuery, cancelSearch, onSubmit, recentSearches, onRecentSearch, sessionUser, validationError, setLoginPrompt, session,
}: {
  username: string
  session: SessionIdentity
  query: string
  setQuery: (value: string) => void
  cancelSearch: () => void
  onSubmit: (event: FormEvent) => void
  recentSearches: string[]
  onRecentSearch: (name: string) => void
  sessionUser: { login: string } | null
  validationError: string | null
  setLoginPrompt: (value: boolean) => void
}) {
  const { data, loading, error, load } = useDashboard(username, session);
  // If the API indicates an auth error, prompt the user to sign in again
  useEffect(() => {
    if (error?.authError && !error.sessionExpired) {
      setLoginPrompt(true);
    }
  }, [error, setLoginPrompt]);
  const [sort, setSort] = useState<'updated' | 'stars' | 'language'>('updated')
  const [status, setStatus] = useState<'all' | 'active' | 'watch' | 'stale' | 'archived' | 'unknown'>('all')
  const [language, setLanguage] = useState('all')
  const [summary, setSummary] = useState('')
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const summaryLoadingRef = useRef(false)
  const shareRef = useRef<HTMLDivElement>(null)

  const summaryRequest = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => summaryRequest.current?.abort(), [])

  const repos = useMemo(() => {
    if (!data) return []
    return [...data.repos]
      .filter((repo) => status === 'all' || repo.status === status)
      .filter((repo) => language === 'all' || repo.language === language)
      .sort((a, b) => {
        if (sort === 'stars') return b.stargazers_count - a.stargazers_count
        if (sort === 'language') return (a.language || 'zzzz').localeCompare(b.language || 'zzzz')
        const timeA = a.pushed_at || a.updated_at ? new Date(a.pushed_at || a.updated_at).getTime() : 0
        const timeB = b.pushed_at || b.updated_at ? new Date(b.pushed_at || b.updated_at).getTime() : 0
        return (isNaN(timeB) ? 0 : timeB) - (isNaN(timeA) ? 0 : timeA)
      })
  }, [data, language, sort, status])

  const insights = useMemo(() => data ? buildInsights(data) : [], [data])
  const weeklyActivity = useMemo(() => {
    if (!data) return []
    return weeklyBins(dashboardDays(data).slice(-56))
  }, [data])

  const aiSummary = async () => {
    if (!data?.user?.login || summaryLoadingRef.current) return
    const controller = new AbortController()
    summaryRequest.current = controller
    summaryLoadingRef.current = true
    setSummaryLoading(true)
    setSummaryError(null)
    try {
      const res = await generateSummary(data.user.login, controller.signal)
      if (controller.signal.aborted) return
      if (res.privateSubjectId !== undefined && (
        !data.privateContributions || session.provider !== 'github' || !session.hasPrivateContributionsScope ||
        res.privateSubjectId !== session.user?.id
      )) throw new Error('Private summary unavailable. Please sign in again.')
      setSummary(res.summary)
      setSummaryError(null)
    } catch (caught) {
      if (controller.signal.aborted) return
      setSummaryError(caught instanceof Error ? caught.message : 'Developer summary unavailable.')
    } finally {
      if (summaryRequest.current === controller && !controller.signal.aborted) {
        summaryLoadingRef.current = false
        setSummaryLoading(false)
      }
    }
  }

  const handleDashboardSubmit = async (event: FormEvent) => {
    event.preventDefault();
    cancelSearch()
    const { username: normalized, error: valError } = normalizeGithubInput(query);
    if (valError || !normalized) {
      onSubmit(event);
      return;
    }
    if (normalized.toLowerCase() === username.toLowerCase()) {
      summaryRequest.current?.abort()
      setSummary('')
      setSummaryLoading(false)
      setSummaryError(null)
      summaryLoadingRef.current = false
      void load(normalized)
      return;
    }
    onSubmit(event);
  };

  return (
    <>
      <main id="main-content">
        <section className="hero">
          <div className="heroCopy">
            <div className="eyebrow"><span className="pulseDot" /> GITHUB DEVELOPER INTELLIGENCE</div>
            <h1>Understand the chemistry<br /><em>behind your code.</em></h1>
            <p>Turn GitHub activity into intelligent signals about projects, consistency, collaboration, code volume, and repository health.</p>
            <div className="heroActions"><button className="textLink" onClick={() => pushRoute('/compare')}><Users size={15} /> Compare developers</button>{recentSearches.length > 0 && <span className="recentHint">Recent: {recentSearches.slice(0, 3).map((item) => <button key={item} onClick={() => onRecentSearch(item)}>{item}</button>)}</span>}</div>
          </div>
          <form className="searchBox" onSubmit={handleDashboardSubmit}>
            <Search size={18} aria-hidden="true" />
            <input aria-label="GitHub username or profile URL" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search GitHub username or paste profile URL" />
            <button disabled={loading}>{loading ? 'Loading…' : 'Analyze'}</button>
          </form>
          {validationError && (
            <div className="error" role="alert">
              <CircleDot size={17} />
              <div>{validationError}</div>
            </div>
          )}
        </section>

        {error && (
          <div className="stateCardContainer">
            {error.status === 404 || error.message.toLowerCase().includes('not found') || error.message.toLowerCase().includes('could not resolve') ? (
              <div className="stateCard" role="alert">
                <div className="stateCardIcon terracotta">
                  <SearchX size={26} />
                </div>
                <h2>Developer "@{username}" not found</h2>
                <p>We couldn't find a GitHub profile matching <code>@{username}</code>. Please check the spelling or paste a valid GitHub profile URL.</p>
                <div className="stateCardActions">
                  <button type="button" className="primaryBtn" onClick={() => load(username)}>
                    <RefreshCw size={14} /> Try again
                  </button>
                  <button
                    type="button"
                    className="ghostBtn"
                    onClick={() => {
                      setQuery(fallbackUser)
                      pushRoute(`/u/${encodeURIComponent(fallbackUser)}`)
                    }}
                  >
                    View @{fallbackUser} showcase
                  </button>
                </div>
              </div>
            ) : error.status === 429 || error.rateLimit || error.message.toLowerCase().includes('rate limit') || error.message.toLowerCase().includes('throttled') ? (
              <div className="stateCard" role="alert">
                <div className="stateCardIcon terracotta">
                  <AlertTriangle size={26} />
                </div>
                <h2>GitHub API rate limit reached</h2>
                <p>
                  {error.reset
                    ? `GitHub API request limit reached. Rate limit window resets at ${new Date(Number(error.reset) * 1000).toLocaleTimeString()}.`
                    : error.message}
                </p>
                <p className="stateCardSubtext">
                  Public profiles share the server’s GitHub budget or use unauthenticated REST. Only verified GitHub self-analysis with read:user can use your own GitHub token. Google sign-in uses the public path. Retry when the limit resets.
                </p>
                <div className="stateCardActions">
                {!sessionUser && (
                    <div className="stateCardAuthBtns">
                      <a className="primaryBtn" href="/auth/github">
                        <Github size={15} /> Sign in with GitHub
                      </a>
                      <a className="outlineBtn googleAuthBtn" href="/auth/google">
                        <GoogleIcon /> Sign in with Google
                      </a>
                    </div>
                  )}
                  <button type="button" className="ghostBtn" onClick={() => load(username)}>
                    <RefreshCw size={14} /> Retry request
                  </button>
                </div>
              </div>
            ) : error.status === 504 || error.timedOut || error.message.toLowerCase().includes('timed out') ? (
              <div className="stateCard" role="alert">
                <div className="stateCardIcon terracotta">
                  <AlertTriangle size={26} />
                </div>
                <h2>Request timed out</h2>
                <p>GitHub took too long to return signals for <code>@{username}</code>. This can happen during peak API load or when querying accounts with large histories.</p>
                <div className="stateCardActions">
                  <button type="button" className="primaryBtn" onClick={() => load(username)}>
                    <RefreshCw size={14} /> Retry search
                  </button>
                  <button
                    type="button"
                    className="ghostBtn"
                    onClick={() => {
                      setQuery(fallbackUser)
                      pushRoute(`/u/${encodeURIComponent(fallbackUser)}`)
                    }}
                  >
                    View @{fallbackUser} showcase
                  </button>
                </div>
              </div>
            ) : error.status === 502 || error.status === 500 || error.status === 503 || error.message.toLowerCase().includes('failed to fetch') || error.message.toLowerCase().includes('could not reach') || error.message.toLowerCase().includes('network') ? (
              <div className="stateCard" role="alert">
                <div className="stateCardIcon sage">
                  <WifiOff size={26} />
                </div>
                <h2>GitHub service temporarily unavailable</h2>
                <p>Arsenic could not connect to GitHub's servers right now. GitHub's API may be experiencing disruptions or your network connection might be interrupted.</p>
                <div className="stateCardActions">
                  <button type="button" className="primaryBtn" onClick={() => load(username)}>
                    <RefreshCw size={14} /> Retry connection
                  </button>
                </div>
              </div>
            ) : (
              <div className="stateCard" role="alert">
                <div className="stateCardIcon terracotta">
                  <CircleDot size={26} />
                </div>
                <h2>Unable to load developer data</h2>
                <p>{error.message}</p>
                <div className="stateCardActions">
                  <button type="button" className="primaryBtn" onClick={() => load(username)}>
                    <RefreshCw size={14} /> Try again
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {loading && !data ? <div className="loading dashboardPending" role="status"><span className="pulseDot" /> Reading GitHub signals for @{username}…</div> : data ? <DashboardContent data={data} repos={repos} sort={sort} setSort={setSort} status={status} setStatus={setStatus} language={language} setLanguage={setLanguage} weeklyActivity={weeklyActivity} insights={insights} shareRef={shareRef} summary={summary} summaryLoading={summaryLoading} summaryError={summaryError} aiSummary={aiSummary} sessionUser={sessionUser} provider={session.provider} /> : null}
      </main>
    </>
  )
}

function DashboardContent({
  data, repos, sort, setSort, status, setStatus, language, setLanguage, weeklyActivity, insights, shareRef, summary, summaryLoading, summaryError, aiSummary, sessionUser, provider,
}: {
  data: Dashboard
  repos: Dashboard['repos']
  sort: 'updated' | 'stars' | 'language'
  setSort: (value: 'updated' | 'stars' | 'language') => void
  status: 'all' | 'active' | 'watch' | 'stale' | 'archived' | 'unknown'
  setStatus: (value: 'all' | 'active' | 'watch' | 'stale' | 'archived' | 'unknown') => void
  language: string
  setLanguage: (value: string) => void
  weeklyActivity: ReturnType<typeof weeklyBins>
  insights: string[]
  shareRef: RefObject<HTMLDivElement>
  summary: string
  summaryLoading: boolean
  summaryError: string | null
  aiSummary: () => void
  provider: SessionIdentity['provider']
  sessionUser: { login: string } | null
}) {
  const user = data.user
  const languages = data.languages
  const coverage = data.intelligence?.adoption.repositoryCoverage
  const languageCoverage = data.languageCoverage
  const byRepository = languageCoverage ? languageCoverage.unit === 'repositories' : data.estimated
  const privateForSelf = Boolean(provider === 'github' && sessionUser && sessionUser.login.toLowerCase() === user.login.toLowerCase())

  const dimensionsCard = (
    <Card className="cardDimensions" title="Intelligence dimensions" icon={<Sparkles />} action={data.intelligence ? `${data.intelligence.activity.observationWindowDays}-day observation window` : 'Multidimensional telemetry'}>
      <ScoreBreakdown dashboard={data} />
    </Card>
  )

  const contributionCard = (
    <Card className="contributionCard" title={data.estimated ? 'Public event estimates · up to 30 days' : 'Contribution calendar · 365 days'} icon={<BarChart3 />} action={data.contributions.activeDays != null ? (data.estimated ? `${data.contributions.activeDays} active days · est.` : `${data.contributions.activeDays} active days`) : 'Activity unobserved'}>
      <ContributionHeatmap data={data} />
    </Card>
  )

  const trendCard = (
    <Card className="cardWeeklyTrend" title="8-week contribution trend" icon={<BarChart3 />} action={weeklyActivity.some(week => week.partial) ? '* Partial week · gaps unknown' : 'UTC calendar'}>
      <RouteBoundary chart>
        <Suspense fallback={<div className="chart loading"><span className="pulseDot" /> Loading chart…</div>}>
          <WeeklyTrendChart data={weeklyActivity} />
        </Suspense>
      </RouteBoundary>
      <ChartData
        label="Weekly contribution data"
        columns={['Week (UTC)', data.estimated ? 'Estimated contributions' : 'Contributions']}
        rows={weeklyActivity.map(week => [
          week.week,
          week.activity == null ? 'Unobserved' : `${week.activity} · ${week.observedDays} of 7 days observed`,
        ])}
      />
    </Card>
  )

  const languagesCard = (
    <Card className="cardLanguages" title={byRepository ? 'Primary language by repository' : 'Language mix by bytes'} icon={<Code2 />} action={`${languages.length} detected`}>
      <div className="languageList">
        {languages.length ? languages.map((item) => (
          <div className="langRow" key={item.name}>
            <div className="langLabel">
              <span className="langDot" style={{ background: item.color || 'var(--terracotta)' }} />
              {item.name}
              <b>{item.pct}%</b>
            </div>
            <div className="bar">
              <span style={{ width: `${item.pct}%`, background: item.color || 'var(--terracotta)' }} />
            </div>
          </div>
        )) : <Empty text="No language data found." />}
      </div>
      <p className="mutedSmall">
        {byRepository ? 'Share of analyzed repositories by primary language.' : 'Share of reported language bytes.'}
        {languageCoverage && languageCoverage.unknownRepositories > 0 && ` Unknown language in ${languageCoverage.unknownRepositories} repos${byRepository ? ` (${languageCoverage.unknownPct}%)` : ''}.`}
        {languageCoverage && languageCoverage.omitted > 0 && ` Other languages ${languageCoverage.omittedPct}%.`}
        {languageCoverage?.incomplete && ' Some byte totals are unavailable.'}
      </p>
    </Card>
  )

  const timingCard = (
    <Card className="cardTimingPatterns" title="Commit timing patterns" icon={<CalendarDays />} action="Sampled recent commits">
      <TimingPatterns data={data} />
    </Card>
  )

  const insightsCard = (
    <Card className="cardInsights" title="Developer insights" icon={<Sparkles />} action={`${insights.length} signals`}>
      <div className="insights">
        {insights.map((item, index) => (
          <div className="insight" key={item}>
            <span className="insightNum">0{index + 1}</span>
            <span>{item}</span>
          </div>
        ))}
      </div>
    </Card>
  )

  return (
    <>
      {data.estimated && (
        <div className="estimateNotice" role="note">
          <div className="estimateHead">
            <span className="estimateBadge"><Sparkles size={13} /> Estimated from public events</span>
            <span>Public API mode</span>
          </div>
          <p>
            The public feed covers up to 30 days. Arsenic reads at most 200 events. Estimates count eligible actions only. Missing dates remain unknown.
          </p>
          {!sessionUser && (
            <div className="estimatePrompt">
              <a className="textLink" href="/auth/github">
                <LogIn size={13} /> For your own profile, GitHub sign-in with read:user can enable a calendar and private totals when available.
              </a>
            </div>
          )}
        </div>
      )}
      {data.api.graphqlRemaining !== null && (
        <div className="rateBar">
          <span>GitHub GraphQL remaining: <b>{data.api.graphqlRemaining}</b></span>
          <span>{data.privateContributions ? 'Private view' : `Public cache freshness: ${Math.round(data.api.cacheTtlSeconds / 60)} min`}</span>
          {privateForSelf && (
            data.privateContributions ? (
              data.contributions.privateContributionCount > 0 ? (
                <span title="Aggregate private contribution count supplied by GitHub for your account. Arsenic does not access private repositories or code.">
                  Private contribution data included (+{compactNumber(data.contributions.privateContributionCount)})
                </span>
              ) : (
                <span title="No private contribution aggregates were returned by GitHub. This could mean either that no private contributions occurred during the selected period, or that GitHub is not sharing private contribution aggregates due to account visibility settings. Arsenic cannot determine which is the case.">
                  No private contribution aggregates returned.
                </span>
              )
            ) : (
              <span title="The read:user OAuth scope was not granted. Private contribution aggregates are unavailable.">
                Private contribution data unavailable (read:user permission missing)
              </span>
            )
          )}
        </div>
      )}

      <section id="overview" className="overviewSection" aria-label="Developer Overview">
        <div className="profileCard">
          <img src={user.avatar_url} className="avatar" alt={`${user.login} avatar`} />
          <div className="profileInfo">
            <div className="profileName"><h2>{user.name || user.login}</h2><a href={user.html_url} target="_blank" rel="noreferrer" aria-label={`Open ${user.login} on GitHub`}><ArrowUpRight size={15} /></a></div>
            <div className="handle">@{user.login}</div>
            <p>{user.bio || 'No GitHub bio provided.'}</p>
            <div className="meta">
              {user.location && <span><Globe2 size={14} />{user.location}</span>}
              <span><CalendarDays size={14} />Joined {formatDate(user.created_at)}</span>
              <span><Users size={14} />{compactNumber(user.followers)} followers</span>
            </div>
          </div>
          <a className="outlineBtn" href={user.html_url} target="_blank" rel="noreferrer">View GitHub <ArrowUpRight size={15} /></a>
        </div>

        <DeveloperIntelligenceOverview data={data} />
      </section>

      <h2 className="srOnly">Activity and Intelligence</h2>
      <section id="activity" className="dashboardColumns" aria-label="Activity and Intelligence">
        <div className="dashboardCol dashboardColLeft">
          {dimensionsCard}
          {trendCard}
        </div>

        <div className="dashboardCol dashboardColRight">
          {languagesCard}
          {insightsCard}
          {timingCard}
        </div>

        <div className="dashboardFullWidth">
          {contributionCard}
        </div>
      </section>

      <section id="repositories">
        <div className="sectionHead">
          <div>
            <h2>Repository portfolio</h2>
            <p>{data.repos.length} {data.repos.length === 1 ? 'repository' : 'repositories'} analyzed{coverage && !coverage.isComplete ? ' · partial coverage' : ''}{coverage?.retrievedRepos != null ? ` · ${coverage.retrievedRepos} of up to ${coverage.retrievalCap} retrieved` : ''}.</p>
          </div>
          {data.repos.length > 0 && (
            <div className="filters">
              <select aria-label="Repository status filter" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="all">All status</option>
                <option value="active">Active</option>
                <option value="watch">Watch</option>
                <option value="stale">Stale</option>
                <option value="archived">Archived</option>
                <option value="unknown">Unknown push date</option>
              </select>
              <select aria-label="Repository language filter" value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="all">All languages</option>
                {[...new Set(data.repos.map(repo => repo.language).filter(Boolean))].map(name => <option key={name} value={name ?? ''}>{name}</option>)}
              </select>
              <select aria-label="Repository sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                <option value="updated">Recently updated</option>
                <option value="stars">Most stars</option>
                <option value="language">Language</option>
              </select>
            </div>
          )}
        </div>

        {data.repos.length === 0 ? (
          <div className="emptyRepoCard">
            <FolderGit2 size={24} />
            <div>
              <h3>No public repositories to analyze</h3>
              <p>@{user.login} does not have any accessible public repositories. Valid profile information, bio, and public activity signals remain visible above.</p>
            </div>
          </div>
        ) : repos.length === 0 ? (
          <div className="empty">No repositories match the selected filters.</div>
        ) : (
          <div className="repoGrid">{repos.map((repo) => <RepoCard key={repo.id} repo={repo} />)}</div>
        )}
      </section>

      <h2 className="srOnly">Insights and recent activity</h2>
      <section id="insights" className="dashboardGrid bottom">
        <DeveloperSummaryCard
          data={data}
          summary={summary}
          summaryLoading={summaryLoading}
          summaryError={summaryError}
          onGenerate={aiSummary}
        />
        <Card title="Recent GitHub activity" icon={<Activity />} action={`${data.events.length} events`}>
          <div className="events">{data.events.slice(0, 8).map((event) => <div className="event" key={event.id ?? event.created_at}><div className="eventIcon"><CheckCircle2 size={15} /></div><div><b>{event.type.replace('Event', '')}</b><small>{event.repo?.name ?? 'Repository unavailable'} · {relativeDays(event.created_at)}d ago</small></div></div>)}</div>
        </Card>
      </section>

      <section className="shareSection">
        <div className="sectionHead compact"><div><h2>Share Arsenic profile</h2><p>Export a clean card for a portfolio, report, or project demo.</p></div></div>
        <div className="shareLayout">
          <div className="shareCard" ref={shareRef} id="share-card">
            <div className="shareBrand"><img src="/assets/arsenic-mark.svg" alt="" /><span>ARSENIC</span></div>
            <div className="shareIdentity">
              <img src={user.avatar_url} alt="" crossOrigin="anonymous" />
              <div>
                <h3>{user.name || user.login}</h3>
                <span>@{user.login}</span>
              </div>
            </div>
            <div className="shareGrid">
              <div><b>{data.contributions.total != null ? compactNumber(data.contributions.total) : '—'}</b><span>{contributionLabel(data)}</span></div>
              <div><b>{data.intelligence ? compactNumber(data.intelligence.adoption.totalStargazersCount.value) : compactNumber(data.repos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0))}</b><span>stars</span></div>
              <div><b>{data.intelligence ? data.intelligence.maintenance.activeCount.value : data.repos.filter((r) => r.status === 'active' || r.status === 'watch').length}</b><span>pushed within 90d</span></div>
              <div><b>{data.intelligence ? compactNumber(data.intelligence.reach?.followersCount?.value ?? user.followers) : compactNumber(user.followers)}</b><span>followers</span></div>
            </div>
            <div className="shareFooter">GitHub Developer Intelligence · arsenic{data.privateContributions && ' · May include private activity'}</div>
          </div>
          <ExportButtons targetId="share-card" />
        </div>
      </section>
    </>
  )
}

function Card({ title, icon, action, children, className }: { title: string; icon: ReactNode; action?: string; children: ReactNode; className?: string }) {
  return <div className={`card${className ? ` ${className}` : ''}`}><div className="cardHead"><h3>{icon}{title}</h3>{action && <span>{action}</span>}</div>{children}</div>
}

function Empty({ text }: { text: string }) { return <div className="empty">{text}</div> }

function Toast({ message, type, onClose }: { message: string; type: 'success' | 'error'; onClose: () => void }) {
  useEffect(() => {
    const id = setTimeout(onClose, 3000)
    return () => clearTimeout(id)
  }, [onClose])
  return (
    <div
      className={`toast toast--${type}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span>{message}</span>
      <button className="toastClose" onClick={onClose} aria-label="Dismiss notification"><X size={13} /></button>
    </div>
  )
}

function PrivacyModal({ onClose, onViewPolicy }: { onClose: () => void; onViewPolicy: () => void }) {
  return (
    <Modal className="privacyOverlay" titleId="privacyTitle" onClose={onClose}>
      <div className="privacyModal">
        <button type="button" className="privacyCloseBtn" onClick={onClose} aria-label="Close privacy note">
          <X size={18} />
        </button>

        <div className="privacyHeader">
          <div className="privacyIcon"><ShieldCheck size={24} /></div>
          <div>
            <h2 id="privacyTitle">OAuth &amp; Privacy Transparency</h2>
            <span className="privacySubtitle">Verified scope usage &amp; data handling principles</span>
          </div>
        </div>

        <div className="privacyBody" role="region" aria-label="Privacy details" tabIndex={0}>
          <div className="privacySection">
            <h3>Requested OAuth Scopes</h3>
            <div className="scopeItem">
              <code>read:user (GitHub)</code>
              <span>Read-only access to your GitHub identity. A verified read:user grant lets us request your own calendar. GitHub may include aggregate private contributions according to your visibility settings. Arsenic never accesses private repository names, source code, commits, issues, pull requests, or other private repository contents.</span>
            </div>
            <div className="scopeItem">
              <code>openid, email, profile (Google)</code>
              <span>Read-only verification of your Google account identity and email. Bypasses the guest search limit without accessing private GitHub data.</span>
            </div>
          </div>

          <div className="privacySection">
            <h3>What Arsenic Uses Permissions For</h3>
            <ul>
              <li><strong>Search limits:</strong> Either sign-in removes the guest search cap. GitHub can use your own read:user grant for your profile. Google and other public requests share the server token when configured. Otherwise they use public REST estimates. API, service and summary limits still apply.</li>
              <li><strong>Self-analytics (GitHub only):</strong> Permits GitHub to supply aggregate private/internal contribution counts on your personal dashboard if enabled in your GitHub profile settings. Private contribution counts are not guaranteed if your GitHub profile visibility is restricted. Arsenic does not read private repository code, issues, or commits.</li>
              <li><strong>Zero write operations:</strong> Arsenic requests strictly read-only scopes (<code>read:user</code>). It does not request repository permissions (no <code>repo</code> scope), does not request private email access (no <code>user:email</code> scope), cannot view private code or repositories, and cannot create repositories, commit code, push changes, or alter account settings.</li>
            </ul>
          </div>

          <div className="privacySection">
            <h3>Data Storage &amp; Session Duration</h3>
            <ul>
              <li><strong>No persistent database:</strong> Arsenic operates without a database (no PostgreSQL, MongoDB, etc.) and does not write profile data or tokens to disk.</li>
              <li><strong>Encrypted session cookie:</strong> The sealed HTTP-only browser cookie (<code>iron-session</code>) holds your identity and, for a verified read:user grant, the GitHub token. Sessions last up to 7 days.</li>
              <li><strong>Sign-out:</strong> Sign-out clears this browser’s session and private views. Provider grants require separate revocation. A copied session can remain valid until expiry or key rotation. Files and clipboard contents stay under your control.</li>
              <li><strong>In-memory server cache:</strong> Public results have freshness limits. Expired entries can remain in memory until eviction. Summary requests may fetch data from GitHub. Private self-analytics and their summaries bypass shared caches.</li>
            </ul>
          </div>

          <div className="privacySection">
            <h3>Third-Party Sharing &amp; Contact</h3>
            <p>Arsenic uses GitHub for profile requests and GitHub or Google for sign-in. Each successful sign-in replaces the previous identity. Arsenic does not sell data or send it to advertising networks.</p>
            <p>For privacy inquiries, contact: <a href="mailto:arsenic.helpdesk@gmail.com">arsenic.helpdesk@gmail.com</a></p>
          </div>
        </div>

        <div className="privacyFooter">
          <button
            type="button"
            className="outlineBtn"
            onClick={onViewPolicy}
          >
            View Full Privacy Policy →
          </button>
          <button type="button" className="primaryBtn" onClick={onClose}>Understood</button>
        </div>
      </div>
    </Modal>
  )
}

function Footer({ onOpenPrivacy }: { onOpenPrivacy: () => void }) {
  const currentYear = new Date().getFullYear()

  return (
    <footer className="siteFooter">
      <div className="footerGrid">
        <div className="footerBrand">
          <div className="brand">
            <img className="brandLogo footerLogo" src="/assets/arsenic-logo.svg" alt="Arsenic" />
          </div>
          <p className="footerDescription">
            GitHub developer intelligence, contribution analytics and repository maintenance status.
          </p>
        </div>

        <div className="footerCol">
          <span className="footerColTitle">Developer</span>
          <a href="https://github.com/cgupta21" target="_blank" rel="noopener noreferrer">
            Chandan Kumar Gupta ↗
          </a>
          <button
            type="button"
            className="footerTextLink"
            onClick={() => {
              pushRoute('/u/cgupta21')
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          >
            Showcase Profile (@cgupta21)
          </button>
          <button
            type="button"
            className="footerTextLink"
            onClick={() => {
              pushRoute('/compare')
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          >
            Compare Developers
          </button>
        </div>

        <div className="footerCol">
          <span className="footerColTitle">Project</span>
          <a href="https://github.com/cgupta21/Arsenic" target="_blank" rel="noopener noreferrer">
            <Github size={14} /> GitHub Repository ↗
          </a>
          <a href="https://github.com/cgupta21/Arsenic/blob/main/README.md" target="_blank" rel="noopener noreferrer">
            Documentation ↗
          </a>
          <button type="button" className="footerTextLink" onClick={event => { event.currentTarget.focus(); onOpenPrivacy() }}>
            <ShieldCheck size={14} /> OAuth Transparency
          </button>
        </div>

        <div className="footerCol">
          <span className="footerColTitle">Legal</span>
          <button
            type="button"
            className="footerTextLink"
            onClick={() => {
              pushRoute('/privacy')
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          >
            Privacy Policy
          </button>
          <button
            type="button"
            className="footerTextLink"
            onClick={() => {
              pushRoute('/terms')
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          >
            Terms of Service
          </button>
          <button
            type="button"
            className="footerTextLink"
            onClick={() => {
              pushRoute('/cookies')
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          >
            Cookie Policy
          </button>
        </div>
      </div>

      <hr className="footerDivider" />

      <div className="footerBottom">
        <div className="footerBottomRow">
          <span>© {currentYear} Arsenic. Built by <a href="https://github.com/cgupta21" target="_blank" rel="noopener noreferrer">@cgupta21</a>.</span>
          <span className="footerContact">Contact: <a href="mailto:arsenic.helpdesk@gmail.com">arsenic.helpdesk@gmail.com</a></span>
        </div>
        <span className="footerDisclaimer">Independent GitHub analytics · Not affiliated with GitHub, Inc. or Google LLC.</span>
      </div>
    </footer>
  )
}
