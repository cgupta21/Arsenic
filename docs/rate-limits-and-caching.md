# Rate Limiting & Caching Architecture

This document explains GitHub API rate limits, application-level rate limiting, in-memory caching behavior, and the architectural trade-offs of running in serverless environments.

---

## 1. Upstream GitHub API Rate Limits

GitHub enforces strict rate limits on upstream API requests:

| Access Mode | Rate Limit | Telemetry Source | Capabilities |
|:---|:---|:---|:---|
| **Unauthenticated (Public API)** | 60 requests / hour per IP address | Public events feed (`/users/:username/events/public`) | Up to 30 days and 200 events per profile. Missing dates remain unknown. |
| **Service token or verified GitHub self-analysis** | Credential and API dependent | GitHub GraphQL API & REST endpoints | Up to 365 UTC calendar dates, private counts when authorized, and reported language bytes. Missing dates stay unknown. The public event feed is separate. |

### Upstream Rate Limit Protection
- **Server Token Injection:** A server-side `GITHUB_TOKEN` supplies a shared budget for public requests. A verified GitHub self-request uses its own credential. Google sign-in does not change the upstream budget.
- **In-Flight Request Deduplication:** Concurrent public requests for the same profile and tier may share an operation within one process.
- **Caching:** Public dashboard freshness defaults to 10 minutes (`CACHE_TTL_SECONDS = 600`). Private self-data bypasses the dashboard, in-flight and summary caches. Expired entries are rejected on read and swept every 30 seconds while the process runs. Freshness limits do not guarantee deletion at expiry.

---

Each profile operation has a 17-second work deadline after admission, including guest queue time. GitHub REST and GraphQL calls and OAuth JSON requests have a 9-second default deadline through body parsing, with an 8 MiB response limit. Commit sampling stops after 3.5 seconds. Required public REST profile and repository reads may retry once after 75 ms on a network failure or HTTP 502, 503 or 504 within the original deadline. GraphQL, OAuth, identity checks, optional feeds and pagination use a single attempt.

Primary and secondary throttle signals on required requests yield 429 with validated reset and retry information where available. A bare public GraphQL 429 without explicit throttle headers or structured throttle errors retains the estimated REST fallback. A failed optional feed can produce a partial result with unavailable or incomplete coverage. Failed calls and cancelled jobs release their permits.

The REST feed counts public event actions separately from estimated contributions. Pushes use distinct commit counts when available. Opened issues and pull requests and submitted reviews count once. Watches, forks, comments and closed issues do not add contributions. Short feeds are incomplete. A full page at the local cap is marked limit reached, and an unavailable feed has no observed values. See [GitHub event retention](https://docs.github.com/en/rest/activity/events#about-github-events).

## 2. Application Rate Limiting Middleware

Arsenic protects its backend endpoints using `express-rate-limit`:

### General API Limiter (`/api/*`)
- **Threshold:** 90 requests per minute per client IP (`windowMs: 60_000`, `max: 90`).
- **Headers:** Uses draft-8 rate limit headers (`standardHeaders: 'draft-8'`, `legacyHeaders: false`).
- **Scope:** Applied across all data and health routes before JSON parsing. Authentication routes also have a 30-request limit per IP per 15 minutes.

### Developer Summary Limiter (`/api/summary/:username`)
- **Threshold:** 5 requests per 10 minutes per IP (`windowMs: 10 * 60_000`, `max: 5`).
- **Configurable:** Overridable via `SUMMARY_LIMIT_PER_10_MIN`.
- **Purpose:** Prevents excessive load on the deterministic narrative generation engine.

### Daily Summary Server Cap
- **Threshold:** 200 summary generations per day per process per UTC day (`SUMMARY_DAILY_CAP`). A miss reserves a slot before asynchronous work. Failure releases the original day’s slot. Identical public misses share one reservation.
- **Cache Pre-Check:** The public summary cache (`summaryCache`, 1-hour TTL) is evaluated before checking the daily cap. Private summaries require a fresh authorization check and count toward the daily cap. Cached hits return immediately with `{ cached: true }` and do not consume daily cap allowance.

---

## 3. In-Memory Caching Architecture

The process uses least-recently-used eviction with fixed expiration times. Entries include serialized UTF-8 keys and values in the byte budget. Oversized records skip storage. Count ceilings limit per-entry overhead. These budgets measure serialized data and heap usage also includes transient objects and runtime overhead.

- **Profile & Comparison Cache (`cache`):** Stores normalized GitHub profile and repository telemetry with a default TTL of 600 seconds (10 minutes). Minimum enforced TTL is 60 seconds. At most 256 entries and 16 MiB are retained.
- **Summary Cache (`summaryCache`):** Stores generated deterministic developer narratives with a 1-hour TTL, 200 entries and 1 MiB.
- **In-flight work** has separate limits of 24 public dashboard keys and 24 public summary keys. The final subscriber leaving cancels shared work. The JSON upstream pool has 16 permits and returns 503 when full. A guest queue admits up to 64 requests, with up to 1,024 recent snapshots or 512 KiB for 60 seconds.
- **OAuth state** has separate limits of 4,096 current flows and 4,096 consumed states. The server prunes expired records on transaction activity. The ten-minute validity window remains in effect.

---

## 4. Multi-Instance & Serverless Behavior

When deployed on serverless platforms such as Vercel:

- **Local Instance State:** In-memory rate limiting is local to a serverless instance and does not provide globally shared limits across instances. Each warm serverless container maintains its own process memory, which resets on cold starts or when requests are routed to new containers.
- **Cache Behavior Across Instances:** Cache hits occur when requests land on a warm container with active entries. Cold or separate instances can initiate new provider calls against the same GitHub quota. The daily counter, request limits, guest queue and deduplication are process-local.
- **Shared Storage as a Scaling Option:** A shared store such as Redis is a scaling option if globally synchronized rate limits and centralized cross-instance caching are required in the future.
