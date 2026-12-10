# API Testing Training Program: Training Plan

```markdown
Mode: build: standard (public self-paced curriculum)
Status: provisional — pending named Course Maintainer + Backup and 100% SME pre-release review of R3 modules (Topics 4 & 7)
Gate status: G0: pass (TRAIN) | G1: pass (public self-paced scope & dual stack confirmed) | G2: provisional (T4 & T7 R3 industry-baseline S/L/D pending SME review) | G3: conflict documented (no human assessors in public self-paced delivery; mitigated with automated self-grading sandbox labs + non-certifying boundary) | G4: pass (25% R1 / 50% R2 / 25% R3 / 0% R4) | G5: open (maintainer & SME reviewer names pending)
Assumptions: Industry-baseline SaaS REST S/L/D for all 8 topics; periodic frequency for T6–T8; hybrid sandbox hosted on Cloudflare Workers + D1 Free tier ($0/mo, 85,000 req/day soft 429 guard) for T1–T4 + identical Local Twin / GitHub Codespaces repo (https://github.com/jon-salud/taskflow-api-sandbox) for T5–T7 automation/CI; public open-access hosting on a jonsalud.net subdomain (no backend LMS); 15–25%/yr maintenance effort (including ~15% extra upkeep for dual Playwright TS + pytest/httpx tabs)
Open questions:
  1. Name Course Maintainer, Backup Maintainer, and 1–2 SME reviewers (AppSec + QA/CI Automation) for T4 & T7 pre-release review.
  2. Confirm exact `jonsalud.net` subdomains for the static course (Cloudflare Pages) and hosted API sandbox (Workers Free tier).
```

---

## 1. Needs check

- **Performance gap:** Public learners (aspiring QA engineers, manual testers moving into automation, and developers unfamiliar with systematic negative, contract, and authorization testing) lack a cohesive, hands-on curriculum spanning HTTP fundamentals → structured test design → manual/exploratory workflows → dual-stack automation → CI/CD release gates → tooling selection. *Evidence:* public training-library curriculum goal.
- **Mager & Pipe check ("Could they do it if their life depended on it?"):**
  - *Manual QA & junior developers:* **No** — genuine knowledge and procedural skill gap in HTTP semantics, negative/boundary/authz test design, isolated automation, and CI gate configuration.
  - *Experienced developers & SDETs:* **Partially / inconsistently** — often know one language or framework, but miss systematic contract verification, BOLA/authz negative cases, and CI flakiness triage.
  - **Outcome:** **`TRAIN`** (public open-to-all upskilling curriculum).
- **Workplace transfer note (outside direct control):** Because this is a public, self-paced course rather than an internal corporate rollout, it cannot directly modify learners' workplace CI pipelines or PR workflows. To bridge transfer without corporate authority, the course ships:
  1. A **Hybrid Sandbox (1 Hono/TypeScript + OpenAPI 3.x codebase)** running in two modes:
     - **Hosted Public Sandbox (Cloudflare Workers + D1, $0/mo Free tier)** with `X-Session-Id` namespace isolation, auto-expiring TTL, `85,000` req/day polite `429` soft cap, and opt-in `X-Bug-Mode` headers (`bola-bypass`, `schema-drift`, `flaky-503`, `daily-limit-429`) for zero-install T1–T4 manual, exploratory, and security practice (plus optional `httpbin.org` reference in T1).
     - **Identical Local Twin / GitHub Codespaces (`https://github.com/jon-salud/taskflow-api-sandbox`)** (`npm run dev` on `localhost:8787` or 1-click Codespaces `.devcontainer`) for offline study, T5–T6 automated Playwright TS / `pytest`+`httpx` suites, and deterministic T7 GitHub Actions CI runs.
  2. **Adoptable workplace job aids** (PR API-test checklist, secret-scanner config snippet, OpenAPI linter config) learners can bring back to their own teams.

---

## 2. Objectives and scope

### Observable learning objectives

1. **HTTP & REST Fundamentals (T1):** Classify HTTP methods, idempotency/safety properties, status-code families (`2xx`/`4xx`/`5xx`), headers, and payload encodings from raw request/response traces.
2. **Test Design & Contracts (T2):** Derive a prioritized test matrix (happy path, boundary/equivalence, negative validation, state transitions, OpenAPI schema assertions) for a given endpoint specification.
3. **Manual & Exploratory Testing (T3):** Execute, parameterize, chain, and export reproducible manual/exploratory API requests using Postman, Bruno, and `curl` against the local sandbox to isolate defects and write minimal repros.
4. **API Security, Auth/Authz & Secrets (T4 — R3):** Construct and execute negative authentication (`401`) and cross-tenant authorization (`403` / BOLA) checks in the local sandbox while keeping credentials, tokens, and PII out of collections, code, logs, and AI prompts.
5. **Automated Functional Testing (T5):** Author isolated, deterministic automated API test suites using **Playwright API (`request` context, TypeScript)** or **`pytest` + `httpx` (Python)** covering status, schema, business-logic assertions, and setup/teardown.
6. **Mocking, Data Isolation & Contracts (T6):** Isolate tests from external dependencies using HTTP mocks/stubs and fresh per-test data across Playwright TS and `pytest`+`httpx`, and detect breaking OpenAPI/consumer-provider contract changes before merge.
7. **CI/CD Gates & Flakiness Triage (T7 — R3):** Configure a non-bypassable CI API test gate (e.g., GitHub Actions) with safe secret injection and artifact reporting for Playwright TS or `pytest`+`httpx`, and triage failing runs accurately into product bug, test defect, or environment flake.
8. **Tooling Selection (T8):** Recommend an appropriate API testing tool (`curl`, Bruno, Postman, Playwright API, `pytest`, or dedicated contract/load tools) given stack, Git-workflow needs, and test-pyramid layer.

### Scope & non-certifying boundary
- **In scope:** RESTful JSON APIs over HTTP/HTTPS, OpenAPI 3.x contract checks, manual/exploratory workflows (Postman, Bruno, `curl`), dual-track automated functional testing (Playwright API TypeScript + `pytest` & `httpx` Python), test-data isolation/mocking, auth/authz & secret hygiene, CI/CD release gates.
- **Out of scope:** Deep performance/load engineering (k6/JMeter tuning beyond tool awareness in T8), GraphQL/gRPC/SOAP deep dives, offensive penetration testing or bug-bounty exploitation, browser UI end-to-end testing.
- **Public Self-Study Scope Boundary:** Teaches real-world REST API testing in a safe local sandbox. Completion demonstrates self-study practice and **does not** certify workplace AppSec authority, regulatory compliance, or production deployment sign-off.
- **Public standards referenced (`assumed, verify` current editions before publishing):** OpenAPI 3.x specification, OWASP API Security Top 10.

---

## 3. Audience profile and design decisions

Public, self-selected, voluntary learners fall into two main profiles:
- **Track A — Foundations:** Aspiring QA engineers, manual testers transitioning into API testing and automation, and junior developers.
- **Track B — Practitioner:** Experienced software engineers and automation QA/SDETs focusing on systematic contract design, authz negative testing, test isolation, and CI gate reliability.

| Audience characteristic | Confirmed / Assumed fact | Design decision driven |
|---|---|---|
| **Prior knowledge** | Wide public spread from zero HTTP/code to senior devs (`confirmed`) | Open with a **10-item application diagnostic** sorting learners into Track A (Foundations) or Track B (Practitioner), with `skipQuiz()` test-out on R1/R2 topics only. Never teach to the middle. |
| **Language preference** | Public learners arrive from JS/TS and Python ecosystems (`confirmed`) | Provide **dual-track code tabs** (**Playwright API (TypeScript)** \| **`pytest` + `httpx` (Python)**) side-by-side across all automation, mocking, security, and CI labs. |
| **Role & environment context** | Self-paced learners without a shared employer staging environment (`confirmed`) | Ship a **Hybrid Sandbox** from one Hono + OpenAPI 3.x codebase: a zero-install **Cloudflare Workers + D1 hosted URL** for T1–T4 (first request in 30 seconds, isolated via `X-Session-Id`) plus an identical **1-command Local Twin (`localhost:8787`)** for T5–T7 automated suites and CI pipelines. |
| **Work & study pattern** | Voluntary self-study across time zones (`confirmed`) | Segment content into **20–45 minute asynchronous blocks**; everything works offline/locally once cloned. |
| **Accessibility** | Broad public accessibility needs (`assumed`) | Meet **WCAG 2.2 AA** (full keyboard navigation, sufficient contrast, transcripts/captions for any media, no color-only signals, untimed checks). |
| **Motivation & safety** | Voluntary learners drop out on setup friction, busywork, or public score pressure (`assumed`) | Lead with relatable API failure hooks, let Track B skip R1/R2 basics, keep all quiz retries private in-browser (no public leaderboards or confetti), and design "Prove it can fail" labs so breaking things is expected. |

---

## 4. Topic routing table

All 8 topics were scored (`S × L × D`) and routed deterministically with `scripts/route_topic.py` against `references/router.json` (`topics.json`, exit code 0).

| # | Topic | S / L / D & 1-line industry-baseline rationale (`[assumed]`) | Score & Tier | Audience / Freq / Targets (Rigor) | Min Methods & Modalities | Intensity (min) | Obs. Reps | Cadence / Retrieval Days | Assessment & Human Sign-off | AI Review |
|---|---|---|---|---|---|---|---|---|---|---|
| **1** | HTTP, REST & API Fundamentals | **1 / 2 / 2** — Errors reversible locally; occasional verb/status confusion; caught early `[assumed]` | **4 — R1** | mixed / habitual / declarative (`declarative`) | `self_paced`: short modules, retrieval quizzes, job aids | 5–20 | 0 | Microlearning in workflow; monthly observation | Optional knowledge check; refresh 12–24 mo (`verify`); sign-off: **none** | 5% sample by maintainer |
| **2** | API Test Design, Contracts & Edge-Case Strategy | **2 / 3 / 2** — Escaped bugs cause rework/hotfixes; frequent missing boundary/negative cases; caught in QA/PR `[assumed]` | **12 — R2** | mixed / habitual / declarative, judgment (`judgment`) | `self_paced, applied_practice`: branching scenarios, case studies, peer discussion, job aids | 36–108 | 0 | Microlearning in workflow; monthly observation | Scenario-based check; refresh 6–12 mo (`verify`); sign-off: **self-check / optional peer review** *(G3 public adaptation)* | 20% sample by SME |
| **3** | Manual & Exploratory API Testing (Postman / Bruno / curl) | **2 / 2 / 2** — Missed exploratory bugs cost time; occasional env/chaining errors; caught pre-release `[assumed]` | **8 — R2** | mixed / habitual / procedural (`procedural`) | `self_paced, applied_practice`: worked examples, guided fading practice, sandbox lab | 30–90 | 0 | Microlearning in workflow; monthly observation | Scenario-based check + sandbox lab; refresh 6–12 mo (`verify`); sign-off: **self-check / optional peer review** *(G3 public adaptation)* | 20% sample by SME |
| **4** | API Security, Auth/Authz & Safe Secrets/Data Handling | **3 / 3 / 2** — Authz bypass or leaked secrets = data breach/major incident; frequent errors by novices; caught in scan/review `[assumed]` | **18 — R3 (PROVISIONAL)** | mixed / habitual / procedural, judgment (`judgment`) | `self_paced, supervised_practice_or_live`: scenarios, worked → faded → independent sandbox lab | 144–432 | **1** *(see G3 conflict below)* | Microlearning in workflow; monthly observation | Automated self-grading sandbox lab + branching scenarios; refresh 3–12 mo (`verify`); **non-certifying self-study** *(see G3 conflict)* | **100% SME review** pre-release |
| **5** | Automated Functional API Testing (Playwright API / pytest) | **2 / 3 / 2** — Broken/shallow suite delays releases; frequent coupling/assertion flaws; caught in PR review `[assumed]` | **12 — R2** | mixed / habitual / procedural, judgment (`judgment`) | `self_paced, applied_practice`: case studies, worked → faded → independent sandbox lab | 36–108 | 0 | Microlearning in workflow; monthly observation | Scenario check + dual-track sandbox lab; refresh 6–12 mo (`verify`); sign-off: **self-check / optional peer review** | 20% sample by SME |
| **6** | Mocking, Test Data Isolation & Contract Verification | **2 / 3 / 2** — Shared-state/contract bugs break consumers; frequent mocking mistakes; caught in integration `[assumed]` | **12 — R2** | mixed / periodic / procedural, judgment (`judgment`) | `self_paced, applied_practice`: scenarios, worked → faded → independent sandbox lab | 36–108 | 0 | Refresher 14 days pre-use; **retrieval days [3, 14, 45]** | Scenario check + dual-track sandbox lab; refresh 6–12 mo (`verify`); sign-off: **self-check / optional peer review** | 20% sample by SME |
| **7** | CI/CD Integration, Release Gates & Flakiness Triage | **3 / 2 / 3** — Bypassed gate or ignored flakiness ships broken APIs to prod; occasional config errors; often caught post-deploy `[assumed]` | **18 — R3 (PROVISIONAL)** | mixed / periodic / procedural, judgment (`judgment`) | `self_paced, supervised_practice_or_live`: scenarios, worked → faded → independent CI sandbox lab | 144–432 | **1** *(see G3 conflict below)* | Refresher 14 days pre-use; **retrieval days [3, 14, 45]** | Automated self-grading CI/flake lab + branching scenarios; refresh 3–12 mo (`verify`); **non-certifying self-study** *(see G3 conflict)* | **100% SME review** pre-release |
| **8** | API Testing Tooling Landscape & Selection | **2 / 2 / 1** — Wrong tool adds friction/rework; occasional mismatch; caught in architecture review `[assumed]` | **4 — R1** | mixed / periodic / declarative, judgment (`judgment`) | `self_paced`: branching scenarios, case studies, short modules, retrieval quizzes, job aids | 6–24 | 0 | Refresher 14 days pre-use; **retrieval days [3, 14, 45]** | Optional knowledge check; refresh 12–24 mo (`verify`); sign-off: **none** | 5% sample by maintainer |

### Portfolio check & G3 Constraint Conflict
- **Portfolio balance:** 25% R1 (T1, T8), 50% R2 (T2, T3, T5, T6), 25% R3 (T4, T7), 0% R4 — no over-tiering warning triggered.
- **Total initial learner time:** **437 min (~7.3 h)** practitioner lower bound to **1,322 min (22.0 h)** novice upper bound.
- **Router `PROVISIONAL` warnings (Topics 4 & 7):** Industry-baseline `S, L, D` inputs require SME pre-release confirmation.

> [!WARNING]
> **G3 Constraint Conflict & Mitigation (Topics 4 & 7):**
> `route_topic.py` mandates `supervised_practice_or_live`, `observed_reps_min: 1`, and a `qualified assessor` sign-off for R3 topics. Because public, self-paced open access has no human assessors or external LMS, live sign-off is unavailable. Rather than silently downgrading T4 & T7 or shrinking them into passive slides:
> 1. **Topics 4 & 7 remain R3** in rigor and hands-on depth.
> 2. **Explicit non-certifying boundary:** The course explicitly states that T4 & T7 are **self-study only** and confer no workplace security or release-gate certification.
> 3. **Best self-paced compromise:** Both modules ship **automated self-grading verification harnesses** ("Prove it can fail" sandbox + CI workflow tests + secret scanner + critical-error checks) plus an **Optional Team Adoption Brief** (Section 10) for organizations that add internal human sign-off.
> 4. **Residual risk:** A learner can inspect solution files or still misapply judgment under real production pressure without human observation.

---

## 5. Learning path

```mermaid
flowchart LR
    D["10-Item Application Diagnostic"] -->|"Track A: Foundations (~18–22 h / suggested 4 wks)"| A1["Phase 1: T1 + T2 + T8 (HTML + Cases)"]
    D -->|"Track B: Practitioner (~7.5–11 h / suggested 2 wks)"| B1["skipQuiz() on R1/R2 + Phase 1/3 Deltas"]
    A1 --> A2["Phase 2: T3 Manual + T5 Automation (Playwright TS | pytest)"]
    A2 --> A3["Phase 3: T6 Mocking & Contracts (Playwright TS | pytest)"]
    A3 --> R3A["Phase 4 (R3 Self-Study): T4 Auth/Authz & Secrets Lab"]
    B1 --> R3A
    R3A --> R3B["Phase 4 (R3 Self-Study): T7 CI Gate & Flake Triage Lab"]
    R3B --> CAP["Public Portfolio Capstone (Fork PR + Self-Check / Community Review)"]
```

> [!IMPORTANT]
> **Static HTML Boundary:** Interactive HTML modules (`training-course-builder`) deliver **R1/R2** concepts, checks, and lab briefs standalone, and serve **only as pre-work, searchable job aids, and formative practice** for **R3** topics (T4 & T7). R3 hands-on verification happens outside the browser via automated self-grading sandbox/CI harnesses and carries a non-certifying self-study boundary.

| Phase | Modules covered | Track A (min) | Track B (min) | Modality | Psychological principles applied |
|---|---|---|---|---|---|
| **Entry** | 10-item Diagnostic | 15 | 15 | Interactive application quiz | **Expertise reversal** (avoid redundant scaffolding for experienced developers/SDETs) |
| **Phase 1: Foundations & Design** | T1 (R1), T2 (R2), T8 (R1) | 120–152 | 42–60 *(with test-out)* | Interactive HTML deck + branching cases + live Hosted Cloudflare Sandbox (`/openapi.json`; optional `httpbin.org` demo in T1) | **Cognitive load** (one idea/slide), **Dual coding** (HTTP/sequence diagrams), **Productive failure** (broken API hook first) |
| **Phase 2: Manual & Automated Execution** | T3 (R2), T5 (R2) | 150–198 | 66–95 *(deltas)* | Interactive HTML + T3 on Hosted Cloudflare Sandbox (`X-Session-Id`) + T5 on Local Twin (`localhost:8787`, `Playwright TS \| pytest`) | **Worked → faded → solo** (`blank()`, `parsons()`), **Deliberate practice** (25–40 min isolated blocks), **"Prove it can fail"** |
| **Phase 3: Isolation & Contracts** | T6 (R2) | 90–108 | 45–60 | Interactive HTML + Local Twin mock/OpenAPI-diff sandbox (`Playwright TS \| pytest`) | **Desirable difficulty** (interleaved breaking vs. non-breaking diffs), **Spaced retrieval** (recap of T2/T5) |
| **Phase 4: Security & CI Gates (R3 Self-Study)** | T4 (R3), T7 (R3) | 400–600 | 240–300 | HTML pre-work/job aid + T4 on Hosted Cloudflare Sandbox (`X-Bug-Mode: bola-bypass`) or Local Twin + T7 **automated self-grading Local Twin & GitHub Actions fork labs** | **Graduated realism** (untimed guided → seeded multi-tenant failures → noisy CI flake triage), **Psychological safety** (private retries, blameless error explanations) |
| **Capstone & Retrieval** | Portfolio PR + T6–T8 retrieval | 60 | 45 | Learner GitHub fork PR + self-check rubric + Day 3/14/45 retrieval cards | **Generation effect** (own PR & rationale), **Spaced retrieval** |

---

## 6. AI integration plan

- **Human-in-the-loop authoring review (before publishing content updates):**
  - **R1 (T1, T8):** AI may assist drafting explanations and quizzes; Course Maintainer samples **5%** of generated items.
  - **R2 (T2, T3, T5, T6):** AI may draft scenarios and dual-track code skeletons; SME samples **20%** of content.
  - **R3 (T4, T7):** AI may assist drafting pre-work scenarios; **100% SME review required before release**.
- **Client-side adaptive rules (static HTML, logged locally in session state):**
  - *Placement:* 10-item application diagnostic recommends Track A or Track B.
  - *Test-out (`skipQuiz()`):* Allowed on **R1/R2 modules only** when learner answers **≥3 varied consecutive items correctly with ≥85% overall**; **never** enabled for R3 modules (T4, T7).
  - *Remediation:* After **2 failed attempts** on a check, surface an alternate modality hint (diagram or worked example) and collapse-link to the fundamentals recap.
  - *Pacing guard:* Recommend capping intensive practice at ≤90 min/day to preserve attention quality.
- **Privacy & runtime AI posture:**
  - The static course runs **100% offline/client-side** with zero telemetry or LLM API calls required.
  - Learners are explicitly warned **never** to paste employer API keys, JWTs, proprietary schemas, or production PII into external AI chatbots while studying.
  - *If an optional AI formative test-reviewer is ever added in a future hosted version:* calibrate its rubric (Assertion Specificity, Negative/Boundary Coverage, Test Isolation, Secret/Authz Hygiene, 1–5 scale) on **≥20 human-scored submissions** (≥90% within 1 pt, weighted kappa ≥ 0.70), keep scores **strictly formative** for R3, and re-calibrate on every model/prompt change.
- **Authoring QA:** Ground AI-assisted drafts only in approved public specs (OpenAPI 3.x, OWASP API Top 10, official Playwright/pytest/Postman/Bruno docs); verify with a **30–50 item golden set**, red-team prompts (probing for hardcoded keys, `verify=False`, or `continue-on-error`), changelog versioning, and an immediate pause-and-fix rule if any R3 technical error is reported.

---

## 7. Assessment, self-verification, and completion boundary

### Blueprint

| Topic (Tier) | Assessment format | Weight | Passing / self-verification standard | Verification mechanism |
|---|---|---|---|---|
| **T1 (R1), T8 (R1)** | Optional retrieval check & tool-choice quiz | Low | Self-checked feedback (`skipQuiz()` eligible) | Browser interactive quiz |
| **T2 (R2), T3 (R2), T5 (R2), T6 (R2)** | Branching scenarios + dual-track "Prove it can fail" sandbox labs | Moderate | Scenarios passed (unlimited private retries) + local lab test runner passes both failing-bug detection and fixed assertion checks | Browser quiz + local lab verification script (`Playwright TS` or `pytest`) |
| **T4 (R3) — Auth/Authz & Secrets** | Pre-work branching scenarios + **automated self-grading security sandbox harness** | **High (self-study)** | Harness verifies: (1) unauthenticated `401` test fails on broken endpoint & passes on fixed endpoint, (2) cross-tenant `403`/BOLA test catches leak, (3) secret scan (`gitleaks`/pattern check) reports **0 leaks**, and **0 critical errors** | Automated local verification script + self-check rubric *(non-certifying)* |
| **T7 (R3) — CI Gate & Flake Triage** | Pre-work branching scenarios + **automated CI & flakiness triage lab** | **High (self-study)** | Harness/fork CI verifies: (1) GitHub Actions workflow runs `Playwright TS` or `pytest` against sandbox, (2) seeded API regression fails the PR gate (not masked), (3) learner classifies seeded bug vs. test-data flake correctly, and **0 critical errors** | Local verification script + learner GitHub Actions run *(non-certifying)* |

### Critical-error auto-fail rules (enforced in T4 & T7 automated harnesses & rubrics)
1. Committing, printing, or storing unmasked credentials, API keys, JWTs, or PII in a collection, test file, or CI log.
2. Targeting mutating or destructive test commands at any non-sandbox/external URL outside the approved local target.
3. Passing an authz-protected endpoint suite without asserting both unauthenticated (`401`) and cross-tenant forbidden (`403` / BOLA) rejection.
4. Bypassing or masking a failing CI release gate (e.g., `continue-on-error: true`, `|| true`, or deleting failing assertions) to force a green build.

### Completion boundary & internal-adoption note
- **What completion means:** Browser `localStorage` tracks personal progress and generates a **Self-Paced Completion & Portfolio Summary** referencing the learner's own capstone repo/PR. It is explicitly labeled **self-study only — not a formal security or workplace certification**.
- **WCAG 2.2 AA & item quality:** All checks are untimed. During open beta, maintainers review item difficulty (`p`-value 0.30–0.90) and discrimination (≥ 0.20) on any opt-in feedback data.
- **If an organization adopts this public course for internal R3 certification:** They must layer **qualified human assessors** (`observed_reps_min: 1` per R3 topic), **Angoff** (5 SMEs) or **borderline-group** cut scores (never an arbitrary 80%), double-scoring on 15–20% of observations (kappa ≥ 0.80), and **external LMS/audit record retention** (`localStorage` is never an audit record).

---

## 8. Reinforcement and cadence

- **In-course & self-study retrieval:**
  - Every module opens with a **60-second recap check** on the preceding module.
  - In-deck `/` search exposes permanent job aids (HTTP status & idempotency cheat sheet, PR API-test checklist, OWASP API authz checklist, CI flakiness triage tree).
  - Downloadable/exportable spaced-retrieval prompt cards for periodic topics (**T6, T7, T8**) scheduled at **Days 3, 14, and 45** post-completion (retire items after 2–3 consecutive recalls at Day 45).
- **Content maintenance refresh schedule (`assumed, verify` with maintainers):**
  - **R1 (T1, T8):** Annual review.
  - **R2 (T2, T3, T5, T6):** Semi-annual review (every 6 months).
  - **R3 (T4, T7):** Quarterly change-trigger check + annual full SME re-review, plus immediate updates on breaking Playwright/`pytest`/Bruno/Postman/GitHub Actions releases or new OWASP API Top 10 editions.

---

## 9. Evaluation plan

| Level | Question | Public-course signal / instrument | Paired indicator role |
|---|---|---|---|
| **1. Reaction** | Is the course clear, practical, and free of setup friction? | Optional end-of-module pulse / GitHub Issues & Discussions friction tags | — |
| **2. Learning** | Do learners gain API test design, automation, and triage skill? | Pre/post diagnostic comparison (opt-in anonymous) + automated sandbox lab pass rates / common failure issues | **Leading:** Pre/post diagnostic gain & automated sandbox lab pass rate |
| **3. Behavior** | Are learners building real API test suites and adopting the practices? | Public capstone repository/PR submissions + opt-in 30-day follow-up survey on workplace/project adoption | **Lagging:** Capstone completions & opt-in 30-day adoption signal |
| **4. Results** | *(Scope limit)* | Public self-paced courses cannot observe employer escaped-defect baselines; rely only on opt-in self-reported outcomes framed cautiously as *"contributed to"* | — |

- **Small-sample (<30 responses) protocol:** Report raw counts, individual pre/post shifts, and qualitative issue themes; avoid statistical significance claims or percentages without counts.
- **Iteration triggers:** Post-open-beta (fix high-drop-off slides and setup errors), quarterly (review lab pass issues and tool versions), breaking upstream release (update dual-track code tabs and CI smoke tests).

---

## 10. Ownership, adoption, and maintenance

**Rule: No accountable owner, no release.** Assign named maintainers before publishing v1.0.

| Role | Responsibilities | Assigned Owner |
|---|---|---|
| **Course Maintainer (Accountable Owner)** | Roadmap, quality bar, risk disclosures, release sign-off | *TBD — name before build* |
| **Backup Maintainer** | Continuity, PR/issue triage, dependency updates | *TBD — name before build* |
| **SME Reviewers (AppSec + QA/CI Automation)** | 100% pre-release review of R3 (T4, T7), 20% sample of R2, annual re-validation | *TBD (1–2 named SMEs)* |

### Optional Team Adoption Brief (for engineering/QA leads using this public course internally)
1. **What & why:** This open-access course teaches mixed QA and developer teams REST API test design, manual exploration (Postman/Bruno/`curl`), Playwright TS / `pytest` automation, authz/secrets hygiene, and CI release gates in a safe local sandbox.
2. **Three behaviors to look for in the first 30 days:** Endpoints ship with negative (`4xx`) and cross-tenant (`403`) checks; bug tickets include minimal reproducible `curl`/Bruno repros; CI failures are triaged to root cause rather than re-run blindly.
3. **Three coaching questions for 1:1s or PR reviews:** *"Which negative or authz edge case is hardest to catch here?"* · *"What shared state could make this test flake in parallel CI?"* · *"How are test credentials injected so they never touch logs or Git?"*
4. **Adding internal R3 certification:** Because the public course is non-certifying, pair T4 & T7 with an internal observed PR/CI review by a staff engineer or AppSec lead and log completion in your own LMS/tracker.
5. **What NOT to do:** Never penalize engineers or testers for surfacing flaky tests, reporting sandbox secret leaks, or asking for help on negative security checks.

### Beta, hosting spend, upkeep, and sunset criteria
- **Pilot:** Open beta with 10–20 volunteer mixed QA/dev learners before tagging v1.0.
- **Sandbox Hosting & Spend Model (Cloudflare Workers + D1):**
  - **Recommended default — Workers Free + D1 Free ($0/month, zero surprise-bill risk):** Includes `100,000` Worker requests/day (10 ms CPU/invocation, $0 egress) and `5,000,000` D1 rows read/day + `100,000` D1 rows written/day + `5 GB` storage. Exceeding a daily limit returns an error until `00:00 UTC` rather than billing a card. Use **D1** rather than Workers KV (`1,000` writes/day Free cap is too small for CRUD labs). Static HTML course hosting on Cloudflare Pages / Workers Static Assets or GitHub Pages is also **$0/month**.
  - **Optional scale path — Workers Paid ($5/month):** Only needed if traffic consistently exceeds `100,000` req/day; includes `10M` Worker requests/month (`$0.30/M` overage), `25B` D1 rows read/month, `50M` D1 rows written/month, and `5 GB` D1 storage. Before upgrading, enable per-IP rate limits and billing/usage alerts.
  - **Abuse & cost guardrails:** Enforce `X-Session-Id` isolation with 24 h TTL cleanup cron, `16 KB` max request payload, synthetic seeded accounts only (zero user registration or PII), per-IP rate limiting, a polite **`85,000` req/day soft `429` guard** in D1 (`Retry-After` until `00:00 UTC`, linking to `https://github.com/jon-salud/taskflow-api-sandbox`), and keep heavy T5–T7 automated loops and CI runs on the **Local Twin / Codespaces** so they consume zero hosted quota.
- **Automated upkeep guard:** Run GitHub Actions CI smoke tests on the course repository every week and on every PR to verify both **Playwright TS** and **`pytest` + `httpx`** sandbox labs and graders pass cleanly against pinned container images.
- **Maintenance effort:** Plan **15–25% of initial build effort per year** for upkeep (including ~15% extra maintenance for dual-track TS + Python code tabs).
- **Sunset criteria:** Archive modules if a tool is deprecated/replaced, or if platform shifts make a manual step obsolete.

---

## 11. Constraints, risks, assumptions, and open questions

### Constraint conflicts & residual risk

| Constraint / Choice | Conflict or risk | Mitigation & residual risk |
|---|---|---|
| **Public self-paced delivery vs. R3 topics (T4, T7)** | No human assessors or corporate LMS to satisfy `observed_reps_min: 1` and external evidence retention | Keep T4 & T7 at R3 rigor; replace human observation with automated self-grading sandbox/CI harnesses + critical-error checks; label **self-study only, non-certifying**. *Residual risk:* learners can inspect solutions or misjudge real prod pressure without human coaching. |
| **Dual-track code tabs (`Playwright TS` + `pytest`/`httpx`)** | Doubles code-snippet maintenance and increases drift risk across tool releases | Pin sandbox dependencies, generate lab checks cleanly, and run automated weekly CI smoke tests on both tracks. |
| **Public Cloudflare sandbox abuse or daily free-tier cap exhaustion** | Bots, load scripts, or spikes could exhaust the `100k`/day Free tier or pollute shared state | Workers Free hard-caps at `00:00 UTC` with **$0 surprise-bill risk**; pair with `85k`/day polite `429` soft cap, `X-Session-Id` TTL purge, `16 KB` payload limit, per-IP rate limiting, synthetic zero-PII data, and seamless fallback to `https://github.com/jon-salud/taskflow-api-sandbox` (Local Twin or 1-click Codespaces). |

### Open items before v1.0 launch
1. Assign named **Course Maintainer**, **Backup Maintainer**, and **1–2 SME Reviewers** (AppSec + QA/CI) to confirm T4/T7 `S, L, D` scores and complete 100% R3 pre-release review.
2. Confirm exact `jonsalud.net` subdomains for Cloudflare Pages (static HTML course) and Cloudflare Workers Free tier (hosted API sandbox).
3. Verify current edition references for **OWASP API Security Top 10** and **OpenAPI 3.x** (`assumed, verify`).

---

## 12. Build Handoff (for `training-course-builder`)

```yaml
domain_playbook: standalone-technical
risk_tier:
  M1_http_rest_fundamentals: R1
  M2_test_design_contracts: R2
  M3_manual_exploratory_testing: R2
  M4_api_security_authz_secrets: R3 (provisional; G3 public self-paced constraint - pre-work/job-aid in deck + automated self-grading sandbox lab + non-certifying boundary)
  M5_automated_functional_testing: R2
  M6_mocking_isolation_contracts: R2
  M7_cicd_gates_flakiness_triage: R3 (provisional; G3 public self-paced constraint - pre-work/job-aid in deck + automated self-grading CI lab + non-certifying boundary)
  M8_tooling_selection: R1
targets: [declarative, procedural, judgment]
audience: mixed
frequency: "habitual (M1-M5), periodic (M6-M8)"
recommended_rhythm: "Technical / Procedural (Novice-Practitioner) for Track A R1/R2; Expert / Delta Updates (with skipQuiz() test-out) for Track B fast-track; Compliance / Safety / Policy boundary for R3 pre-work (M4, M7)"
comparison_pattern: '"Concept | Worked example" with dual-language tabs (Playwright API TypeScript | pytest + httpx Python) for R1/R2, and "Rule | Grey-area case" for R3 M4 & M7'
hands_on_target: 'Hybrid Sandbox (1 Hono/TypeScript + OpenAPI 3.x codebase): hosted on Cloudflare Workers + D1 Free tier ($0/mo) with X-Session-Id isolation, seeded multi-tenant JWT/API-key accounts, and opt-in X-Bug-Mode headers (bola-bypass, schema-drift, flaky-503) for zero-install T1–T4 practice (plus optional httpbin.org demo in T1), and an identical 1-command Local Twin (localhost:8787) for T5–T7 dual-track Playwright API (TypeScript) and pytest + httpx (Python) automation & GitHub Actions CI — never external production targets'
outside_deck_requirements: "Public self-paced compromise (G3 conflict): T4 & T7 (R3) run outside the browser via automated self-grading local sandbox & GitHub Actions fork verification harnesses enforcing 4 critical-error rules, paired with an explicit non-certifying self-study disclosure. Browser localStorage tracks personal progress only (never formal certification); internal org adopters must add human assessors and external LMS records."
owner: "TBD Public Course Maintainer + Backup + 1-2 SME Reviewers; triggers: quarterly R3 / semi-annual R2 / annual R1 + weekly CI smoke tests"
evaluation_metrics: "Leading: opt-in pre/post diagnostic gain & automated sandbox lab pass rate; Lagging: public capstone PR completions & opt-in 30-day adoption survey"
```
