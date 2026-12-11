# TaskFlow API Testing Sandbox

Hybrid REST API sandbox built with **Hono + TypeScript + OpenAPI 3.1 + Cloudflare Workers & D1**.
Runs identically on `localhost:8787` (Local Twin) and on Cloudflare Workers Free tier (`$0/month`).

## Quick Start (Local Twin)

```bash
git clone https://github.com/jon-salud/taskflow-api-sandbox.git
cd taskflow-api-sandbox
cp .dev.vars.example .dev.vars
npm install
npm run types
npx wrangler d1 migrations apply DB --local -y
npm run dev
```

Open interactive docs at `http://127.0.0.1:8787/docs` or inspect the raw OpenAPI spec at `http://127.0.0.1:8787/openapi.json`.

In another terminal, run the 13-check verification suite:

```bash
npm run verify
```

## Zero-Install Option: GitHub Codespaces

When this directory is published as a public GitHub template repository:

1. Click **Use this template** (or open the repo) → **Code → Codespaces → Create codespace on main**.
2. Wait ~1 minute while `.devcontainer/devcontainer.json` installs Node 24 LTS + Python 3.12, copies `.dev.vars`, installs packages, generates Wrangler types, and applies the local D1 migration automatically.
3. Run `npm run dev` in Terminal 1, then run `curl`, `npm run verify`, Playwright, or `pytest` against `http://127.0.0.1:8787` in Terminal 2.
4. **URLs in Codespaces:** Inside the Codespace terminal, always use `http://127.0.0.1:8787`. In your browser, open `/docs` from the **Ports** tab (`https://<codespace>-8787.app.github.dev/docs`). If calling from desktop Postman/Bruno outside the browser, right-click port `8787` in **Ports** → **Port Visibility → Public**.

## Synthetic Demo Accounts

| Email | Password | Tenant | Role |
|---|---|---|---|
| `alice@acme.test` | `demo-alice-pass` | `acme` | `member` |
| `admin@acme.test` | `demo-admin-pass` | `acme` | `admin` |
| `bob@globex.test` | `demo-bob-pass` | `globex` | `member` |

## Special Headers for Labs

- `X-Session-Id: <your-name>` — Isolates your D1 rows from other learners (auto-expires after 24 hours). Reset anytime with `POST /api/v1/sandbox/reset`.
- `Idempotency-Key: <unique-key>` — Safe retry support on `POST /api/v1/tasks`.
- `X-Bug-Mode: <mode>` — Opt-in fault injection for "Prove it can fail" exercises:
  - `bola-bypass`: disables tenant check on `/api/v1/tasks/:id`
  - `schema-drift`: renames `priority` to `urgency` and casts `pagination.total` to string on `GET /api/v1/tasks`
  - `flaky-503`: returns `503` on odd attempts and `200` on even attempts for `/api/v1/tasks*`
  - `slow-response`: adds a `1200ms` latency spike
  - `daily-limit-429`: simulates the polite `429 Too Many Requests` daily free-tier cap (`DAILY_REQUEST_LIMIT=85000`) with `Retry-After` until `00:00 UTC` and link to `https://github.com/jon-salud/taskflow-api-sandbox`

## Deploy to Cloudflare Workers Free Tier (`$0/month`)

```bash
npx wrangler login
npx wrangler d1 create api-testing-sandbox-db
# Copy the returned database_id into wrangler.jsonc
npx wrangler d1 migrations apply DB --remote
npx wrangler secret put SANDBOX_SIGNING_SECRET
npm run deploy
```

You can run the same verification script against your deployed Worker:

```bash
SANDBOX_URL=https://api-testing-sandbox.<your-subdomain>.workers.dev npm run verify
```
