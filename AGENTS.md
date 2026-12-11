---
description: Workspace rules for training-library courses, Cloudflare Free-tier sandboxes, and learn.jonsalud.net publishing
---

# Training Library Workspace Rules

See [ROADMAP.md](ROADMAP.md) for the multi-course future state, monetization guardrails, and analytics architecture.

## Repository & Publishing Workflow
- **Private source of truth:** All course plans, HTML decks, and sandboxes live in `training-library`. Never commit `.DS_Store`, `.dev.vars`, or `deploy/*.deploy.jsonc` (keep secrets in `.dev.vars` locally or `wrangler secret put` in Cloudflare).
- **Platform publishing (`learn.jonsalud.net`):** Pushing to GitHub does **not** auto-deploy; deploy locally with `npm --prefix platform run build:site`, remote D1 migrations (`npx wrangler d1 migrations apply DB --remote --config deploy/platform.deploy.jsonc`), and `npx wrangler deploy --config deploy/platform.deploy.jsonc`. Note that `wrangler secret put` only updates secrets on the already-deployed Worker version.
- **Public sandbox mirroring:** When updating a course's `sandbox/` folder, mirror it to its standalone public GitHub template repo with `git subtree push --prefix=<course>/sandbox <remote> main`.
- **No unverified URLs on slides:** Only put a hosted sandbox or course URL on learner-facing slides after it is actually deployed and verified; otherwise link to the public template repo / Local Twin.

## Cloudflare Free-Tier (`$0/month`) Platform & Sandbox Invariants
- **Workers + D1 Free (never KV for CRUD):** Use D1 partitioned by `X-Session-Id` with a TTL cleanup cron (`100k` writes/day Free vs. KV's `1k`/day cap).
- **Meter D1 in rows written, not just requests:** D1 Free's `100k`/day cap counts every table row, secondary index entry, `TEXT PRIMARY KEY` autoindex, and `sqlite_sequence` (`AUTOINCREMENT`) update. Reserve worst-case `ROW_COST` atomically on a single `WITHOUT ROWID` `daily_budget` row before writing (`DAILY_D1_WRITE_LIMIT` `80,000` + `DAILY_REQUEST_LIMIT` `85,000`), keep `ROW_COST` synced with migrations, return `429` + `Retry-After` until `00:00 UTC` (linking to the public template repo), and hold back a D1 row reserve for forms.
- **Offload telemetry & run zero-write guards first:** Batch client telemetry (≤ 20 events), forward allow-listed personless events (`$process_person_profile: false`, `$geoip_disable: true`) server-side to PostHog EU (`POSTHOG_API_KEY` secret; never write raw telemetry to D1), and check `Origin` + the Workers `ratelimits` binding (`TELEMETRY_LIMITER`, `0` D1 writes) *before* touching `daily_budget`.
- **Dev Containers / Codespaces:** Pin `mcr.microsoft.com/devcontainers/base:bookworm` + `ghcr.io/devcontainers/features/node:1` (`"version": "24"` — Wrangler 4 requires `>=22.19.0`), run `npm ci` (never `npm install`, so `package-lock.json` stays clean), apply D1 migrations with `-y`, and document Codespaces terminal (`127.0.0.1`) vs. **Ports** tab URL + **Public** port visibility for desktop clients.

## Course Quality, Privacy & Monetization Guardrails
- **Audit every deck change:** Rebuild `assets/js/search-index.js` and run `audit.mjs` (`--shots /tmp/...`, never inside the course folder), then visually inspect rendered light/dark screenshots.
- **Privacy on hosted analytics:** If Microsoft Clarity or session replay is ever enabled, mark every `reflect()` `<textarea>` and check `<input>` with `data-clarity-mask="true"` so private browser reflections are never recorded.
- **UI placement:** Put any collapsed feedback/issue trigger in `.pwt-toolbar`, never at the bottom edge (where Reveal arrows and the 52px `"Explain more"` bar live).
- **No programmatic display ads:** Never add banner/AdSense scripts to course decks or portals (see `ROADMAP.md`).
