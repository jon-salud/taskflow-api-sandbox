# TaskFlow API Testing Sandbox

Hybrid REST API sandbox built with **Hono + TypeScript + OpenAPI 3.1 + Cloudflare Workers & D1**.
Runs identically on `http://127.0.0.1:8787` (Local Twin / GitHub Codespaces) and as a hosted practice target for the [API Testing course](https://learn.jonsalud.net/api-testing/).

---

## Training Setup

Choose **Option A (GitHub Codespaces)** for zero local setup, or **Option B (Local Machine)**. Hosted sandbox URLs enforce shared daily usage limits, so run all automated suites and CI practice against your Codespaces or local instance.

### Option A — GitHub Codespaces (Zero Local Install, Recommended)

1. Click **Use this template** (or open [jon-salud/taskflow-api-sandbox](https://github.com/jon-salud/taskflow-api-sandbox)) → **Code → Codespaces → Create codespace on main**.
2. Wait ~1 minute while `.devcontainer/devcontainer.json` installs Node `24` LTS + Python `3.12`, creates `.dev.vars`, runs `npm ci`, generates Wrangler types, and applies the local D1 migration automatically.
3. In Terminal 1, start the sandbox:
   ```bash
   npm run dev
   ```
4. In Terminal 2, verify all 13 checks pass against `http://127.0.0.1:8787`:
   ```bash
   npm run verify
   ```
5. **URLs in Codespaces:**
   - Inside the Codespace terminal (for `curl`, Playwright, and `pytest`), always target `http://127.0.0.1:8787`.
   - To open interactive `/docs` in your desktop browser, use the **Ports** tab forwarded URL (`https://<codespace>-8787.app.github.dev/docs`).
   - If calling from desktop Postman or Bruno outside the browser, right-click port `8787` in **Ports** → **Port Visibility → Public**.

### Option B — Local Machine

Requires **Node.js `>= 22.19.0`** (Node `24` LTS recommended).

```bash
git clone https://github.com/jon-salud/taskflow-api-sandbox.git
cd taskflow-api-sandbox
cp .dev.vars.example .dev.vars
npm ci
npm run types
npx wrangler d1 migrations apply DB --local -y
npm run dev
```

Open interactive docs at `http://127.0.0.1:8787/docs` or inspect the raw OpenAPI spec at `http://127.0.0.1:8787/openapi.json`.

In a second terminal, run the 13-check verification suite:

```bash
npm run verify
```

---

## Synthetic Demo Accounts

| Email | Password | Tenant | Role |
|---|---|---|---|
| `alice@acme.test` | `demo-alice-pass` | `acme` | `member` |
| `admin@acme.test` | `demo-admin-pass` | `acme` | `admin` |
| `bob@globex.test` | `demo-bob-pass` | `globex` | `member` |

---

## Special Headers for Labs

- `X-Session-Id: <your-name>` — Isolates your rows from other learners (auto-expires after 24 hours). Reset anytime with `POST /api/v1/sandbox/reset`.
- `Idempotency-Key: <unique-key>` — Safe retry support on `POST /api/v1/tasks`.
- `X-Bug-Mode: <mode>` — Opt-in fault injection for "Prove it can fail" exercises:
  - `bola-bypass`: disables tenant check on `/api/v1/tasks/:id`
  - `schema-drift`: renames `priority` to `urgency` and casts `pagination.total` to string on `GET /api/v1/tasks`
  - `flaky-503`: returns `503` on odd attempts and `200` on even attempts for `/api/v1/tasks*`
  - `slow-response`: adds a `1200ms` latency spike
  - `daily-limit-429`: simulates a `429 Too Many Requests` daily rate limit with `Retry-After` until `00:00 UTC`

---

## Self-Hosting on Cloudflare Workers (Optional)

```bash
npx wrangler login
npx wrangler d1 create api-testing-sandbox-db
# Copy the returned database_id into wrangler.jsonc
npx wrangler d1 migrations apply DB --remote
npm run deploy
npx wrangler secret put SANDBOX_SIGNING_SECRET
```

You can run the same verification script against your deployed Worker:

```bash
SANDBOX_URL=https://api-testing-sandbox.<your-subdomain>.workers.dev npm run verify
```
