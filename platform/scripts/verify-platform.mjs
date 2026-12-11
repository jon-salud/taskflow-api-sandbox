#!/usr/bin/env node
/**
 * End-to-end verification for platform/ running locally on http://127.0.0.1:8788
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";

const BASE = (process.env.PLATFORM_URL || "http://127.0.0.1:8788").replace(/\/$/, "");
const ORIGIN = BASE;
const RUN_ID = Date.now().toString(36);

// Optional PostHog mock. Run `wrangler dev` with POSTHOG_HOST=http://127.0.0.1:<port>
// and POSTHOG_API_KEY=phc_test (e.g. in .dev.vars), then set POSTHOG_MOCK_PORT=<port>.
const POSTHOG_MOCK_PORT = Number(process.env.POSTHOG_MOCK_PORT || 0);
const posthogBatches = [];
let posthogServer = null;
if (POSTHOG_MOCK_PORT) {
  posthogServer = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        posthogBatches.push({ path: req.url, body: JSON.parse(body) });
      } catch {}
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: 1 }));
    });
  });
  await new Promise((resolve) => posthogServer.listen(POSTHOG_MOCK_PORT, "127.0.0.1", resolve));
}

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.message}`);
    throw err;
  }
}

async function postJson(path, body, headers = {}) {
  return fetch(`${BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

console.log(`Verifying platform at ${BASE} (run ${RUN_ID})...`);

await check("GET / serves portal HTML", async () => {
  const r = await fetch(`${BASE}/`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Open Training Library/);
  assert.match(html, /\/api-testing\//);
});

await check("GET /api-testing/ serves course map HTML", async () => {
  const r = await fetch(`${BASE}/api-testing/`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /courseMap/);
});

await check("GET /api-testing/track-a/a0-setup.html serves deck HTML", async () => {
  const r = await fetch(`${BASE}/api-testing/track-a/a0-setup.html`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /pwt-toolbar/);
});

await check("GET /api/health returns D1 ok", async () => {
  const r = await fetch(`${BASE}/api/health`);
  assert.equal(r.status, 200);
  const json = await r.json();
  assert.equal(json.ok, true);
  assert.equal(json.db, "ok");
});

await check("GET /api/config returns environment, features, and no-store", async () => {
  const r = await fetch(`${BASE}/api/config`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("cache-control") || "", /no-store/);
  const json = await r.json();
  assert.equal(typeof json.turnstileSiteKey, "string");
  assert.equal(typeof json.features?.waitlistForm, "boolean");
  assert.equal(typeof json.features?.workshopForm, "boolean");
  assert.equal(typeof json.features?.courseFeedback, "boolean");
});

await check("Unknown /api/* routes return JSON 404 instead of falling through to assets", async () => {
  const r = await fetch(`${BASE}/api/does-not-exist`);
  assert.equal(r.status, 404);
  const json = await r.json();
  assert.equal(json.error, "Not found.");
});

await check("POST /api/telemetry rejects disallowed Origin with 403", async () => {
  const r = await postJson(
    "/api/telemetry",
    { session_id: `sess_${RUN_ID}`, event_type: "course_map_view", course: "api-testing", module: "index" },
    { Origin: "https://evil.example.com" },
  );
  assert.equal(r.status, 403);
});

await check("POST /api/telemetry accepts valid JSON and text/plain beacon (202)", async () => {
  const sid = `sess_${RUN_ID}_1`;
  const r1 = await postJson("/api/telemetry", {
    session_id: sid,
    event_type: "slide_view",
    course: "api-testing",
    module: "a0",
    h: 2,
    v: 0,
    mode: "self",
    dwell_ms: 4200,
  });
  assert.equal(r1.status, 202);

  const r2 = await postJson(
    "/api/telemetry",
    JSON.stringify({
      session_id: sid,
      event_type: "check_attempt",
      course: "api-testing",
      module: "a1",
      check_id: "a1-status",
      passed: true,
      attempt: 1,
    }),
    { "Content-Type": "text/plain;charset=UTF-8" },
  );
  assert.equal(r2.status, 202);

  const r3 = await postJson("/api/telemetry", {
    session_id: sid,
    event_type: "module_complete",
    course: "api-testing",
    module: "a0",
  });
  assert.equal(r3.status, 202);
});

await check("POST /api/telemetry accepts a batch, drops invalid entries, rejects >20 events (400)", async () => {
  const sid = `sess_${RUN_ID}_batch`;
  const ok = await postJson("/api/telemetry", {
    events: [
      { session_id: sid, event_type: "slide_view", course: "api-testing", module: "a2", h: 1, v: 0, mode: "self", dwell_ms: 900, age_ms: 5000 },
      { session_id: sid, event_type: "check_attempt", course: "api-testing", module: "a2", check_id: "a2-pairwise", passed: false, attempt: 2 },
      { session_id: sid, event_type: "not_allowed", course: "api-testing", module: "a2" },
    ],
  });
  assert.equal(ok.status, 202);
  assert.equal((await ok.json()).accepted, 2);

  const tooMany = await postJson("/api/telemetry", {
    events: Array.from({ length: 21 }, () => ({
      session_id: sid,
      event_type: "slide_view",
      course: "api-testing",
      module: "a2",
    })),
  });
  assert.equal(tooMany.status, 400);

  if (posthogServer) {
    const deadline = Date.now() + 5000;
    let found = null;
    while (!found && Date.now() < deadline) {
      found = posthogBatches.find((b) => b.body?.batch?.some((e) => e.distinct_id === sid));
      if (!found) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(found, "Expected the Worker to forward the batch to the PostHog mock");
    assert.equal(found.path, "/batch/");
    assert.equal(found.body.batch.length, 2);
    const [slide, chk] = found.body.batch;
    assert.equal(slide.event, "slide_view");
    assert.equal(slide.properties.$process_person_profile, false);
    assert.equal(slide.properties.$geoip_disable, true);
    assert.equal(slide.properties.dwell_ms, 900);
    assert.ok(Date.now() - Date.parse(slide.timestamp) >= 4000, "age_ms should back-date the event timestamp");
    assert.equal(chk.properties.passed, false);
    for (const ev of found.body.batch) {
      assert.equal("$ip" in ev.properties, false);
      assert.deepEqual(
        Object.keys(ev.properties).filter((k) => !k.startsWith("$")).sort(),
        Object.keys(ev.properties).filter((k) => !k.startsWith("$")).filter((k) =>
          ["course", "module", "h", "v", "mode", "dwell_ms", "check_id", "passed", "attempt"].includes(k),
        ).sort(),
        "Only allow-listed properties may leave the Worker",
      );
    }
  }
});

await check("POST /api/telemetry rejects invalid schema with 400", async () => {
  const r = await postJson("/api/telemetry", {
    session_id: "short",
    event_type: "unknown_event",
    course: "api-testing",
    module: "a0",
  });
  assert.equal(r.status, 400);
});

await check("POST /api/feedback stores valid report once under concurrency (201+200), rejects >4 URLs (400), silent-200 on honeypot", async () => {
  const payload = {
    course: "api-testing",
    module: "a0",
    slide_h: 1,
    slide_v: 0,
    tag: "suggestion",
    note: `Verification note ${RUN_ID}`,
    mode: "self",
    os: "mac",
    lang: "ts",
    page_url: "/api-testing/track-a/a0-setup.html#/1",
  };
  const [r1, r2] = await Promise.all([postJson("/api/feedback", payload), postJson("/api/feedback", payload)]);
  assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 201]);

  const rUrls = await postJson("/api/feedback", {
    course: "api-testing",
    module: "a0",
    tag: "bug",
    note: "https://a.test https://b.test https://c.test https://d.test https://e.test",
  });
  assert.equal(rUrls.status, 400);

  const rHp = await postJson("/api/feedback", {
    course: "api-testing",
    module: "a0",
    tag: "bug",
    note: "should not store",
    company_website: "https://bot.example",
  });
  assert.equal(rHp.status, 200);
});

await check("POST /api/waitlist creates signup once under concurrency (201+200), updates & clears preferences, silent-200 on honeypot", async () => {
  const email = `learner-${RUN_ID}@example.test`;
  const signupBody = {
    email,
    role: "qa-sdet",
    interests: ["playwright-ui", "cicd-gates"],
  };
  const [r1, r2] = await Promise.all([
    postJson("/api/waitlist", signupBody),
    postJson("/api/waitlist", signupBody),
  ]);
  const [j1, j2] = await Promise.all([r1.json(), r2.json()]);
  const paired = [
    { status: r1.status, alreadySubscribed: j1.alreadySubscribed },
    { status: r2.status, alreadySubscribed: j2.alreadySubscribed },
  ].sort((a, b) => a.status - b.status);
  assert.deepEqual(paired, [
    { status: 200, alreadySubscribed: true },
    { status: 201, alreadySubscribed: false },
  ]);

  // Changed role/interests must update cleanly
  const r3 = await postJson("/api/waitlist", {
    email,
    role: "eng-lead",
    interests: ["cicd-gates"],
  });
  assert.equal(r3.status, 200);
  const j3 = await r3.json();
  assert.equal(j3.alreadySubscribed, true);

  // Clearing role and unchecking all interests must clear stored preferences
  const r4 = await postJson("/api/waitlist", {
    email,
    role: "",
    interests: [],
  });
  assert.equal(r4.status, 200);
  const j4 = await r4.json();
  assert.equal(j4.alreadySubscribed, true);

  const rHp = await postJson("/api/waitlist", {
    email: `bot-${RUN_ID}@example.test`,
    company_website: "spam",
  });
  assert.equal(rHp.status, 200);
});

await check("POST /api/workshop stores sanitized inquiry once under concurrency (201+200), silent-200 on Cyrillic+URL spam, enforces rate limit (429)", async () => {
  const validBody = {
    name: "Alex\r\nBcc:evil@example.com Rivera",
    email: `lead-${RUN_ID}@example.test`,
    team_size: "10-25",
    message: `Interested in API testing workshop ${RUN_ID}`,
  };
  const [rValid1, rValid2] = await Promise.all([
    postJson("/api/workshop", validBody),
    postJson("/api/workshop", validBody),
  ]);
  assert.deepEqual([rValid1.status, rValid2.status].sort((a, b) => a - b), [200, 201]);

  const rSpam = await postJson("/api/workshop", {
    name: "SEO Bot",
    email: `seo-${RUN_ID}@example.test`,
    message: "Продвижение сайта и раскрутка трафика быстро и недорого https://spam.example/seo",
  });
  assert.equal(rSpam.status, 200);

  // Trigger 5/15min rate limit on /api/workshop (1 already counted above, 4 more -> 5, 6th -> 429)
  let rejectedBody = null;
  for (let i = 0; i < 6; i++) {
    const body = {
      name: "Rate Tester",
      email: `rl-${RUN_ID}-${i}@example.test`,
      message: `Rate limit probe ${RUN_ID} #${i}`,
    };
    const r = await postJson("/api/workshop", body);
    if (r.status === 429) {
      rejectedBody = body;
      break;
    }
    assert.equal(r.status, 201);
  }
  assert.ok(rejectedBody, "Expected /api/workshop to return 429 after 5 requests");

  // Retry exact same rejected payload: must still return 429 (must NOT poison dedup lock into fake 200)
  const retryRejected = await postJson("/api/workshop", rejectedBody);
  assert.equal(retryRejected.status, 429);
});

await check("POST /api/course-feedback validates rating, stores anonymous feedback once (201+200), optional notify_email, and rate limits (429)", async () => {
  const rBad0 = await postJson("/api/course-feedback", { course: "api-testing", track: "A", rating: 0 });
  assert.equal(rBad0.status, 400);
  const rBad6 = await postJson("/api/course-feedback", { course: "api-testing", track: "A", rating: 6 });
  assert.equal(rBad6.status, 400);

  const ratingBody = {
    course: "api-testing",
    track: "A",
    rating: 5,
    feedback: `Great Track A labs ${RUN_ID}`,
  };
  const [r1, r2] = await Promise.all([
    postJson("/api/course-feedback", ratingBody),
    postJson("/api/course-feedback", ratingBody),
  ]);
  assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 201]);

  const rWithEmail = await postJson("/api/course-feedback", {
    course: "api-testing",
    track: "B",
    rating: 4,
    feedback: `Want Playwright UI next ${RUN_ID}`,
    notify_email: `rated-${RUN_ID}@example.test`,
  });
  assert.equal(rWithEmail.status, 201);
  const jWithEmail = await rWithEmail.json();
  assert.equal(jWithEmail.subscribed, true);

  const rHp = await postJson("/api/course-feedback", {
    course: "api-testing",
    track: "A",
    rating: 5,
    company_website: "spam",
  });
  assert.equal(rHp.status, 200);

  const rSpam = await postJson("/api/course-feedback", {
    course: "api-testing",
    track: "A",
    rating: 5,
    feedback: "Продвижение сайта и раскрутка трафика быстро и недорого https://spam.example/seo",
  });
  assert.equal(rSpam.status, 200);

  let hit429 = false;
  for (let i = 0; i < 6; i++) {
    const r = await postJson("/api/course-feedback", {
      course: "api-testing",
      track: "A",
      rating: 4,
      feedback: `Rate probe ${RUN_ID} #${i}`,
    });
    if (r.status === 429) {
      hit429 = true;
      break;
    }
    assert.equal(r.status, 201);
  }
  assert.ok(hit429, "Expected /api/course-feedback to return 429 after 5 requests");
});

console.log(`All ${passed} verification checks passed${posthogServer ? " (incl. PostHog forwarding)" : ""}.`);
posthogServer?.close();
