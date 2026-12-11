/* ==========================================================================
   COURSE CONFIG: TaskFlow API Testing Course
   ========================================================================== */
window.COURSE_CONFIG = {
  courseSlug: "api-testing",
  feedbackFallbackRepo: "https://github.com/jon-salud/taskflow-api-sandbox",
  title: "API Testing: Concepts, Manual, Automated & Tools",
  eyebrow: "Open Training Library · TaskFlow Sandbox",
  heading: "Test REST APIs with confidence",
  lede:
    "A public, self-paced course covering HTTP fundamentals, contract design, manual exploration, dual-track automation (Playwright TS & pytest), authz/BOLA safety, and CI release gates — wired to the TaskFlow sandbox.",
  footer:
    'Sandbox: <a href="https://github.com/jon-salud/taskflow-api-sandbox">jon-salud/taskflow-api-sandbox</a> (TaskFlow Hono + OpenAPI 3.1 + Cloudflare Workers/D1). Self-study course — R3 topics (B1, B3) are non-certifying.',
  comparison: {
    title: "Raw HTTP beside worked example",
    text: "Left shows the raw HTTP exchange or core rule. Right shows concrete test code or a realistic edge case.",
  },

  storageKey: "api-testing-taskflow.v1",
  certPrefix: "API",

  tracks: {
    A: {
      name: "Foundations",
      short: "F",
      eyebrow: "Track A · start here",
      blurb:
        "Sandbox sanity test, HTTP fundamentals, contract design, manual exploration, and your first automated suite.",
    },
    B: {
      name: "Practitioner",
      short: "P",
      eyebrow: "Track B · security, contracts & CI",
      blurb:
        "Auth/BOLA negative testing (R3 pre-work), mocking & schema drift, CI release gates (R3 pre-work), and tool selection.",
    },
  },

  modules: [
    { id: "a0", track: "A", code: "A0", title: "Sandbox Setup & Sanity Test", href: "track-a/a0-setup.html", mins: 20 },
    { id: "a1", track: "A", code: "A1", title: "HTTP, REST & API Fundamentals", href: "track-a/a1-http-rest.html", mins: 20 },
    { id: "a2", track: "A", code: "A2", title: "API Test Design & Contracts", href: "track-a/a2-test-design.html", mins: 45 },
    { id: "a3", track: "A", code: "A3", title: "Manual & Exploratory Testing", href: "track-a/a3-manual-testing.html", mins: 45 },
    { id: "a4", track: "A", code: "A4", title: "Automated Functional Testing", href: "track-a/a4-automated-testing.html", mins: 60 },
    { id: "a5", track: "A", code: "A5", title: "Foundations Capstone", href: "track-a/a5-capstone.html", mins: 60, capstone: true },
    { id: "b1", track: "B", code: "B1", title: "API Security, Auth/Authz & Secrets (R3 Pre-work)", href: "track-b/b1-security-authz.html", mins: 60 },
    { id: "b2", track: "B", code: "B2", title: "Mocking, Isolation & Contracts", href: "track-b/b2-mocking-contracts.html", mins: 45 },
    { id: "b3", track: "B", code: "B3", title: "CI/CD Gates & Flakiness Triage (R3 Pre-work)", href: "track-b/b3-cicd-gates.html", mins: 60 },
    { id: "b4", track: "B", code: "B4", title: "Tooling Landscape & Selection", href: "track-b/b4-tooling-selection.html", mins: 20 },
    { id: "b5", track: "B", code: "B5", title: "Practitioner Capstone", href: "track-b/b5-capstone.html", mins: 60, capstone: true },
  ],

  /** Modules that have passed the headless audit. All 11 modules (Track A & Track B) built. */
  built: ["a0", "a1", "a2", "a3", "a4", "a5", "b1", "b2", "b3", "b4", "b5"],

  decoder: {
    toggle: "HTTP notes",
    title: "🔤 HTTP decoder",
    hint: "New to HTTP? Decoder notes explain methods, status codes, headers and JSON the first time they appear.",
  },

  tabGroups: {
    os: {
      label: "Operating system",
      options: [
        { id: "mac", label: "macOS" },
        { id: "win", label: "Windows" },
      ],
    },
    lang: {
      label: "Automation stack",
      options: [
        { id: "ts", label: "Playwright (TS)" },
        { id: "py", label: "pytest (Python)" },
      ],
    },
  },
  howTabs: {
    title: "macOS or Windows · TS or Python",
    text: "CLI commands switch between macOS (curl) and Windows (curl.exe), and code examples switch between Playwright (TS) and pytest (Python). Your choices are remembered.",
  },

  evidence: {
    label: "Portfolio repo / PR link",
    hint: "your fork or PR showing your verified TaskFlow API tests (self-study summary — non-certifying for R3)",
    placeholder: "https://github.com/<you>/taskflow-api-sandbox/pull/1",
    type: "url",
    reviewerLabel: "Self-checked or peer reviewed by",
    reviewerHint: "your name (self-check) or a peer reviewer",
    footLabel: "Portfolio PR",
  },

  search: {
    placeholder: "Search slides, endpoints, terms… e.g. X-Bug-Mode, 403, BOLA",
    apiIgnore: ["GET", "POST", "PUT", "PATCH", "DELETE", "HTTP", "JSON", "URL"],
    indexLabel: "Endpoint & API index",
    indexNoun: "endpoint",
  },

  skills: {
    A: [
      "Verify a REST API sandbox end-to-end",
      "Classify HTTP methods, headers, and status codes",
      "Design boundary, negative, and state-transition test cases",
      "Run manual & exploratory workflows with curl, Bruno, and Postman",
      "Write isolated automated suites in Playwright (TS) or pytest",
      "Reset and isolate test state with X-Session-Id",
    ],
    B: [
      "Write negative auth (401) and cross-tenant BOLA (403) tests",
      "Prove security and contract checks fail using X-Bug-Mode",
      "Protect credentials and tokens from Git, logs, and collections",
      "Detect OpenAPI schema drift and isolate external dependencies",
      "Configure non-bypassable GitHub Actions API release gates",
      "Select the right API testing tool for a team's stack",
    ],
  },
};
