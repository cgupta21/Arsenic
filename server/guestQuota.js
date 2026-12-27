import { createHash, randomUUID } from 'node:crypto'
import { busy, ExpiringCache } from './resources.js'

const LIMIT = 3
const SHOWCASE = 'cgupta21'
const recent = new ExpiringCache(1024, 512 * 1024)
const pending = new Map()
let waiting = 0

function snapshot(session) {
  const profiles = Array.isArray(session.searchedProfiles) ? session.searchedProfiles : []
  const searchedProfiles = [...new Set(profiles.map(name => name.toLowerCase()))]
  const guestSearches = Math.max(searchedProfiles.length, session.guestSearches || 0)
  return { searchedProfiles, guestSearches }
}

function guestKey(req) {
  if (req.session.guestId) return req.session.guestId
  // Older seals lack a guest ID. Keep only a digest of the matching session cookie.
  const cookie = req.headers.cookie?.match(/(?:^|;\s*)session=([^;]+)/)?.[1]
  return cookie ? createHash('sha256').update(cookie).digest('hex') : randomUUID()
}

// Serialize updates for this guest. The short-lived snapshot bridges out-of-order
// responses and overlapping requests that arrived with the same older cookie.
export async function withGuestQuota(req, usernames, load, { authenticated, preflight = false } = {}) {
  if (authenticated) return load(null)
  if (waiting >= 64) throw busy()
  const key = guestKey(req)
  const previous = pending.get(key)
  let release
  const turn = new Promise(resolve => { release = resolve })
  pending.set(key, turn)
  waiting++
  let cancel
  try {
    if (previous) {
      const cancelled = new Promise((_, reject) => {
        cancel = () => reject(req.workSignal.reason)
        req.workSignal.addEventListener('abort', cancel, { once: true })
      })
      await Promise.race([previous, cancelled])
    }
    req.workSignal.throwIfAborted()
    const cookie = snapshot(req.session)
    const latest = recent.get(key)
    const current = latest && latest.guestSearches > cookie.guestSearches ? latest : cookie
    const needed = [...new Set(usernames.map(name => name.toLowerCase()))]
      .filter(name => name !== SHOWCASE && !current.searchedProfiles.includes(name))
    const cost = usernames.length ? needed.length : 1
    const remaining = LIMIT - current.guestSearches
    if (cost > remaining) {
      throw Object.assign(new Error("You've used your 3 free searches. Sign in with GitHub to continue."), {
        guestLimit: true
      })
    }
    const result = await load(preflight ? remaining : remaining - cost)
    req.workSignal.throwIfAborted()
    if (!preflight && (cost || current !== cookie)) {
      const next = {
        searchedProfiles: [...current.searchedProfiles, ...needed],
        guestSearches: current.guestSearches + cost
      }
      Object.assign(req.session, next, { guestId: key })
      await req.session.save()
      recent.set(key, { ...next, expires: Date.now() + 60_000 })
    }
    return result
  } finally {
    req.workSignal.removeEventListener('abort', cancel)
    // A cancelled waiter must not let later requests pass an active writer.
    release(previous)
    void turn.then(() => {
      waiting--
      if (pending.get(key) === turn) pending.delete(key)
    })
  }
}
