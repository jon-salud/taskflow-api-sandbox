# Training Library — Future State, Monetization & Analytics Roadmap

Durable strategic plan for evolving `training-library` into a multi-course learning platform hosted on **`learn.jonsalud.net`**.

---

## 1. Vision & Domain Layout

```text
learn.jonsalud.net (Cloudflare Pages / Workers Static Assets — $0/mo)
 ├── /                           ──► Course Hub & Demand Capture (Portal)
 ├── /api-testing/               ──► Course 1: API Testing (11 modules + 5 labs)
 ├── /<future-course>/           ──► Future courses (e.g. Playwright UI, CI/CD Quality Gates)
 └── /api/telemetry & /feedback  ──► Lightweight Worker + D1 endpoints (optional Horizon 1+)

api-sandbox.jonsalud.net (Cloudflare Workers + D1 Free Tier — $0/mo)
 └── Shared live sandbox with X-Session-Id isolation, X-Bug-Mode, and 85k req/day polite 429 guard

github.com/jon-salud/taskflow-api-sandbox (Public Template Repo + Codespaces)
 └── Unlimited zero-cost Local Twin, Codespaces (Node 24 + Python 3.12), and GitHub Actions CI
```

---

## 2. Strategic Guardrails (Challenges to Remember)

1. **Avoid programmatic display ads (AdSense / banner networks):**
   - Engineering & QA learners heavily run ad blockers, and technical display RPMs are low (`$1–$5` per 1,000 views).
   - Ads add visual clutter (fighting cognitive-load discipline) and undermine premium credibility if you later sell team training or workshops.
   - *Better alternative once traffic exists:* a single tasteful *"Supported by [Tool/Sponsor]"* card on the portal page.
2. **Static HTML slides are not the moat:**
   - Client-side JavaScript locks in static HTML can be bypassed in DevTools in seconds. Real paid gating requires serving locked modules through a **Cloudflare Worker edge gate** backed by auth cookies and D1 entitlements.
   - Explanations are abundant via YouTube and AI; learners and employers pay for **realistic sandboxes (`X-Bug-Mode`, Codespaces), R3 critical-error rubrics, human PR feedback, and verifiable credentials**.
3. **Employer-funded B2B budgets beat individual `$29` volume treadmills:**
   - Engineers and QA leads routinely have `$500–$2,000/yr` L&D budgets. The exact same Reveal.js decks (Presenter Mode `M` + speaker notes `S` + Team Adoption Briefs) can be delivered as **Team Kits** or **Live Workshops** at 10x–50x individual course pricing.
4. **Validate Course #1 free before building auth or billing:**
   - Do not write Stripe/Polar webhooks, user accounts, or paywalls until at least **50–100 learners** complete `api-testing` and telemetry/feedback reveal where learners get stuck and what they ask to buy.

---

## 3. Monetization Options (Ranked)

| Model | How it works | Build effort | Revenue ceiling | Fit with this repo |
|---|---|---|---|---|
| **1. Freemium Open Core + Pro / Team Kit** | **Track A** stays free forever (SEO + trust). Paid unlocks **Track B**, dedicated higher-quota sandbox access, **human PR review**, or a **Team Kit** (internal adoption rubric + workshop guide). | Medium | High | **Best overall long-term fit** |
| **2. Free Courses → Live Workshops / Advisory** | Keep all HTML courses 100% free on `learn.jonsalud.net` as authority proof; sell live team workshops (using Presenter Mode `S`) and QA consulting. | Low (zero paywall code) | Very High (per hour) | **Fastest path to first $1k** |
| **3. Free Content + Paid Verified Credential** | All slides & local labs stay free; learners pay `$49–$99` for human review of their Capstone PR (`A5`/`B5`) + a D1-backed verifiable URL at `/verify/<cert-id>`. | Low–Medium | Medium | **Zero piracy problem** |
| **4. Programmatic Display Ads** | Ad banners across slides. | Low | Very Low | **Avoid** |

*Billing note:* When adding paid tiers internationally, use a Merchant of Record (e.g., **Polar.sh** or **Lemon Squeezy**) so global VAT/GST/sales tax compliance is handled automatically.

---

## 4. Three-Horizon Architecture

### Horizon 1 — First 100–500 Learners (`$0/month`)
- Host `api-testing/course/` free at `learn.jonsalud.net/api-testing/` and the live sandbox at `api-sandbox.jonsalud.net`.
- Add a lightweight `portal/` landing page (`learn.jonsalud.net/`) with course cards, a *"Notify me when Course #2 drops"* signup, and a *"Book a live team workshop"* inquiry link.
- Add privacy-first slide/check telemetry + a collapsed feedback/issue drawer (Section 5) to measure completion and drop-off before adding more courses.

### Horizon 2 — Multi-Course Scale (When Course #2 & #3 Launch)
Refactor the repository so shared UI/runtime assets live in one place rather than being copied per course:

```text
training-library/
├── ROADMAP.md
├── portal/                  # learn.jonsalud.net/ landing page & workshop/newsletter forms
├── shared/                  # Single source of theme.css, course.js, search.js, vendor/, audit scripts
├── courses/
│   ├── api-testing/         # PLAN.md, topics.json, course/, sandbox/
│   ├── playwright-ui/       # Course #2
│   └── cicd-quality-gates/  # Course #3
└── tools/                   # Builds static dist/ + runs build-search-index & audit.mjs across all courses
```

### Horizon 3 — Paid Access & Verifiable Credentials (`~$5/month` Cloudflare Paid)
```text
learn.jonsalud.net (Cloudflare Worker Edge Gate)
 ├── / & /<course>/track-a/*   ──► Public static assets (free forever, SEO-indexed)
 ├── /<course>/track-b/*       ──► Protected by GitHub OAuth or Magic-Link cookie checked in D1 entitlements
 ├── /verify/<cert-id>         ──► Public D1-backed verifiable certificate (replaces localStorage for paid tracks)
 └── /webhooks/billing         ──► Polar.sh / Lemon Squeezy webhook updates D1 entitlements
```

---

## 5. Analytics, Drop-Off Tracking & Feedback Architecture

### What we need to measure (mapped to `PLAN.md` Section 9)
1. **Reach & start rate:** how many learners open the course map vs. start `A0`/`A1`.
2. **Dwell time & slide-by-slide drop-off:** how long learners stay per module and the exact slide (`module`, `h`, `v`) where they leave.
3. **Friction hotspots:** which checks (`quiz`, `blank`, `parsons`) take the most attempts, and qualitative bug/confusion reports pinned to a specific slide.

### Evaluation: Will Microsoft Clarity Help?
**Yes, as a temporary UX microscope during open beta — with 3 important caveats:**

| Clarity strength | Gotcha in Reveal.js static courses | Action if Clarity is used |
|---|---|---|
| Free `$0` heatmaps, rage-clicks, scroll depth, and session recordings | **SPA hash navigation (`#/h/v`):** Clarity treats the whole deck as one URL, so it will **not** automatically build a slide-by-slide drop-off funnel | Hook Reveal's `slidechanged` event to call `clarity("set", "slide", module + ":" + h + "." + v)` |
| Zero backend code to maintain | **Ad-blocker blind spot:** ~30–50% of developers and QA engineers block `clarity.ms` | Pair Clarity with first-party beacon telemetry for accurate counts |
| Visualizes UI confusion (e.g., missed `↓` cues or tab confusion) | **Privacy promise conflict:** `reflect()` boxes tell learners *"your answer stays in this browser only"* — session replay would capture typed text unless masked | Add `data-clarity-mask="true"` on every `<textarea>` and `<input>` inside checks, and disclose analytics in a brief privacy note |

### Recommended Privacy-First Stack (`$0/month`)

1. **Cloudflare Web Analytics** (built into Cloudflare Pages, zero cookies): high-level pageviews and referrers.
2. **First-Party Slide & Check Beacon → Worker → PostHog (`POST /api/telemetry`, zero cookies, zero PII):**
   - Generate a random ephemeral `session_uuid` per browser tab/visit in `sessionStorage` (no IP storage, no cross-site tracking).
   - Queue events in the page and send them as `navigator.sendBeacon` batches (≤ 20 events; flushed at 10 events, after 15 s, or on hide/leave) when running over `https:` (automatically skipped on `file://` so offline use stays 100% silent):
     - `slide_view`: `{ course, module, h, v, mode, dwell_ms }` on `slidechanged` / `visibilitychange`
     - `check_attempt`: `{ course, module, check_id, passed, attempt }` listening to existing `window` `pwt-check` events
     - `module_complete`: `{ course, module }`
   - The Worker validates and allow-lists fields, throttles per IP via the Workers Rate Limiting binding, and forwards to **PostHog Cloud EU** (free `1M` events/month, excess dropped, never billed) as personless events (`$process_person_profile: false`, `$geoip_disable: true`). No third-party script runs in the decks, so ad blockers and CSP are unaffected.
   - PostHog gives funnels (map → module → check → complete), drop-off by slide, and dwell-time insights without spending D1's `100k` rows-written/day, which stays reserved for forms (see the `daily_budget` soft caps in `README.md`).
   - Fallback if data must stay on Cloudflare: swap the forwarder for **Workers Analytics Engine** (`100k` data points/day on Free, SQL API only).
3. **Collapsed Feedback / Issue Trigger (in `.pwt-toolbar`, NOT bottom-floating):**
   - *Why toolbar instead of bottom-floating:* Reveal's bottom edge already holds the **progress bar**, **arrow controls**, and the **52px `"Explain more"` bar** in self-paced mode; placing a compact `? Feedback` pill in `.pwt-toolbar` guarantees zero overlap and keeps `audit.mjs` checks green at `720px` height.
   - *UX when clicked:* opens a lightweight drawer with 3 quick tags (*Confusing slide* · *Broken command / bug* · *Suggestion*) + optional short note + automatic context capture (`module`, `slide h.v`, `mode`, `os`, `lang`).
   - *Backend:* submits to `POST /api/feedback` (Cloudflare Worker + D1 + rate limit / Turnstile) when hosted, with an automatic fallback link to pre-filled GitHub Issues when viewed offline from `file://`.

---

## 6. Immediate Next-Move Checklist

- **Do next (Horizon 1):**
  - [ ] Deploy `api-testing/course/` to `learn.jonsalud.net/api-testing/` (Cloudflare Pages) and `api-testing/sandbox/` to `api-sandbox.jonsalud.net` (Workers Free).
  - [ ] Add `portal/` landing page at `learn.jonsalud.net/` with course hub + workshop/updates form.
  - [ ] Add first-party slide/check beacon + collapsed `.pwt-toolbar` feedback drawer (and optional masked Microsoft Clarity during open beta).
- **Deliberately delay until Course #1 validates demand:**
  - [ ] Refactoring into `shared/` (wait until Course #2 starts).
  - [ ] Authentication, paid Track B Edge Gate, and Polar.sh/Stripe integration (wait until ≥ 50–100 learners complete Track A and ask for more).
