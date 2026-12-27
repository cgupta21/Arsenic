<p align="center">
  <a href="https://arsenic-rho.vercel.app">
    <img src="public/assets/arsenic-logo.svg" alt="Arsenic Logo" width="200" />
  </a>
</p>

<h3 align="center">Arsenic: GitHub Developer Intelligence Dashboard</h3>

<p align="center">
  <strong>Turn raw GitHub activity into clear developer insights, repository signals, and side-by-side comparisons.</strong>
</p>

<p align="center">
  <a href="https://arsenic-rho.vercel.app">
    <img src="https://img.shields.io/badge/Live%20App-arsenic--rho.vercel.app-C96A45?style=flat-square&logo=vercel&logoColor=white" alt="Live Demo" />
  </a>
  <img src="https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/Node.js-24.x-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-8.3-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" />
</p>

---

> **Live app:** [https://arsenic-rho.vercel.app](https://arsenic-rho.vercel.app)
> Search `cgupta21` or any public GitHub username to try it.

## Table of Contents

- [Overview](#overview)
- [Screenshots](#screenshots)
- [Features](#features)
- [How It Works](#how-it-works)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Authentication](#authentication)
- [Testing](#testing)
- [Deployment](#deployment)
- [Known Limitations](#known-limitations)
- [Author & License](#author--license)

---

## Overview

A normal GitHub profile shows pinned repositories and a grid of green squares. It doesn't show how consistently someone codes, when they are most active, or which of their projects are still maintained.

**Arsenic** fills that gap. Enter a GitHub username and it turns public activity into easy-to-read insights:

- **Activity insights:** when and how often a developer contributes
- **Repository health:** which projects are active and which have gone stale
- **Comparison:** two developers side by side
- **Plain-English summary:** generated from real data, with no external AI service
- **Privacy-first:** no database, and read-only access to GitHub

---

## Screenshots

### Landing Page
<p align="center">
  <img src="docs/screenshots/landing-page.png" alt="Landing Page" width="100%" />
</p>

### Developer Dashboard
<p align="center">
  <img src="docs/screenshots/dashboard-overview.png" alt="Developer Dashboard" width="100%" />
</p>

### Developer Comparison
<p align="center">
  <img src="docs/screenshots/developer-comparison.png" alt="Developer Comparison" width="100%" />
</p>

---

## Features

### Contribution Analytics
- 365 UTC dates for the GitHub calendar. Public feeds show estimated contributions on observed dates only.
- Current and longest contribution streaks for complete calendars
- Separate peak commit hour and weekday when at least ten valid samples support a unique peak
- Clear labels that separate verified data from estimates, so missing days are never shown as "zero activity"

### Repository Insights
- Every non-fork repository is labelled by how recently code was pushed:
  - **Active:** pushed in the last 30 days
  - **Watch:** pushed 31 to 90 days ago
  - **Stale:** no push for over 90 days
  - **Archived:** archived on GitHub
  - **Unknown:** missing, invalid or future push date
- Open issues divided by stars plus forks plus one, expressed as a percentage. REST counts include open pull requests.
- GraphQL language shares by reported bytes. REST shares by repository count and primary language.
- Sort by recent push, stars, or language

### Developer Comparison
- Compare two GitHub profiles side by side
- Compare repository status, contribution activity and other available metrics
- Category leaders are highlighted, and the comparison is only fair when both users have the same observation window

### Developer Summary
- Short written summary built from the developer's actual numbers
- Generated locally, so no AI API key is needed
- Rate limited to protect the server

### Export & Sharing
- Download a profile report as **PNG** or **PDF**
- Shareable profile links with rich previews on LinkedIn, Twitter, Discord, and Slack

### Sign-in (Optional)
- **Guests** can analyze three distinct profiles per session across dashboards, comparisons and summaries
- **GitHub** or **Google** sign-in removes the guest search cap. Service, summary and API limits still apply. Only verified GitHub self-analysis with `read:user` can use a personal credential. Google and other public requests use the shared server token when configured or public REST estimates otherwise.
- Only read-only access is requested (`read:user`), never repository write access

---

## How It Works

1. You search a GitHub username or profile URL in the React app.
2. The Express backend fetches data from the GitHub REST and GraphQL APIs.
3. The backend cleans and analyses the data (contributions, repositories, languages).
4. Public dashboards default to ten minutes of freshness and public summaries to one hour. Identical public requests can share work. Expired entries may remain in memory until eviction. Private self-analysis and its summaries bypass shared caches.
5. The dashboard shows the final insights in your browser.

```text
React + TypeScript (Vite)
        |
        v
  Express Backend  --->  GitHub REST + GraphQL APIs
        |
        +--> Analysis  +--> Summary Engine  +--> In-memory Cache
```

---

## Tech Stack

| Layer | Technologies |
|:---|:---|
| Frontend | React 18, TypeScript, Vite, Recharts, Lucide Icons |
| Backend | Node.js, Express, Helmet, express-rate-limit |
| Data | GitHub REST API, GitHub GraphQL API |
| Authentication | GitHub OAuth, Google OAuth, iron-session, jose |
| Export | html2canvas, jsPDF |
| Testing & Quality | Vitest, ESLint, Prettier |
| Deployment | Vercel, Docker, Render |

---

## Getting Started

### Prerequisites
- Node.js 24.x (or 20.19+)
- npm 10+
- Git

### Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/cgupta21/Arsenic.git
   cd Arsenic
   ```

2. **Install dependencies**
   ```bash
   npm ci
   ```

3. **Create your environment file**
   ```bash
   # Linux / macOS
   cp .env.example .env

   # Windows (PowerShell)
   Copy-Item .env.example .env
   ```
   Local public requests can use unauthenticated REST estimates. A public-only `GITHUB_TOKEN` supplies a shared upstream budget and allows GraphQL calendar requests when available.

4. **Start the development server**
   ```bash
   npm run dev
   ```
   - Frontend: http://127.0.0.1:5173
   - Backend: http://127.0.0.1:5000

5. **Build for production**
   ```bash
   npm run build
   ```

---

## Environment Variables

| Variable | Required | Purpose |
|:---|:---:|:---|
| `SESSION_SECRET` | In production | Random 32+ character string that encrypts session cookies |
| `GITHUB_TOKEN` | Recommended | Shared public request budget and GraphQL access when available |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Optional | Enables "Sign in with GitHub" |
| `GITHUB_CALLBACK_URL` | Optional | GitHub OAuth redirect URL |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional | Enables "Sign in with Google" |
| `GOOGLE_CALLBACK_URL` | Optional | Google OAuth redirect URL |
| `CLIENT_ORIGIN` | Optional | Allowed frontend origins (CORS) |
| `PORT` | Optional | Server port (default `5000`) |
| `CACHE_TTL_SECONDS` | Optional | Cache duration (default `600`) |

Generate a secure session secret with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Never commit your `.env` file. See `.env.example` for the full list.

---

## Authentication

- **Guest mode:** three distinct profiles per session, tracked in an encrypted cookie. Separate IP-based service limits use in-memory counters.
- **GitHub OAuth:** requests `read:user`. The sealed browser cookie retains the GitHub access token only with a verified grant. The server rechecks the account and grant for self-analysis.
- **Google OAuth:** identity only. Each successful sign-in replaces the previous provider and redirects to `/dashboard`.
- **Sessions:** encrypted, HTTP-only browser cookies last up to seven days. Sign-out clears the browser session and private views. A copied cookie can remain usable until expiry or key rotation. Revoke provider grants separately. Local history and downloaded files remain on the device.

---

## Testing

```bash
npm run check       # typecheck + lint + tests
npm test            # run tests only
npm run typecheck   # TypeScript check
npm run lint        # ESLint
npm run format      # Prettier
```

Vitest covers analytics, authentication, rate limiting, security and components. Run `npx playwright test` against the production build for browser workflows. The audit reports record counts for each run.

---

## Deployment

### Vercel (primary)
1. Import the repository in Vercel.
2. Use these settings:
   - Framework: **Vite**
   - Build command: `npm run build`
   - Output directory: `client/dist`
   - Install command: `npm ci --include=dev`
3. Add environment variables: `SESSION_SECRET`, `GITHUB_TOKEN`, `CLIENT_ORIGIN`, `TRUST_PROXY=1` (plus optional OAuth keys).
4. Deploy.

### Standalone Node.js
```bash
npm run build
npm start
```

### Docker
```bash
docker build -t arsenic:latest .
docker run -p 5000:5000 --env-file .env arsenic:latest
```

A `render.yaml` file is also included for Render. See [`docs/deployment.md`](docs/deployment.md) for the full guide.

---

## Known Limitations

- **Public event history:** GitHub limits public events to 30 days and 300 entries. Arsenic requests at most 200, so the feed may cover a shorter span.
- **Rate limits:** unauthenticated GitHub REST requests generally allow 60 per hour per IP. Authenticated budgets depend on the credential and API. Signing in does not guarantee a complete calendar. Public requests share the configured server token, and authorized GitHub self-requests use the personal token.
- **Per-instance cache:** on Vercel, each serverless instance has its own cache. A summary may fetch fresh inputs from GitHub.
- **Private self-analysis:** only a verified GitHub session with read:user can request private aggregates for its own account. GitHub controls the visibility of public aggregate data. No repository write permissions are requested.

---

## Author & License

- **Author:** [Chandan Kumar Gupta](https://github.com/cgupta21)
- **Repository:** [github.com/cgupta21/Arsenic](https://github.com/cgupta21/Arsenic)
- **Live app:** [arsenic-rho.vercel.app](https://arsenic-rho.vercel.app)

Licensed under the [MIT License](LICENSE).

*Arsenic is an independent project and is not affiliated with GitHub, Inc. or Google LLC.*
