import { Archive, ArrowUpRight, GitBranch, Star } from 'lucide-react'
import type { Repo } from '../types'
import { compactNumber, relativeDays } from '../lib/analytics'

export function RepoCard({ repo }: { repo: Repo }) {
  const status = repo.status || 'unknown'
  const hasPush = repo.pushed_at && Number.isFinite(Date.parse(repo.pushed_at)) && Date.parse(repo.pushed_at) <= Date.now()
  const timestampText = hasPush ? `Last push ${repo.daysSince ?? relativeDays(repo.pushed_at)}d ago`
    : repo.updated_at && Number.isFinite(Date.parse(repo.updated_at)) ? `Repository metadata updated ${relativeDays(repo.updated_at)}d ago`
    : 'Push date unavailable'

  return (
    <a className="repoCard" href={repo.html_url} target="_blank" rel="noreferrer">
      <div className="repoTop">
        <div className={`repoStatus repoStatus--${status}`}>
          <span className={`statusDot ${status}`} />
          <span>{status}</span>
        </div>
        <ArrowUpRight size={16} aria-hidden="true" className="repoArrow" />
      </div>
      <h3>{repo.name}</h3>
      <p>{repo.description || 'No description provided.'}</p>
      <div className="repoMeta">
        <span className="repoLangBadge">
          <span
            className="repoLangDot"
            style={{ background: repo.languageColor || 'var(--terracotta)' }}
            aria-hidden="true"
          />
          {repo.language || 'Unknown'}
        </span>
        <span><Star size={14} aria-hidden="true" />{compactNumber(repo.stargazers_count)}</span>
        <span><GitBranch size={14} aria-hidden="true" />{compactNumber(repo.forks_count)}</span>
        <span>{repo.openIssueSource === 'rest' ? 'Open issues and PRs' : 'Open issues'} {repo.open_issues_count}</span>
        {repo.archived && <span className="repoArchivedBadge"><Archive size={13} aria-hidden="true" />Archived</span>}
      </div>
      <small className="repoUpdated">{timestampText} · issue ratio {repo.issueRatio == null ? '—' : `${repo.issueRatio}%`} · {repo.openIssueSource === 'rest' ? 'open issues and PRs' : 'open issues'} / (stars + forks + 1)</small>
    </a>
  )
}
