# TaskFlow API Testing Course — Build Plan

Inherited from [../PLAN.md](../PLAN.md) (`training-architect` Build Handoff).

## Phase 0 Decisions

| Dimension | Choice |
|---|---|
| **Playbook & Rhythm** | `standalone-technical` + `api-testing` conventions (`Technical / Procedural` for Track A R1/R2; `Expert / Delta` with `skipQuiz()` for Track B R2; `Compliance / Safety / Policy` boundary for R3 pre-work B1 & B3) |
| **Audience & Tracks** | Public, self-paced, mixed QA & developers → **Track A (Foundations)** and **Track B (Practitioner)** |
| **Comparison Pattern** | `Raw HTTP beside worked example` (`Concept \| Worked example` in R1/R2; `Rule \| Grey-area case` in B1/B3) |
| **Tab Groups** | `os` (`mac` `curl` \| `win` `curl.exe`) + `lang` (`ts` Playwright API \| `py` `pytest`+`httpx`) |
| **Decoder** | `HTTP notes` (`.ts-decoder` boxes explaining HTTP verbs, status codes, headers, and JSON envelopes) |
| **Hands-on Target** | **TaskFlow Hybrid Sandbox** ([jon-salud/taskflow-api-sandbox](https://github.com/jon-salud/taskflow-api-sandbox), mirrored from `../sandbox/`, Hono + OpenAPI 3.1 + Cloudflare Workers & D1): hosted Cloudflare Workers URL (`85k`/day soft `429` guard) for zero-install manual/security steps, identical `localhost:8787` Local Twin or 1-click GitHub Codespaces for automated suites & CI, partitioned via `X-Session-Id` with opt-in `X-Bug-Mode` fault injection |
| **Outside-the-Deck Requirements (R3 Boundary)** | B1 (Security/Authz) & B3 (CI Gates) are **pre-work, job aids, and formative practice only** inside the HTML deck. Automated self-grading sandbox/CI harnesses run outside the browser and carry a **non-certifying self-study** boundary (`localStorage` is never an audit record; corporate adopters add human assessors + external LMS records). |
| **Owner & Review Trigger** | *TBD Course Maintainer + Backup + 1–2 SME Reviewers*; review quarterly (R3) / semi-annually (R2) / annually (R1) + weekly CI smoke tests on both TS & Python labs |
| **Evaluation Metrics** | **Leading:** opt-in pre/post diagnostic gain & automated sandbox lab pass rate. **Lagging:** public capstone PR completions & opt-in 30-day adoption survey |

## Syllabus

### Track A · Foundations
| Id | Title | Tier | Objectives ("Learner can …") | Sandbox / Exercise |
|---|---|---|---|---|
| `a0` | Sandbox Setup & Sanity Test | R1 | Start TaskFlow Local Twin / Codespace from `jon-salud/taskflow-api-sandbox`; verify `/health`, `/docs`, `401`, login, `X-Session-Id` create (`201`), `X-Bug-Mode: bola-bypass` (`403`→`200`), `daily-limit-429`, and reset | `labs/a0-sandbox-sanity.md` + `npm run verify` (13/13) |
| `a1` | HTTP, REST & API Fundamentals | R1 | Classify HTTP methods & idempotency, interpret `2xx`/`4xx`/`5xx` codes, inspect `POST /api/v1/tasks` raw HTTP vs Playwright/`pytest` | Query & inspect headers on `/api/v1/tasks` |
| `a2` | API Test Design & Contracts | R2 | Derive happy, boundary, negative (`400`/`422`), and OpenAPI schema assertions from `/openapi.json` | Design & check TaskFlow state transition matrix |
| `a3` | Manual & Exploratory Testing | R2 | Chain login tokens, variables, and assertions in `curl`, Bruno, and Postman; attach minimal repros | Explore TaskFlow `Idempotency-Key` & pagination edge cases |
| `a4` | Automated Functional Testing | R2 | Author isolated Playwright TS or `pytest`+`httpx` tests with setup/reset and schema assertions | Full CRUD + negative test suite against `localhost:8787` |
| `a5` | Foundations Capstone | R2 | Deliver an isolated, repeatable Track A TaskFlow API test suite + bug repro | Reviewed PR / self-check rubric → Track A summary |

### Track B · Practitioner
| Id | Title | Tier | Objectives ("Learner can …") | Sandbox / Exercise |
|---|---|---|---|---|
| `b1` | API Security, Auth/Authz & Secrets (R3 Pre-work) | R3 | Verify `401`, cross-tenant `403`/BOLA, admin `403`/BFLA, and zero leaked secrets | Outside-deck self-grading `bola-bypass` + secret-scan harness |
| `b2` | Mocking, Isolation & Contracts | R2 | Isolate external dependencies with HTTP stubs and detect breaking OpenAPI drift | Catch `X-Bug-Mode: schema-drift` in automated tests |
| `b3` | CI/CD Gates & Flakiness Triage (R3 Pre-work) | R3 | Configure non-bypassable GitHub Actions gates and triage bug vs. flake | Outside-deck self-grading `flaky-503` + GitHub Actions fork lab |
| `b4` | Tooling Landscape & Selection | R1 | Choose between `curl`, Bruno, Postman, Playwright, `pytest`, contract, and load tools | Architecture trade-off scenario checks |
| `b5` | Practitioner Capstone | R3/R2 | Ship a CI-gated dual-check TaskFlow PR covering functional, contract, and BOLA checks | GitHub Actions fork PR + self-check rubric → Track B summary |

## Track A Analogy Bank
- **HTTP request/response:** Restaurant order ticket (method = what you ask the kitchen to do; status code = kitchen's quick stamp; body = the plate or rejection note).
- **Idempotency:** Elevator call button vs. vending machine coin slot (pressing `PUT`/`DELETE` twice leaves the same final state; repeating non-idempotent `POST` without `Idempotency-Key` drops two snacks).
- **`401` vs `403`:** Leaving your badge at home (`401` — who are you?) vs. scanning your badge at the finance vault (`403` — we know you're Alice, not Globex).
- **`X-Session-Id`:** Individual hotel rooms in the same building (shared API server, isolated D1 rows per learner).

## Build Phases
- **Phase 1 (complete):** Scaffold template, brand SVG logo, `course.config.js`, `course/PLAN.md`, `labs/a0-sandbox-sanity.md`, and build + audit `a0-setup.html` and `a1-http-rest.html`.
- **Phase 2 (complete):** Built and integrated all remaining decks (`a2`–`a5`, `b1`–`b5`) and lab briefs (`labs/a5-capstone.md`, `labs/b1-security-authz.md`, `labs/b3-cicd-gates.md`, `labs/b5-capstone.md`), rebuilt search index, and ran full 11-deck Playwright audit (`light` & `dark`).
