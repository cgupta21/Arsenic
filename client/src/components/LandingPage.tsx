import { useState, type FormEvent } from 'react'
import {
  Activity,
  ArrowRight,
  FolderGit2,
  GitCompareArrows,
  Search,
  ShieldCheck,
} from 'lucide-react'
import { normalizeGithubInput } from '../lib/normalizeGithubInput'

interface LandingPageProps {
  onSearch: (username: string) => void
  searchError?: string | null
  onSearchEdit?: () => void
  onCompare: () => void
  onExplore: () => void
  onOpenPrivacy: () => void
}

const EXAMPLE_PROFILES = ['cgupta21', 'torvalds', 'octocat'] as const

/**
 * Deterministic 28-week x 7-day illustrative contribution pattern (0–4 intensity).
 * Rendered purely as static sample data — never presented as live telemetry.
 */
const SAMPLE_WEEKS = 28
const SAMPLE_DAYS = 7
const SAMPLE_CELLS: readonly number[] = Array.from(
  { length: SAMPLE_WEEKS * SAMPLE_DAYS },
  (_, index) => {
    const col = Math.floor(index / SAMPLE_DAYS)
    const row = index % SAMPLE_DAYS
    const wave = (col * 5 + row * 7 + (col % 3) * 2) % 13
    if (wave < 4) return 0
    if (wave < 7) return 1
    if (wave < 10) return 2
    if (wave < 12) return 3
    return 4
  }
)

export function LandingPage({
  onSearch,
  searchError,
  onSearchEdit,
  onCompare,
  onExplore,
  onOpenPrivacy,
}: LandingPageProps) {
  const [heroSearchInput, setHeroSearchInput] = useState('')
  const [heroSearchError, setHeroSearchError] = useState<string | null>(null)

  const handleHeroSubmit = (e: FormEvent) => {
    e.preventDefault()
    onSearchEdit?.()
    const { username, error } = normalizeGithubInput(heroSearchInput)
    if (error) {
      setHeroSearchError(error)
      return
    }
    setHeroSearchError(null)
    if (username) {
      onSearch(username)
    }
  }

  return (
    <div className="cmLanding">
      {/* Hero Section */}
      <section className="cmHero" aria-labelledby="hero-heading">
        <div className="cmHeroInner">
          <h1 id="hero-heading" className="cmHeroTitle">
            Beyond the commits.
          </h1>

          <p className="cmHeroSubtitle">
            Understand developer activity, repositories and contribution patterns.
          </p>

          <form
            className="cmSearchForm"
            onSubmit={handleHeroSubmit}
            role="search"
            aria-label="Developer profile search"
          >
            <div className="cmSearchBar">
              <label htmlFor="landing-search-input" className="srOnly">
                GitHub username or profile URL
              </label>
              <Search size={20} className="cmSearchIcon" aria-hidden="true" />
              <input
                id="landing-search-input"
                type="text"
                value={heroSearchInput}
                onChange={(e) => {
                  onSearchEdit?.()
                  setHeroSearchInput(e.target.value)
                  if (heroSearchError) setHeroSearchError(null)
                }}
                placeholder="GitHub username or profile URL"
                aria-label="GitHub username or profile URL"
                aria-invalid={Boolean(heroSearchError)}
                aria-describedby={heroSearchError || searchError ? 'landing-search-error' : 'landing-search-hint'}
                autoComplete="off"
                spellCheck={false}
                className="cmSearchInput"
              />
              <button type="submit" className="cmSearchSubmit" id="landing-analyze-btn">
                <span>Analyze</span>
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>

            {(heroSearchError || searchError) && (
              <p id="landing-search-error" className="cmSearchError" role="alert">
                {heroSearchError || searchError}
              </p>
            )}

            <p id="landing-search-hint" className="cmSearchHint">
              3 free searches · No account required
            </p>

            <div className="cmSuggestions" aria-label="Example GitHub profiles">
              <span className="cmSuggestionsLabel">Examples:</span>
              {EXAMPLE_PROFILES.map((handle) => (
                <button
                  key={handle}
                  type="button"
                  className="cmSuggestionPill"
                  onClick={() => { setHeroSearchError(null); onSearch(handle) }}
                >
                  @{handle}
                </button>
              ))}
            </div>
          </form>
        </div>

        {/* Lightweight Sample Contribution Visualization */}
        <div className="cmSampleCard" aria-label="Sample contribution activity visualization">
          <div className="cmSampleHeader">
            <span className="cmSampleTitle">Contribution activity</span>
            <span className="cmSampleBadge">Sample</span>
          </div>

          <div className="cmSampleGrid" role="img" aria-label={`Illustrative 28-week contribution activity heatmap sample. ${[0, 1, 2, 3, 4].map(level =>
            `${SAMPLE_CELLS.filter(cell => cell === level).length} days at intensity ${level}`
          ).join(', ')}.`}>
            {SAMPLE_CELLS.map((level, idx) => (
              <span key={idx} className={`cmSampleCell lvl-${level}`} />
            ))}
          </div>

          <div className="cmSampleFooter">
            <span className="cmSampleNote">
              Illustrative pattern — search a public profile for live GitHub activity.
            </span>
            <div className="cmSampleLegend" aria-hidden="true">
              <span>Less</span>
              <i className="cmSampleCell lvl-0" />
              <i className="cmSampleCell lvl-1" />
              <i className="cmSampleCell lvl-2" />
              <i className="cmSampleCell lvl-3" />
              <i className="cmSampleCell lvl-4" />
              <span>More</span>
            </div>
          </div>
        </div>
      </section>

      {/* Essential Capabilities */}
      <section id="capabilities" className="cmCapabilities" aria-labelledby="capabilities-heading">
        <div className="cmSectionHead">
          <h2 id="capabilities-heading" className="cmSectionTitle">
            Built for clear developer signals
          </h2>
          <p className="cmSectionSubtitle">
            Focused analytics over public GitHub profiles, without setup or noise.
          </p>
        </div>

        <div className="cmCapabilitiesGrid">
          <article className="cmCapItem">
            <div className="cmCapIcon" aria-hidden="true">
              <Activity size={20} />
            </div>
            <h3>Developer activity analytics</h3>
            <p>
              Review contribution cadence, active streaks, and commit timing patterns from public GitHub activity.
            </p>
          </article>

          <article className="cmCapItem">
            <div className="cmCapIcon" aria-hidden="true">
              <FolderGit2 size={20} />
            </div>
            <h3>Repository insights</h3>
            <p>
              Inspect public repository health, primary languages, star adoption, and maintenance status at a glance.
            </p>
            <button type="button" className="cmCapLink" onClick={onExplore}>
              Explore showcase <ArrowRight size={15} aria-hidden="true" />
            </button>
          </article>

          <article className="cmCapItem">
            <div className="cmCapIcon" aria-hidden="true">
              <GitCompareArrows size={20} />
            </div>
            <h3>Developer comparison</h3>
            <p>
              Compare two public GitHub profiles side-by-side across activity, repositories, and collaboration metrics.
            </p>
            <button type="button" className="cmCapLink" onClick={onCompare}>
              Open compare <ArrowRight size={15} aria-hidden="true" />
            </button>
          </article>

          <article className="cmCapItem">
            <div className="cmCapIcon" aria-hidden="true">
              <ShieldCheck size={20} />
            </div>
            <h3>Read-only access and privacy</h3>
            <p>
              Uses read-only OAuth scopes and encrypted session cookies with no persistent application database.
            </p>
            <button type="button" className="cmCapLink" onClick={onOpenPrivacy}>
              Privacy details <ArrowRight size={15} aria-hidden="true" />
            </button>
          </article>
        </div>
      </section>
    </div>
  )
}
