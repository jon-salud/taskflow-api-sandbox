---
description: Workspace rules for training-library courses, Cloudflare Free-tier sandboxes, and learn.jonsalud.net publishing
---

# Training Library Workspace Rules

See [ROADMAP.md](ROADMAP.md) for the multi-course future state, monetization guardrails, and analytics architecture.

## Repository & Publishing Workflow
- **Private source of truth:** All course plans, HTML decks, and sandboxes live in `training-library`. Never commit `.DS_Store` or `.dev.vars` (keep secrets in `.dev.vars` locally or `wrangler secret put` in Cloudflare).
- **Public sandbox mirroring:** When updating a course's `sandbox/` folder, mirror it to its standalone public GitHub template repo with `git subtree push --prefix=<course>/sandbox <remote> main`.
- **No unverified URLs on slides:** Only put a hosted sandbox or course URL on learner-facing slides after it is actually deployed and verified; otherwise link to the public template repo / Local Twin.

## Cloudflare Free-Tier (`$0/month`) Sandbox Invariants
- **Workers + D1 Free (never KV for CRUD):** Use D1 partitioned by `X-Session-Id` with a TTL cleanup cron (`100k` writes/day Free vs. KV's `1k`/day cap).
- **Polite soft daily quota:** Keep a D1 soft daily cap (default `85,000` req/day) returning `429` with `Retry-After` until `00:00 UTC` and linking to the public template repo so learners see a helpful message before hitting Cloudflare's `100k` hard stop.
- **Dev Containers / Codespaces:** Pin `mcr.microsoft.com/devcontainers/base:bookworm` + `ghcr.io/devcontainers/features/node:1` (`"version": "24"` — Wrangler 4 requires `>=22.19.0`), run `npm ci` (never `npm install`, so `package-lock.json` stays clean), apply D1 migrations with `-y`, and document Codespaces terminal (`127.0.0.1`) vs. **Ports** tab URL + **Public** port visibility for desktop clients.

## Course Quality, Privacy & Monetization Guardrails
- **Audit every deck change:** Rebuild `assets/js/search-index.js` and run `audit.mjs` (`--shots /tmp/...`, never inside the course folder), then visually inspect rendered light/dark screenshots.
- **Privacy on hosted analytics:** If Microsoft Clarity or session replay is ever enabled, mark every `reflect()` `<textarea>` and check `<input>` with `data-clarity-mask="true"` so private browser reflections are never recorded.
- **UI placement:** Put any collapsed feedback/issue trigger in `.pwt-toolbar`, never at the bottom edge (where Reveal arrows and the 52px `"Explain more"` bar live).
- **No programmatic display ads:** Never add banner/AdSense scripts to course decks or portals (see `ROADMAP.md`).
