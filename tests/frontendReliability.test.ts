import { afterEach, describe, expect, it, vi } from 'vitest'
import { profileSegment, recentHandles } from '../client/src/lib/normalizeGithubInput'
import { readDashboard } from '../client/src/lib/profileResponse'
import { compareDashboards, consumeGuestSearch, generateSummary, getSessionUser } from '../client/src/hooks/useDashboard'
import { buildRichMockDashboard } from './e2e/dashboardFixture'

afterEach(() => vi.restoreAllMocks())

describe('ARS-AUD-018 profile segments', () => {
  it.each(['%', '%E0%A4%A', '%2F', '%252F', '%40%40octocat', 'a--b', 'a'.repeat(40), 'a/b', ''])(
    'rejects invalid segment %s', raw => expect(profileSegment(raw)).toBeNull()
  )
  it('decodes a valid handle once', () => {
    expect(profileSegment('%40Octocat')).toBe('Octocat')
    expect(profileSegment('%4Fctocat')).toBe('Octocat')
    expect(profileSegment('%254Fctocat')).toBeNull()
  })
})

describe('ARS-AUD-021 optional recent history', () => {
  it.each(['{', 'false', 'null', '{"username":"a"}', '"alice"'])('ignores malformed storage %s', value => {
    expect(recentHandles(value)).toEqual([])
  })
  it('keeps eight valid distinct handles in recency order', () => {
    expect(recentHandles(JSON.stringify([null, 4, 'Alice', 'alice', {}, 'bad/name', 'bob', 'c', 'd', 'e', 'f', 'g', 'h', 'i'])))
      .toEqual(['Alice', 'bob', 'c', 'd', 'e', 'f', 'g', 'h'])
  })
  it('rejects a malformed guest preflight rather than navigating', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ allowed: 'true' }))
    await expect(consumeGuestSearch('alice')).rejects.toThrow('invalid response')
  })
})

describe('ARS-AUD-022 and 023 response admission', () => {
  it('checks subject, required arrays, timing and nested metrics before rendering', () => {
    const dashboard = buildRichMockDashboard('alice')
    expect(readDashboard(dashboard, 'Alice')).toBe(dashboard)
    for (const bad of [
      {}, { ...dashboard, repos: {} }, { ...dashboard, timing: { hours: null } },
      { ...dashboard, events: [null] }, { ...dashboard, contributions: { days: [null] } },
      { ...dashboard, intelligence: { ...dashboard.intelligence, engagement: {} } },
      { ...dashboard, api: null }, { ...dashboard, user: { ...dashboard.user, login: 'other' } }
    ]) expect(() => readDashboard(bad, 'alice')).toThrow('invalid response')
  })
  it('rejects non-JSON success, invalid session identity and non-string summary', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    fetch.mockResolvedValueOnce(new Response('<html>Unavailable</html>'))
    await expect(generateSummary('alice')).rejects.toThrow('invalid response')
    fetch.mockResolvedValueOnce(Response.json({ user: { login: 42 } }))
    await expect(getSessionUser()).rejects.toThrow('invalid response')
    fetch.mockResolvedValueOnce(Response.json({ summary: {} }))
    await expect(generateSummary('alice')).rejects.toThrow('invalid response')
  })
  it('rejects incomplete or swapped pairs', async () => {
    const left = buildRichMockDashboard('alice')
    const right = buildRichMockDashboard('bob')
    const fetch = vi.spyOn(globalThis, 'fetch')
    fetch.mockResolvedValueOnce(Response.json({ left }))
    await expect(compareDashboards('alice', 'bob')).rejects.toThrow('invalid response')
    fetch.mockResolvedValueOnce(Response.json({ left: right, right: left }))
    await expect(compareDashboards('alice', 'bob')).rejects.toThrow('invalid response')
  })
})
