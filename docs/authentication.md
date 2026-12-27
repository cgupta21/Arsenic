# Authentication & Session Management

This document details Arsenic's authentication workflows, session handling architecture, guest search quotas, and OAuth configuration.

---

## 1. Session Architecture (`iron-session`)

Arsenic uses [iron-session](https://github.com/vvo/iron-session) for stateless, encrypted session storage:

- **Client-Side Encrypted Cookie:** Session state is stored inside an HTTP-only, encrypted and integrity-protected browser cookie (`session`) sealed using `iron-session` with `SESSION_SECRET`.
- **One active identity.** A successful sign-in replaces the entire previous identity. An unsuccessful attempt preserves an existing valid identity. A legacy GitHub session missing a stable ID or usable credential, and a session containing both providers, require a new sign-in. A limited GitHub sign-in can retain only verified identity and an explicit denial of private access.
- **Cookie attributes.** The browser receives HttpOnly, Path=/ and SameSite=Lax by default. Production requires Secure. Configuring SameSite=None also requires Secure. The session seal lasts seven days, with a browser Max-Age of 604740 seconds. Authenticated sessions also carry an absolute deadline. Re-saving a pending transaction cannot extend that deadline. A provider token with a shorter expiry takes precedence.
- **Contents.** Guest sessions contain the search counter and handles. GitHub sessions contain the verified numeric ID, login, display details and an explicit scope decision. Only an accepted read:user grant retains a GitHub access token inside the encrypted cookie. Google sessions contain the verified subject and display details. Neither Google tokens nor provider client secrets are stored in the session. The identity API returns selected profile fields, provider, scope flag and expiry without tokens. Oversize saves fail at the iron-session cookie limit of 4096 bytes.
- **Deployment.** Instances share the configured secret for session validation. OAuth transaction replay and supersession checks are local to each process. A valid copied session can survive browser logout until expiry or key rotation.

---

## 2. GitHub OAuth Authentication

GitHub sign-in removes the guest search allowance and can enable authenticated self-analysis. Public profile requests use the server credential when configured, or the public REST path otherwise.

### Read-Only Scopes
Arsenic strictly enforces least-privilege authorization and requests only:
- `read:user`

Zero repository permissions (no `repo` scope), zero write scopes, and zero private email scopes (`user:email`) are requested. Arsenic analyzes only public repositories and metadata.

### Transaction and identity verification

1. GET /auth/github requires both provider credentials. The server issues a random 48-character state, an S256 PKCE challenge and a sealed transaction in the HttpOnly oauth_state cookie and the session mirror. The verifier stays inside the sealed transaction. The transaction binds the provider, callback, trusted frontend origin and issue time for ten minutes. A cookie-only or session-only callback can be accepted. When both are present they must match.
2. GET /auth/github/callback verifies the transaction and consumes it before exchanging a single nonempty authorization code. Denied consent with valid state clears the transaction and returns to registration. A malformed or mismatched callback returns 400. A missing configuration returns 501. Provider or persistence failures return a generic 502 without raw provider data.
3. A successful token response and successful GitHub /user response are both required. The server validates a positive numeric account ID and GitHub login. It stores a new identity only after verification and successful persistence. A failed exchange, invalid profile or failed save leaves the prior valid identity in place. Successful sign-in redirects to /dashboard.
4. Private self-analysis requires a verified GitHub session, matching login, explicit read:user grant and personal token. Before a private dashboard, summary or comparison read, the server rechecks /user, the stable account ID and the current scopes. The GraphQL subject must also match. A rejected credential clears the browser session and returns a reauthentication error. Public fallback uses the service credential or unauthenticated REST and cannot grant private scope.
5. Private self-results bypass the shared dashboard, in-flight and summary caches. Public and estimated results retain their separate tiers. Public GraphQL visibility still depends on the service credential and the profile owner’s choices. Verify this boundary in staging.

> **Callback URL Distinction:** The public callback URL is `https://arsenic-rho.vercel.app/auth/github/callback` (or `http://127.0.0.1:5000/auth/github/callback` in local development). On Vercel, requests to this public path are routed to the serverless handler `api/auth/github/callback.js` via an edge rewrite in `vercel.json`. The GitHub OAuth application and `GITHUB_CALLBACK_URL` environment variable should always specify the public path (`/auth/github/callback`).

---

## 3. Google Cloud OAuth 2.0 Authentication

Google sign-in gives the same guest-cap exemption as GitHub. Google uses the public GitHub path with the shared server token or unauthenticated REST estimates. Neither provider removes service, API or summary limits. When either provider credential is missing, that provider’s initiation endpoint returns HTTP 501.

The Google authorization request uses openid, email and profile, the same provider-bound state and PKCE mechanism, and an independent nonce. The callback verifies the Google JWKS signature, RS256, issuer, audience, authorized party where applicable, issue time, expiration, nonce and nonempty subject. Successful verification replaces any GitHub identity and token. A verified Google identity is the only active provider until another sign-in or sign-out. Successful login redirects to /dashboard.

## 4. Session Termination (Sign-Out)

- POST /auth/logout and POST /api/auth/logout require an allowed Origin or Referer. Both expire the session and oauth_state cookies. Identity-dependent endpoints return private, no-store, including errors and cache hits.
- The client hides account-bound views when sign-out starts, aborts outstanding requests and checks /api/me before showing public results. It resets comparison and summary state, prevents stale exports and revalidates restored pages. A failed sign-out exposes a retry action. A session change notification prompts other open tabs to recheck their identity.
- Logout removes the browser’s current cookies. It does not invalidate a previously copied seal, revoke an upstream grant, erase local search history or recover previously downloaded or shared files. The application has no global session denylist. Upstream revocation prevents subsequent authorized reads when GitHub rejects the credential. Google revocation alone cannot immediately invalidate an Arsenic session.
- Local replay checks reject a consumed transaction or superseded flow on the same process. The provider controls authorization-code reuse. Immediate global logout or a distributed transaction ledger would require separate infrastructure and owner approval.

## 5. Guest Search Allowance & Cookie-Based Tracking

Anonymous visitors receive an onboarding allowance to explore the platform before being prompted to sign in.

### Allowance Rules
- **Quota:** Three distinct successful profiles per guest session across dashboards, comparisons and summaries. Quota is checked before public cache access. A comparison charges each distinct new handle only after both sides succeed.
- **Consumption:** A named POST to `/api/search/consume` checks availability. An empty body or empty JSON object spends one legacy generic credit. Further named successes preserve that count.
- **Quota Preservation:**
  - **Repeated Searches:** Re-visiting a profile already analyzed in the current session (`searchedProfiles`) does not consume additional credits.
  - **Failed Requests:** Invalid requests, rejected upstream calls, failed comparisons and cancellations before recording a result leave the allowance intact.
  - **Showcase Exemption:** Viewing the showcase account (`cgupta21`) is exempt from quota consumption.
  - **Authenticated Users:** Users signed in via GitHub or Google are exempt from guest search limits. General API, summary and upstream limits continue to apply.

### Architectural Limitations
- **Cookie-Based State:** The encrypted session holds the guest ID, counted profiles and credits. The browser coordinates searches using Web Locks across same-origin tabs, with a per-tab fallback. A process serializes requests for the same guest and retains the latest successful quota snapshot for up to 60 seconds.
- **Concurrent requests:** First requests without a cookie, disabled cookies, separate instances, expired snapshots and replayed cookies can lead to divergent counts. Strict global accounting requires shared atomic storage and a stable guest identity.
- **Not a Centralized Anti-Scraping Boundary:** Because this counter lives in client cookies rather than a shared database, visitors can reset their quota by clearing browser cookies, using private/incognito browsing, switching browsers, or accessing from a different device.
- **Design Purpose:** The guest allowance is an onboarding UX guardrail to encourage OAuth sign-in. Backend abuse prevention is handled by upstream GitHub IP rate limits and local rate limiting middleware.
