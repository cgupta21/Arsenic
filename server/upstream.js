import { Buffer } from 'node:buffer'
import { setTimeout as delay } from 'node:timers/promises'
import { busy, integerSetting } from './resources.js'

export const GITHUB_REQUEST_TIMEOUT_MS = integerSetting('GITHUB_FETCH_TIMEOUT_MS', 9000, 1, 60_000)
const MAX_BODY_BYTES = 8 * 1024 * 1024
let active = 0

async function readJson(response, signal) {
  const reader = response.body?.getReader()
  if (!reader) return null
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  const chunks = []
  let bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {})
        throw new Error('Response exceeds byte limit.')
      }
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'))
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

function rateInfo(response) {
  const headers = response.headers
  const reset = headers.get('x-ratelimit-reset')
  const retryAfter = headers.get('retry-after')
  const date = retryAfter?.endsWith(' GMT') ? Date.parse(retryAfter) : NaN
  const seconds = Number.isFinite(date) ? String(Math.max(0, Math.ceil((date - Date.now()) / 1000))) : retryAfter
  return {
    remaining: headers.get('x-ratelimit-remaining'),
    reset: /^\d{1,10}$/.test(reset) ? reset : null,
    retryAfter: /^\d{1,8}$/.test(seconds) ? seconds : null
  }
}

function upstreamError(response, body, rate) {
  const errors = Array.isArray(body?.errors) ? body.errors : []
  const messages = [body?.message, ...errors.map(error => error?.message)]
  const secondary = messages.some(message => /secondary rate limit|abuse detection/i.test(message))
  const limited = errors.some(error => error?.type === 'RATE_LIMITED' || error?.extensions?.code === 'RATE_LIMITED') ||
    (response.status === 403 && messages.some(message => /rate limit exceeded/i.test(message)))
  const throttled = limited || secondary || response.status === 429 ||
    (response.status === 403 && (rate.remaining === '0' || rate.retryAfter))
  const missing = errors.some(error => error?.type === 'NOT_FOUND' || error?.message?.includes?.('Could not resolve to a User'))
  const status = throttled ? 429 : missing ? 404 : response.ok ? 502 : response.status
  return Object.assign(new Error('Upstream request failed.'), {
    status, rate, secondary: secondary || (status === 429 && rate.remaining !== '0'),
    explicitThrottle: limited || secondary || Boolean(rate.retryAfter) || rate.remaining === '0'
  })
}

async function fetchJson(url, options, retry) {
  for (let attempt = 0; ; attempt++) {
    options.signal.throwIfAborted()
    let response
    try {
      response = await fetch(url, options)
    } catch (error) {
      if (!retry || attempt || options.signal.aborted || !(error instanceof TypeError)) throw error
      await delay(75, undefined, { signal: options.signal })
      continue
    }
    if (options.signal.aborted) {
      void response.body?.cancel().catch(() => {})
      options.signal.throwIfAborted()
    }
    const rate = rateInfo(response)
    if (retry && !attempt && [502, 503, 504].includes(response.status) && !response.headers.has('retry-after') && rate.remaining !== '0') {
      void response.body?.cancel().catch(() => {})
      await delay(75, undefined, { signal: options.signal })
      continue
    }
    const body = await readJson(response, options.signal).catch(error => {
      if (response.ok || options.signal.aborted) throw error
      return null
    })
    if (!response.ok || body?.errors?.length) throw upstreamError(response, body, rate)
    if (!body || typeof body !== 'object') throw new Error('Invalid upstream response.')
    return { body, rate, headers: response.headers }
  }
}

// Each permit covers headers, body and any retry. No waiting queue or retry on throttling.
export async function requestJson(url, options, retry = false) {
  if (active >= 16) throw busy()
  const controller = new AbortController()
  const cancel = () => controller.abort(options.signal.reason)
  options.signal?.throwIfAborted()
  options.signal?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => controller.abort(Object.assign(new Error('Upstream timed out.'), { status: 504 })), GITHUB_REQUEST_TIMEOUT_MS)
  active++
  try {
    const deadline = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
    })
    return await Promise.race([fetchJson(url, { ...options, redirect: 'error', signal: controller.signal }, retry), deadline])
  } finally {
    active--
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', cancel)
    controller.abort()
  }
}
