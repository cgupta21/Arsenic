# Configuration & Environment Variables

This document provides a comprehensive reference for configuring Arsenic in local development, containerized environments, and serverless hosting platforms.

---

## 1. Environment Variables Reference

| Variable | Environment | Default / Example | Purpose & Fallback Behavior |
|:---|:---:|:---|:---|
| `SESSION_SECRET` | **Required in Prod**<br>*(Optional in Dev)* | `your-32-character-session-secret-here` | 32+ character random string used by `iron-session` to seal encrypted and integrity-protected session cookies.<br>• **Production:** If absent, shorter than 32 characters, or matching a placeholder, process startup fails immediately with an error. Fallback secrets are prohibited in production.<br>• **Generation:** Generate using `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |
| `GITHUB_TOKEN` | **Recommended in Prod**<br>*(Optional in Dev)* | `ghp_yourPersonalAccessTokenPlaceholder` | Use a service token restricted to public data and verify its visibility in staging.<br>• **Unset:** Public requests use REST estimates, generally 60 requests/hour per outbound IP.<br>• **Configured:** Public requests share the token’s budget and can request a GraphQL calendar. Coverage depends on the response. Verified GitHub self-analysis uses the owner’s credential. |
| `GITHUB_CLIENT_ID` | Optional | `your_github_client_id_placeholder` | Client ID from your registered GitHub OAuth App.<br>• **Unset:** GitHub sign-in requests return HTTP 501. Public analytics remain subject to upstream and service limits. |
| `GITHUB_CLIENT_SECRET` | Optional | `your_github_client_secret_placeholder` | Client Secret from your registered GitHub OAuth App.<br>• Must be configured together with `GITHUB_CLIENT_ID`. |
| `GITHUB_CALLBACK_URL` | Optional | `http://127.0.0.1:5000/auth/github/callback` | Public OAuth callback redirect URL matching your registered GitHub OAuth App.<br>• **Production:** `https://arsenic-rho.vercel.app/auth/github/callback` (or your domain equivalent).<br>• **Edge Rewrite Note:** On Vercel, requests to public `/auth/github/callback` are rewritten by `vercel.json` to the internal serverless handler `/api/auth/github/callback`. Always register the public `/auth/github/callback` URL in your OAuth app and in this variable, not the internal `/api/*` path. |
| `GOOGLE_CLIENT_ID` | Optional | `your-google-client-id.apps.googleusercontent.com` | Client ID from Google Cloud Console Credentials.<br>• **Unset:** Google sign-in requests return HTTP 501. |
| `GOOGLE_CLIENT_SECRET` | Optional | `your_google_client_secret_placeholder` | Client Secret from Google Cloud Console Credentials.<br>• Must be configured together with `GOOGLE_CLIENT_ID`. |
| `GOOGLE_CALLBACK_URL` | Optional | `http://127.0.0.1:5000/auth/google/callback` | Public OAuth redirect URI registered in Google Cloud Console Credentials.<br>• **Production:** `https://arsenic-rho.vercel.app/auth/google/callback` (or your domain equivalent).<br>• **Edge Rewrite Note:** Like GitHub, Vercel routes `/auth/google/callback` to `/api/auth/google/callback` internally; configure the public `/auth/google/callback` path. |
| `CLIENT_ORIGIN` | Optional | `http://127.0.0.1:5173,http://localhost:5173` | Comma-delimited list of canonical HTTP or HTTPS origins without paths or trailing slashes. |
| `PORT` | Optional | `5000` | HTTP listening port for standalone Node/Express server (ignored by Vercel serverless runtime). |
| `CACHE_TTL_SECONDS` | Optional | `600` | In-memory cache duration in seconds for GitHub profile data (integer 1–86400, effective minimum 60 seconds). |
| `SUMMARY_LIMIT_PER_10_MIN` | Optional | `5` | Per-IP request limit for `/api/summary/:username` within a 10-minute window. Integer 1–10000. |
| `SUMMARY_DAILY_CAP` | Optional | `200` | Maximum summary generations per process per UTC day. Integer 1–100000. |
| `TRUST_PROXY` | Optional | `1` | Trusted proxy hop count from 0 to 10. Use 0 for direct connections and match the actual trusted chain for forwarded client IPs. |
| `GITHUB_FETCH_TIMEOUT_MS` | Optional | `9000` | Timeout in milliseconds for upstream GitHub REST and GraphQL requests (integer 1–60000, default 9000 ms). |
| `COOKIE_SAMESITE` | Optional | `lax` | SameSite attribute for session and OAuth state cookies (`lax` or `none`; when `none`, `secure: true` is enforced). |
| `DEBUG` | Optional | `false` | When set to `true` or `1`, enables diagnostic console logging for OAuth flows and session handling. |
| `NODE_ENV` | Optional | `development` | Setting to `production` enables secure cookies (`secure: true`), strict HSTS headers, and enforces `SESSION_SECRET` validation. |

---

## 2. Generating Safe Secrets

Never commit real keys or production secrets to Git. When generating a production `SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The resulting 64-character hexadecimal string meets the entropy requirements for `iron-session` session cookie encryption.

---

## 3. Local Setup (`.env`)

1. Copy the template file:
   ```bash
   cp .env.example .env
   ```
2. For basic local exploration, default placeholder values in `.env` are sufficient. The application will start in unauthenticated Public API Mode.
3. For shared public GitHub requests, set `GITHUB_TOKEN` to a public-only service credential.
4. Ensure `.env` is listed in `.gitignore` before committing any repository changes.

---

## 4. Production Hosting Configuration

When hosting on platforms such as Vercel or container hosts (Render, Railway, Fly.io):

1. Set `NODE_ENV=production`.
2. Provide a unique, random `SESSION_SECRET`.
3. Provide a public-only `GITHUB_TOKEN` and monitor its shared request budget.
4. Set `TRUST_PROXY=1` so reverse-proxy headers (`x-forwarded-for`, `x-forwarded-proto`) are properly interpreted for IP rate limiting and HTTPS cookie delivery.
