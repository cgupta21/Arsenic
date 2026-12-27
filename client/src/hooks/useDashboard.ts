import { invalidResponse, isRecord, readDashboard } from '../lib/profileResponse'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CompareResponse, Dashboard } from '../types'

export interface DashboardError {
  message: string
  status?: number
  authError?: boolean
  sessionExpired?: boolean
  rateLimit?: boolean
  reset?: string | number | null
  retryAfter?: string | number | null
  secondary?: boolean
  timedOut?: boolean
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 18_000

// Hold the lock until the browser has processed Set-Cookie. Web Locks also
// coordinates tabs on the same origin. Older browsers serialize within one tab.
let pendingSearch: Promise<unknown> = Promise.resolve()

async function coordinateSearch<T>(url: string, signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  if (!/^\/api\/(dashboard|compare|summary|search)\//.test(url)) return run()
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('arsenic-guest-search', { signal }, run)
  }
  const result = pendingSearch.then(() => {
    if (signal.aborted) throw new DOMException('Request cancelled', 'AbortError')
    return run()
  })
  pendingSearch = result.catch(() => {})
  return result
}

export async function request<T>(url: string, init?: RequestInit, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController()
  let timerId: ReturnType<typeof setTimeout> | undefined
  if (timeoutMs > 0) {
    timerId = setTimeout(() => controller.abort(), timeoutMs)
  }

  const cancel = () => controller.abort()
  if (init?.signal) {
    if (init.signal.aborted) {
      controller.abort()
    } else {
      init.signal.addEventListener('abort', cancel, { once: true })
    }
  }

  try {
    const { response, body } = await coordinateSearch(url, controller.signal, async () => {
      const response = await fetch(url, { credentials: 'include', ...init, signal: controller.signal })
      const body = await response.json().catch(() => null)
      if (controller.signal.aborted) throw new DOMException('Request cancelled', 'AbortError')
      if (response.ok && !isRecord(body)) invalidResponse()
      return { response, body }
    })
    if (controller.signal.aborted) throw new DOMException('Request cancelled', 'AbortError')
    if (!response.ok) {
      const details = isRecord(body) ? body : {}
      if (details.sessionExpired === true && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('arsenic-session-expired'))
      }
      const isTimeout = response.status === 504 || Boolean(details.timeout)
      const err: Error & DashboardError = Object.assign(
        new Error(
          (typeof details.error === 'string' && details.error) ||
          (isTimeout
            ? 'GitHub took too long to respond (request timed out). Please try again.'
            : response.status === 404
            ? 'User not found.'
            : 'Request failed.')
        ),
        {
          authError: details.authError === true || details.loginRequired === true,
          sessionExpired: details.sessionExpired === true,
          status: response.status,
          rateLimit: Boolean(details.rateLimit) || response.status === 429,
          reset: typeof details.reset === 'string' || typeof details.reset === 'number' ? details.reset : null,
          retryAfter: typeof details.retryAfter === 'string' || typeof details.retryAfter === 'number' ? details.retryAfter : null,
          secondary: Boolean(details.secondary),
          timedOut: isTimeout
        }
      )
      throw err
    }
    return body as T
  } catch (caught: unknown) {
    const errObj = caught instanceof Error ? caught : null
    if (errObj?.name === 'AbortError') {
      if (init?.signal?.aborted) {
        const cancelErr = new Error('Request was cancelled.')
        cancelErr.name = 'AbortError'
        throw cancelErr
      }
      const timeoutErr: Error & DashboardError = Object.assign(
        new Error('Request timed out after 18 seconds. GitHub or the server took too long to respond.'),
        {
          status: 504,
          timedOut: true
        }
      )
      throw timeoutErr
    }
    throw caught
  } finally {
    if (timerId) clearTimeout(timerId)
    init?.signal?.removeEventListener('abort', cancel)
  }
}

export interface SessionIdentity {
  user: { login: string; name: string | null; avatar_url: string; id?: string | number } | null
  provider?: 'github' | 'google' | null
  hasPrivateContributionsScope?: boolean
  expiresAt?: number
}

export function canDisplayDashboard(data: Dashboard, session: SessionIdentity) {
  if (!data.privateContributions && !data.contributions?.privateContributionCount) return true
  return session.provider === 'github' && session.hasPrivateContributionsScope === true &&
    typeof session.user?.id === 'number' && session.user.id === data.user.id &&
    session.user.login.toLowerCase() === data.user.login.toLowerCase()
}

export function useDashboard(initialUsername: string, session: SessionIdentity) {
  const [data, setData] = useState<Dashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<DashboardError | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const genRef = useRef(0)

  const load = useCallback(async (username: string) => {
    const currentGen = ++genRef.current

    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }
    const controller = new AbortController()
    abortControllerRef.current = controller

    setLoading(true)
    setError(null)
    setData(null)

    try {
      const cleanUser = username.replace(/^@/, '').trim()
      const response = await request<unknown>(
        `/api/dashboard/${encodeURIComponent(cleanUser)}`,
        { signal: controller.signal }
      )
      const result = readDashboard(response, cleanUser)
      if (!canDisplayDashboard(result, session)) throw new Error('Private profile unavailable. Please sign in again.')
      if (genRef.current === currentGen) {
        setData(result)
        setLoading(false)
      }
      return result
    } catch (caught: unknown) {
      const isAbort = caught instanceof Error && caught.name === 'AbortError'
      if (isAbort && controller.signal.aborted && genRef.current !== currentGen) {
        return
      }

      if (genRef.current === currentGen) {
        const message = caught instanceof Error ? caught.message : 'Unable to load GitHub data.'
        const custom = caught as Partial<DashboardError>
        const status = typeof custom?.status === 'number' ? custom.status : undefined
        const authError = Boolean(custom?.authError)
        const rateLimit = Boolean(custom?.rateLimit) || status === 429
        const reset = custom?.reset ?? null
        const retryAfter = custom?.retryAfter ?? null
        const secondary = Boolean(custom?.secondary)
        const timedOut = Boolean(custom?.timedOut) || status === 504

        const errObj: DashboardError = { message, status, authError, sessionExpired: custom?.sessionExpired, rateLimit, reset, retryAfter, secondary, timedOut }
        setError(errObj)
        setLoading(false)
      }
      return undefined
    }
  }, [session.provider, session.hasPrivateContributionsScope, session.user?.login, session.user?.id])

  useEffect(() => {
    void load(initialUsername)
    return () => {
      genRef.current++
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
      }
    }
  }, [initialUsername, load])

  return { data, loading, error, load }
}

export async function compareDashboards(left: string, right: string, signal?: AbortSignal) {
  const response = await request<unknown>(`/api/compare/${encodeURIComponent(left)}/${encodeURIComponent(right)}`, { signal })
  if (!isRecord(response)) invalidResponse()
  const result: CompareResponse = { left: readDashboard(response.left, left), right: readDashboard(response.right, right) }
  return result
}

export async function consumeGuestSearch(username?: string, signal?: AbortSignal) {
  const usage = await request<{ allowed: boolean; authenticated: boolean; searchesRemaining: number | null; loginRequired?: boolean }>(
    '/api/search/consume',
    {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(username ? { username } : {})
    }
  )
  if (typeof usage.allowed !== 'boolean') invalidResponse()
  return usage
}

export async function generateSummary(username: string, signal?: AbortSignal) {
  const result = await request<{ summary: string; model: string; cached?: boolean; privateSubjectId?: number }>(
    `/api/summary/${encodeURIComponent(username)}`, { method: 'POST', signal }
  )
  if (typeof result.summary !== 'string' || !result.summary.trim() ||
      (result.privateSubjectId !== undefined && (!Number.isSafeInteger(result.privateSubjectId) || result.privateSubjectId <= 0))) {
    invalidResponse()
  }
  return result
}

export async function getSessionUser() {
  const session = await request<SessionIdentity>('/api/me', { cache: 'no-store' })
  if (!('user' in session) || (session.user !== null && (!isRecord(session.user) ||
      typeof session.user.login !== 'string' || !session.user.login.trim())) ||
      (session.provider != null && session.provider !== 'github' && session.provider !== 'google') ||
      (session.hasPrivateContributionsScope !== undefined && typeof session.hasPrivateContributionsScope !== 'boolean') ||
      (session.expiresAt !== undefined && !Number.isFinite(session.expiresAt))) invalidResponse()
  return session
}
