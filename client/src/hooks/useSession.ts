import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { getSessionUser, request, type SessionIdentity } from './useDashboard'

type Notify = (toast: { message: string; type: 'error' | 'success' }) => void

export function useSession(notify: Notify) {
  const [session, setSession] = useState<SessionIdentity>()
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutFailed, setLogoutFailed] = useState(false)
  const pending = useRef(false)
  const generation = useRef(0)
  const channel = useRef<BroadcastChannel | null>(null)

  const clear = useCallback(() => {
    generation.current++
    setSession(undefined)
  }, [])

  const refresh = useCallback(async () => {
    if (pending.current || logoutFailed) return
    const current = ++generation.current
    try {
      const next = await getSessionUser()
      if (generation.current === current) setSession(next)
    } catch {
      if (generation.current === current) {
        setSession({ user: null, provider: null })
        notify({ message: 'Could not verify your session. Please try again.', type: 'error' })
      }
    }
  }, [notify, logoutFailed])

  useEffect(() => {
    const hide = () => flushSync(clear)
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) void refresh()
    }
    const changed = () => {
      clear()
      void refresh()
    }
    const expired = () => {
      if (pending.current) return
      changed()
      channel.current?.postMessage('changed')
      notify({ message: 'GitHub authentication expired. Please sign in again.', type: 'error' })
    }
    const visible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('arsenic-session')
      channel.current.onmessage = changed
    }
    void refresh()
    if (window.location.pathname === '/dashboard') channel.current?.postMessage('changed')
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    window.addEventListener('arsenic-session-expired', expired)
    document.addEventListener('visibilitychange', visible)
    return () => {
      generation.current++
      channel.current?.close()
      channel.current = null
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
      window.removeEventListener('arsenic-session-expired', expired)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [clear, notify, refresh])

  useEffect(() => {
    if (!session?.expiresAt) return
    const timer = setTimeout(() => {
      clear()
      void refresh()
    }, Math.max(0, session.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [session?.expiresAt, clear, refresh])

  const signOut = async () => {
    if (pending.current) return
    pending.current = true
    setLoggingOut(true)
    setLogoutFailed(false)
    clear()
    try {
      const result = await request<{ ok: boolean }>('/auth/logout', { method: 'POST' })
      if (!result.ok) throw new Error('LOGOUT_FAILED')
      channel.current?.postMessage('changed')
      const next = await getSessionUser()
      if (next.user) throw new Error('LOGOUT_UNCONFIRMED')
      setSession(next)
      notify({ message: 'Signed out successfully.', type: 'success' })
    } catch {
      setLogoutFailed(true)
      notify({ message: 'Could not confirm sign-out. Please try again.', type: 'error' })
    } finally {
      pending.current = false
      setLoggingOut(false)
    }
  }

  return { session, loggingOut, signOut, logoutFailed }
}
