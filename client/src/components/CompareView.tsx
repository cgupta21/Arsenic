import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftRight, CheckCircle2, FolderGit2, Info, Search, ShieldAlert, Users } from 'lucide-react'
import type { CompareResponse, Dashboard } from '../types'
import { canDisplayDashboard, compareDashboards, type SessionIdentity } from '../hooks/useDashboard'
import { normalizeGithubInput } from '../lib/normalizeGithubInput'
import { compactNumber, contributionLabel } from '../lib/analytics'
import { compareMetric } from '../../../shared/intelligence.js'

function CompareColumn({ title, data }: { title: string; data: Dashboard }) {
  const intel = data.intelligence
  const nonForkRepos = intel?.maintenance?.repositoryCoverage?.observedNonForkRepos ?? data.repos.filter((r) => !r.fork).length
  const totalStars = intel?.adoption?.totalStargazersCount?.value ?? data.repos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0)

  return (
    <article className="compareColumn">
      <div className="compareIdentity">
        <img src={data.user.avatar_url} alt={`${data.user.login} avatar`} />
        <div className="compareIdentityMeta">
          <b>{data.user.name || data.user.login}</b>
          <span>@{data.user.login}</span>
        </div>
        <span className="compareRoleBadge">{title}</span>
      </div>
      <div className="compareStats">
        <div><span>{contributionLabel(data)}{data.privateContributions && ' · may include private activity'}</span><b>{data.contributions.total != null ? compactNumber(data.contributions.total) : '—'}</b></div>
        <div><span>Non-Fork Repos</span><b>{nonForkRepos}</b></div>
        <div><span>Stars</span><b>{compactNumber(totalStars)}</b></div>
        <div><span>Followers</span><b>{compactNumber(data.user.followers)}</b></div>
      </div>
    </article>
  )
}

export function CompareView({ initialLeft, initialRight, session }: { initialLeft: string; initialRight: string; session: SessionIdentity }) {
  const params = new URLSearchParams(window.location.search)
  const [left, setLeft] = useState(params.get('a') || initialLeft || 'cgupta21')
  const [right, setRight] = useState(params.get('b') || initialRight || 'torvalds')
  const [result, setResult] = useState<CompareResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const pending = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    const restore = () => {
      clear()
      const params = new URLSearchParams(window.location.search)
      setLeft(params.get('a') || 'octocat')
      setRight(params.get('b') || 'torvalds')
    }
    window.addEventListener('popstate', restore)
    return () => {
      pending.current?.abort()
      window.removeEventListener('popstate', restore)
    }
  }, [])

  const clear = () => {
    pending.current?.abort()
    pending.current = null
    setLoading(false)
    setResult(null)
    setError('')
  }

  const run = async (event: React.FormEvent) => {
    event.preventDefault()
    clear()
    const first = normalizeGithubInput(left)
    const second = normalizeGithubInput(right)
    if (!first.username || !second.username) {
      setError(first.error || second.error || 'Enter both GitHub usernames.')
      return
    }
    const nextQuery = new URLSearchParams({ a: first.username, b: second.username }).toString()
    if (window.location.search !== '?' + nextQuery) {
      try {
        window.history.pushState({}, '', '/compare?' + nextQuery)
      } catch {
        setError('Could not update the comparison URL. Please try again.')
        return
      }
    }
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    try {
      const next = await compareDashboards(first.username, second.username, controller.signal)
      if (controller.signal.aborted || pending.current !== controller) return
      if (!canDisplayDashboard(next.left, session) || !canDisplayDashboard(next.right, session)) {
        setResult(null)
        throw new Error('Private profile unavailable. Please sign in again.')
      }
      setResult(next)
    } catch (caught) {
      if (controller.signal.aborted) return
      setError(caught instanceof Error ? caught.message : 'Comparison failed.')
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setLoading(false)
      }
    }
  }

  return (
    <section className="comparePage">
      <div className="sectionHead compact">
        <div>
          <h1>Compare developers</h1>
          <p>Metric-specific side-by-side comparison across multidimensional intelligence.</p>
        </div>
      </div>
      <form className="compareForm" onSubmit={run}>
        <div>
          <label htmlFor="compare-left">Developer A</label>
          <div className="inputWrap">
            <Users size={16} aria-hidden="true" />
            <input
              id="compare-left"
              value={left}
              onChange={(e) => { clear(); setLeft(e.target.value) }}
              placeholder="GitHub username"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>
        <ArrowLeftRight className="compareArrow" aria-hidden="true" />
        <div>
          <label htmlFor="compare-right">Developer B</label>
          <div className="inputWrap">
            <Users size={16} aria-hidden="true" />
            <input
              id="compare-right"
              value={right}
              onChange={(e) => { clear(); setRight(e.target.value) }}
              placeholder="GitHub username"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>
        <button className="primaryBtn compareSubmitBtn" disabled={loading}>
          <Search size={16} aria-hidden="true" />
          <span>{loading ? 'Comparing…' : 'Compare'}</span>
        </button>
      </form>

      {error && <div className="error" role="alert">{error}</div>}

      {result && (
        <div className="compareGrid">
          <CompareColumn title="Developer A" data={result.left} />
          <CompareColumn title="Developer B" data={result.right} />

          {result.left.intelligence && result.right.intelligence && (
            <div className="dimensionalComparisonSection">
              <h2 className="compareSectionTitle">
                <Info size={18} aria-hidden="true" />
                <span>Multidimensional Metric Comparisons</span>
              </h2>
              <div className="compareMetricsGrid">
                {[
                  { key: 'account_followers', label: 'Current Followers' },
                  { key: 'repo_total_stars', label: 'Repository Total Stars' },
                  { key: 'repo_non_archived_stars', label: 'Non-Archived Stars' },
                  { key: 'repo_archived_stars', label: 'Archived Stars' },
                  { key: 'repo_forks', label: 'Forks Count' },
                  {
                    key: result.left.intelligence.activity.source === 'graphql_calendar' && result.right.intelligence.activity.source === 'graphql_calendar'
                      ? 'graphql_recorded_contribution_days'
                      : 'rest_observed_public_event_days',
                    label: result.left.intelligence.activity.source === 'graphql_calendar' && result.right.intelligence.activity.source === 'graphql_calendar'
                      ? 'Calendar contribution days' : 'Public event days'
                  },
                  { key: 'rest_pr_event_actions', label: 'Public PR event actions' }
                ].map(({ key, label }) => {
                  try {
                    const comp = compareMetric(result.left, result.right, key)
                    const winnerText = comp.eligible
                      ? comp.winner === 'tie'
                        ? 'Tie'
                        : `${comp.winner === 'profile_a' ? result.left.user.login : result.right.user.login} leads`
                      : 'Comparison Locked'

                    return (
                      <div key={key} className="compareMetricCard">
                        <span className="compareMetricLabel">{label}</span>
                        <div className="compareMetricValues">
                          <span className={comp.eligible && comp.winner === 'profile_a' ? 'isLeader' : ''}>
                            @{result.left.user.login}: <b>{comp.valueA != null ? comp.valueA.toLocaleString() : '—'}</b>
                          </span>
                          <span className={comp.eligible && comp.winner === 'profile_b' ? 'isLeader' : ''}>
                            @{result.right.user.login}: <b>{comp.valueB != null ? comp.valueB.toLocaleString() : '—'}</b>
                          </span>
                        </div>
                        <span className={`compareMetricBadge ${comp.eligible ? (comp.winner === 'tie' ? 'tie' : 'leader') : 'locked'}`}>
                          {comp.eligible ? <CheckCircle2 size={13} aria-hidden="true" /> : <ShieldAlert size={13} aria-hidden="true" />}
                          <span>{winnerText}{comp.reason ? ` (${comp.reason})` : ''}</span>
                        </span>
                      </div>
                    )
                  } catch {
                    return null
                  }
                })}
              </div>

              <div className="compareMaintenanceSection">
                <h2 className="compareSubTitle">
                  <FolderGit2 size={16} aria-hidden="true" />
                  <span>Repository Maintenance (Factual Side-by-Side Breakdown)</span>
                </h2>
                <div className="compareMaintenanceGrid">
                  {[
                    { label: 'Non-Fork Repos', a: result.left.intelligence.maintenance.repositoryCoverage.observedNonForkRepos, b: result.right.intelligence.maintenance.repositoryCoverage.observedNonForkRepos },
                    { label: 'Pushed within 90 days', a: result.left.intelligence.maintenance.activeCount.value, b: result.right.intelligence.maintenance.activeCount.value },
                    { label: 'Inactive Repos', a: result.left.intelligence.maintenance.inactiveCount.value, b: result.right.intelligence.maintenance.inactiveCount.value },
                    { label: 'Archived Repos', a: result.left.intelligence.maintenance.archivedCount.value, b: result.right.intelligence.maintenance.archivedCount.value },
                  ].map((item) => (
                    <div key={item.label} className="compareMaintenanceCard">
                      <span className="compareMetricLabel">{item.label}</span>
                      <div className="compareMetricValues">
                        <span>@{result.left.user.login}: <b>{item.a ?? '—'}</b></span>
                        <span>@{result.right.user.login}: <b>{item.b ?? '—'}</b></span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
