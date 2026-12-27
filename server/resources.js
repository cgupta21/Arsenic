import { Buffer } from 'node:buffer'

// Count bounds Map overhead. Bytes measure the serialized keys and values.
export class ExpiringCache {
  #entries = new Map()
  #bytes = 0
  #timer

  constructor(maxEntries, maxBytes) {
    this.maxEntries = maxEntries
    this.maxBytes = maxBytes
  }

  get size() { return this.#entries.size }
  get bytes() { return this.#bytes }
  keys() { return this.#entries.keys() }

  get(key) {
    const entry = this.#entries.get(key)
    if (!entry) return
    if (entry.value.expires <= Date.now()) {
      this.delete(key)
      return
    }
    this.#entries.delete(key)
    this.#entries.set(key, entry)
    return entry.value
  }

  has(key) { return this.get(key) !== undefined }

  delete(key) {
    const entry = this.#entries.get(key)
    if (!entry) return false
    this.#bytes -= entry.bytes
    return this.#entries.delete(key)
  }

  clear() {
    this.#entries.clear()
    this.#bytes = 0
    globalThis.clearInterval(this.#timer)
    this.#timer = undefined
  }

  #expire() {
    const now = Date.now()
    for (const [key, entry] of this.#entries) {
      if (entry.value.expires <= now) this.delete(key)
    }
    if (!this.size) this.clear()
  }

  set(key, value) {
    this.delete(key)
    if (!Number.isFinite(value.expires) || value.expires <= Date.now()) return this
    const bytes = Buffer.byteLength(JSON.stringify([key, value]))
    if (bytes > this.maxBytes) return this
    this.#expire()
    while (this.size >= this.maxEntries || this.#bytes + bytes > this.maxBytes) {
      this.delete(this.#entries.keys().next().value)
    }
    this.#entries.set(key, { value, bytes })
    this.#bytes += bytes
    this.#timer ??= globalThis.setInterval(() => this.#expire(), 30_000).unref()
    return this
  }
}

export function busy() {
  return Object.assign(new Error('Service capacity reached.'), { status: 503 })
}

// A disconnected caller must not cancel a shared job with other readers.
export async function sharedWork(registry, key, producer, signal) {
  signal?.throwIfAborted()
  let job = registry.get(key)
  if (!job) {
    if (registry.size >= 24) throw busy()
    const controller = new AbortController()
    const promise = Promise.resolve().then(() => producer(controller.signal)).finally(() => {
      if (registry.get(key) === job) registry.delete(key)
    })
    job = { controller, promise, readers: 0 }
    registry.set(key, job)
  }
  job.readers++
  let cancel
  try {
    if (!signal) return await job.promise
    const disconnected = new Promise((_, reject) => {
      cancel = () => reject(signal.reason)
      signal.addEventListener('abort', cancel, { once: true })
    })
    return await Promise.race([job.promise, disconnected])
  } finally {
    signal?.removeEventListener('abort', cancel)
    if (--job.readers === 0 && registry.get(key) === job) {
      registry.delete(key)
      job.controller.abort()
    }
  }
}

export function integerSetting(name, fallback, min, max) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error('Invalid ' + name + ' configuration.')
  }
  return value
}
