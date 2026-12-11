# Training Library

Private source-of-truth repository for open-access, self-paced technical courses (planned to be hosted as static sites under `learn.jonsalud.net`). See [ROADMAP.md](ROADMAP.md) for the multi-course future state, monetization trade-offs, and slide-level analytics/feedback plan.

## Courses

| Course | Status | Course Map | Architecture Plan | Public Sandbox Repo |
|---|---|---|---|---|
| **API Testing** (`api-testing/`) | Built & audited (11 modules, 5 labs) | [api-testing/course/index.html](api-testing/course/index.html) | [api-testing/PLAN.md](api-testing/PLAN.md) | [jon-salud/taskflow-api-sandbox](https://github.com/jon-salud/taskflow-api-sandbox) |

## Repository Structure

```text
training-library/
├── README.md
├── ROADMAP.md                   # Multi-course architecture, monetization & analytics plan
├── deploy/                      # Production Wrangler templates (gitignored *.deploy.jsonc)
├── portal/                      # learn.jonsalud.net/ landing page (waitlist & workshop forms)
├── platform/                    # Cloudflare Worker + Static Assets + D1 (/api/telemetry, /api/feedback, forms)
│   ├── migrations/              # D1 SQLite schema (daily_budget, slide_feedback, waitlist, workshops)
│   ├── scripts/                 # build-site.mjs (assembles dist/), verify-platform.mjs
│   └── src/                     # Hono API, Turnstile/rate-limit security guards, D1 queries
└── api-testing/
    ├── PLAN.md                  # Risk-tiered training architecture & Build Handoff
    ├── topics.json              # Deterministic routing input for route_topic.py
    ├── course/                  # Offline-ready HTML course (Reveal.js + Alpine + Mermaid + MiniSearch)
    │   ├── PLAN.md              # Course-builder syllabus & Phase 0 decisions
    │   ├── index.html           # Course map (Track A: Foundations, Track B: Practitioner)
    │   ├── search.html          # Full-text & endpoint index search
    │   ├── certificate.html     # Printable track summary / portfolio view
    │   ├── assets/js/           # course.config.js, course.js, search-index.js
    │   ├── labs/                # Markdown lab briefs (a0, a5, b1, b3, b5)
    │   ├── tools/               # build-search-index.mjs, check-excerpts.mjs
    │   ├── track-a/             # Modules A0–A5
    │   └── track-b/             # Modules B1–B5 (B1 & B3 are R3 pre-work / non-certifying)
    └── sandbox/                 # TaskFlow API sandbox (Hono + OpenAPI 3.1 + Cloudflare Workers & D1)
        ├── .devcontainer/       # Node 24 LTS + Python 3.12 setup for GitHub Codespaces
        ├── migrations/          # D1 SQLite migrations (0001_init.sql, 0002_daily_quota.sql)
        ├── scripts/             # verify-sandbox.mjs (13 automated checks)
        └── src/                 # Worker entrypoint, auth, D1 queries, OpenAPI spec
```

## Viewing & Hosting Courses

- **Open locally:** Open [api-testing/course/index.html](api-testing/course/index.html) directly in a browser (`file://`, no build step required).
  - Press **`M`** (or append `?mode=self`) to toggle Presenter vs. Self-Paced check-gated mode.
  - Press **`/`** on any page to search slides, endpoints, and glossary terms.
- **Host on `learn.jonsalud.net` (`$0/month`):** `platform/` assembles `portal/` (`/`), `api-testing/course/` (`/api-testing/`), and a Cloudflare Worker + D1 backend (`POST /api/telemetry` → PostHog, `POST /api/feedback`, `POST /api/waitlist`, `POST /api/workshop`).

## Running & Verifying the Platform (`learn.jonsalud.net` Local Stack)

```bash
cd platform
cp .dev.vars.example .dev.vars
npm ci
npm run build:site
npm run db:migrate:local
npm run dev
```

In a second terminal, run all platform API & static asset checks against `http://127.0.0.1:8788`:

```bash
cd platform
npm run verify
```

Production templates for both Workers live in `deploy/` (`deploy/sandbox.wrangler.example.jsonc` and `deploy/platform.wrangler.example.jsonc`) so `api-testing/sandbox/wrangler.jsonc` stays clean for public `git subtree` pushes.

To also verify PostHog forwarding locally, run the dev server against a mock and let the verify script host it:

```bash
cd platform
npx wrangler dev --port 8788 --var POSTHOG_HOST:http://127.0.0.1:8799 --var POSTHOG_API_KEY:phc_test
# second terminal
POSTHOG_MOCK_PORT=8799 npm run verify
```

### Platform soft caps & telemetry (`$0/month`)

D1 Free allows `100,000` **rows written**/day, and every index entry counts as an extra row. The Worker therefore meters all soft caps on one `daily_budget` row per UTC day (`platform/src/budget.ts`), reserving each request's worst-case row cost atomically *before* writing, so learners always get the polite `429` + `Retry-After` before D1's hard stop:

| Var | Default | Meaning |
|---|---|---|
| `DAILY_REQUEST_LIMIT` | `85000` | Worker requests/day (Workers Free hard limit is `100k`) |
| `DAILY_D1_WRITE_LIMIT` | `80000` | D1 rows written/day, headroom kept for the cleanup cron and migrations |
| `DAILY_TELEMETRY_LIMIT` | `30000` | Telemetry events/day (≈ PostHog's free `1M`/month) |
| `DAILY_FORM_LIMIT` | `500` | Feedback + waitlist + workshop submissions/day |

Telemetry is **not stored in D1**: the course batches up to 20 events per beacon, the Worker validates them, throttles per IP with the Workers Rate Limiting binding (no D1 writes), and forwards allow-listed, personless fields to PostHog (`POSTHOG_API_KEY` secret, `POSTHOG_HOST` = EU region). Telemetry can never use the last `5,000` rows of the D1 budget, which stay reserved for forms. When `ROW_COST` estimates in `budget.ts` change (new tables/indexes), update them alongside the migration.

## Running, Mirroring & Deploying the TaskFlow Sandbox

### Local Twin (`http://127.0.0.1:8787`)

```bash
cd api-testing/sandbox
cp .dev.vars.example .dev.vars
npm ci
npm run types
npx wrangler d1 migrations apply DB --local -y
npm run dev
```

In a second terminal, run all 13 automated checks:

```bash
cd api-testing/sandbox
npm run verify
```

### Mirroring `api-testing/sandbox/` to the Public Template Repo

Changes in `api-testing/sandbox/` stay in sync with [jon-salud/taskflow-api-sandbox](https://github.com/jon-salud/taskflow-api-sandbox) via `git subtree`:

```bash
git push origin main
git subtree push --prefix=api-testing/sandbox sandbox-public main
```

### Deploying to Cloudflare Workers Free Tier (`$0/month`)

The sandbox includes a polite `85,000` req/day soft `429` guard in D1 (`DAILY_REQUEST_LIMIT`) that resets at `00:00 UTC` and links learners back to the public Codespaces/Local Twin repo:

```bash
cd api-testing/sandbox
npx wrangler login
npx wrangler d1 create api-testing-sandbox-db
# Paste the returned database_id into wrangler.jsonc
npx wrangler d1 migrations apply DB --remote -y
npx wrangler secret put SANDBOX_SIGNING_SECRET
npm run deploy
```

## Maintenance Commands

- **Re-route topics after editing `api-testing/topics.json`:**
  ```bash
  python3 ~/.gemini/config/skills/training-architect/scripts/route_topic.py api-testing/topics.json
  ```
- **Rebuild search index & audit all 11 course decks (requires Playwright):**
  ```bash
  PW_FROM=/path/to/playwright-parent node api-testing/course/tools/build-search-index.mjs
  PW_FROM=/path/to/playwright-parent node ~/.gemini/config/skills/training-course-builder/scripts/audit.mjs api-testing/course --shots /tmp/api-testing-course-audit
  ```
