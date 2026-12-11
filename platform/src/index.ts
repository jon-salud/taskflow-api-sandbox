import { Hono, type Context } from "hono";
import {
  insertSlideFeedbackDeduped,
  insertTelemetryEvent,
  insertWorkshopInquiryDeduped,
  pruneExpiredGuards,
  upsertWaitlistSignup,
} from "./db";
import {
  type AppEnv,
  checkAndIncrementDailyLimit,
  checkAndIncrementRateLimit,
  checkOrigin,
  countUrls,
  getClientIp,
  hashClientIp,
  isCyrillicSeoSpam,
  isHoneypotFilled,
  isValidEmail,
  nextMidnightUtcIso,
  readBoundedJson,
  sanitizeMultiline,
  sanitizeSingleLine,
  secondsUntilMidnightUtc,
  sha256Hex,
  verifyTurnstile,
} from "./security";

const ALLOWED_COURSES = new Set(["api-testing"]);
const ALLOWED_EVENT_TYPES = new Set([
  "course_map_view",
  "slide_view",
  "check_attempt",
  "module_complete",
]);
const ALLOWED_TAGS = new Set(["confusing", "bug", "suggestion"]);
const ALLOWED_MODES = new Set(["self", "present"]);
const SESSION_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const MODULE_RE = /^[a-z0-9_-]{1,32}$/;

const app = new Hono<{ Bindings: AppEnv }>();

function boundedInt(val: unknown, min: number, max: number): number | null {
  if (val === undefined || val === null || val === "") return null;
  if (typeof val !== "number" || !Number.isInteger(val)) return null;
  if (val < min || val > max) return null;
  return val;
}

function getDailyLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function dailyQuotaExceeded(c: Context<{ Bindings: AppEnv }>, scope: "api" | "telemetry" | "form"): Response {
  const retryAfterSeconds = secondsUntilMidnightUtc();
  const resetAtUtc = nextMidnightUtcIso();
  const localTwinRepoUrl =
    c.env.LOCAL_TWIN_REPO_URL || "https://github.com/jon-salud/taskflow-api-sandbox";
  c.header("Retry-After", String(retryAfterSeconds));
  return c.json(
    {
      error: `Daily ${scope} soft cap reached. Resets at 00:00 UTC (${resetAtUtc}). You can continue offline or self-host using ${localTwinRepoUrl}.`,
      retryAfterSeconds,
      resetAtUtc,
      localTwinRepoUrl,
    },
    429,
  );
}

app.onError((err, c) => {
  console.error(JSON.stringify({ level: "error", path: c.req.path, msg: String(err) }));
  return c.json({ error: "Internal server error." }, 500);
});

app.use("*", async (c, next) => {
  const dailyRequestLimit = getDailyLimit(c.env.DAILY_REQUEST_LIMIT, 85000);
  const daily = await checkAndIncrementDailyLimit(c.env.DB, "api", dailyRequestLimit);
  if (!daily.allowed) {
    return dailyQuotaExceeded(c, "api");
  }
  return next();
});

app.get("/api/health", async (c) => {
  await c.env.DB.prepare("SELECT 1").first();
  return c.json({ ok: true, db: "ok", env: c.env.ENVIRONMENT || "unknown" });
});

app.get("/api/config", (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({
    environment: c.env.ENVIRONMENT || "local",
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY || "",
  });
});

app.post("/api/telemetry", async (c) => {
  if (!checkOrigin(c.req.raw, c.env)) {
    return c.json({ error: "Forbidden origin." }, 403);
  }

  const parsed = await readBoundedJson(c.req.raw, 1024);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, parsed.status);
  }
  const d = parsed.data;

  const sessionId = typeof d.session_id === "string" ? d.session_id : "";
  const eventType = typeof d.event_type === "string" ? d.event_type : "";
  const course = typeof d.course === "string" ? d.course : "";
  const moduleId = typeof d.module === "string" ? d.module : "";

  if (
    !SESSION_RE.test(sessionId) ||
    !ALLOWED_EVENT_TYPES.has(eventType) ||
    !ALLOWED_COURSES.has(course) ||
    !MODULE_RE.test(moduleId)
  ) {
    return c.json({ error: "Invalid telemetry payload." }, 400);
  }

  const mode = typeof d.mode === "string" && ALLOWED_MODES.has(d.mode) ? d.mode : null;
  const h = boundedInt(d.h, 0, 200);
  const v = boundedInt(d.v, 0, 200);
  const dwellMs = boundedInt(d.dwell_ms, 0, 3_600_000);
  const attempt = boundedInt(d.attempt, 1, 100);
  const checkId = d.check_id ? sanitizeSingleLine(d.check_id, 64) || null : null;
  const passed =
    typeof d.passed === "boolean"
      ? d.passed
        ? 1
        : 0
      : d.passed === 0 || d.passed === 1
        ? d.passed
        : null;

  const ipHash = await hashClientIp(getClientIp(c.req.raw), c.env);
  const rl = await checkAndIncrementRateLimit(c.env.DB, `rl:tel:${ipHash}`, 120, 60);
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSec));
    return c.json({ error: "Too many telemetry events." }, 429);
  }

  const dailyLimit = getDailyLimit(c.env.DAILY_TELEMETRY_LIMIT, 50000);
  const daily = await checkAndIncrementDailyLimit(c.env.DB, "telemetry", dailyLimit);
  if (!daily.allowed) {
    return dailyQuotaExceeded(c, "telemetry");
  }

  await insertTelemetryEvent(c.env.DB, {
    sessionId,
    eventType: eventType as "course_map_view" | "slide_view" | "check_attempt" | "module_complete",
    course,
    module: moduleId,
    h,
    v,
    mode,
    dwellMs,
    checkId,
    passed,
    attempt,
  });

  return c.json({ ok: true }, 202);
});

app.post("/api/feedback", async (c) => {
  if (!checkOrigin(c.req.raw, c.env)) {
    return c.json({ error: "Forbidden origin." }, 403);
  }

  const parsed = await readBoundedJson(c.req.raw, 4096);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, parsed.status);
  }
  const d = parsed.data;

  if (isHoneypotFilled(d.company_website)) {
    return c.json({ ok: true }, 200);
  }

  const note = sanitizeMultiline(d.note, 1000);
  if (isCyrillicSeoSpam(note)) {
    return c.json({ ok: true }, 200);
  }

  const clientIp = getClientIp(c.req.raw);
  const ts = await verifyTurnstile({
    token: d.turnstileToken,
    expectedAction: "feedback",
    clientIp,
    env: c.env,
  });
  if (!ts.ok) {
    return c.json({ error: ts.error }, ts.status);
  }

  const course = typeof d.course === "string" ? d.course : "";
  const moduleId = typeof d.module === "string" ? d.module : "";
  const tag = typeof d.tag === "string" ? d.tag : "";
  if (!ALLOWED_COURSES.has(course) || !MODULE_RE.test(moduleId) || !ALLOWED_TAGS.has(tag)) {
    return c.json({ error: "Invalid feedback fields." }, 400);
  }

  if (countUrls(note) > 4) {
    return c.json({ error: "Please include at most 4 URLs in your note." }, 400);
  }

  const ipHash = await hashClientIp(clientIp, c.env);
  const rl = await checkAndIncrementRateLimit(c.env.DB, `rl:fb:${ipHash}`, 10, 900);
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSec));
    return c.json({ error: "Too many feedback submissions. Please wait a few minutes." }, 429);
  }

  const dailyLimit = getDailyLimit(c.env.DAILY_FORM_LIMIT, 500);
  const daily = await checkAndIncrementDailyLimit(c.env.DB, "form", dailyLimit);
  if (!daily.allowed) {
    return dailyQuotaExceeded(c, "form");
  }

  const dedupKey = `fb:${ipHash}:${(await sha256Hex(`${course}|${moduleId}|${tag}|${note}`)).slice(0, 16)}`;
  const { deduplicated } = await insertSlideFeedbackDeduped(
    c.env.DB,
    {
      course,
      module: moduleId,
      slideH: boundedInt(d.slide_h, 0, 200),
      slideV: boundedInt(d.slide_v, 0, 200),
      tag: tag as "confusing" | "bug" | "suggestion",
      note: note || null,
      mode: typeof d.mode === "string" && ALLOWED_MODES.has(d.mode) ? d.mode : null,
      os: sanitizeSingleLine(d.os, 16) || null,
      lang: sanitizeSingleLine(d.lang, 16) || null,
      pageUrl: sanitizeSingleLine(d.page_url, 300) || null,
    },
    dedupKey,
    60,
  );

  return c.json({ ok: true }, deduplicated ? 200 : 201);
});

app.post("/api/waitlist", async (c) => {
  if (!checkOrigin(c.req.raw, c.env)) {
    return c.json({ error: "Forbidden origin." }, 403);
  }

  const parsed = await readBoundedJson(c.req.raw, 2048);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, parsed.status);
  }
  const d = parsed.data;

  if (isHoneypotFilled(d.company_website)) {
    return c.json({ ok: true, alreadySubscribed: false }, 200);
  }

  const clientIp = getClientIp(c.req.raw);
  const ts = await verifyTurnstile({
    token: d.turnstileToken,
    expectedAction: "waitlist",
    clientIp,
    env: c.env,
  });
  if (!ts.ok) {
    return c.json({ error: ts.error }, ts.status);
  }

  const email = sanitizeSingleLine(d.email, 254).toLowerCase();
  if (!isValidEmail(email)) {
    return c.json({ error: "Please enter a valid email address." }, 400);
  }

  const role = sanitizeSingleLine(d.role, 40) || null;
  const rawInterests = Array.isArray(d.interests) ? d.interests : [];
  const interests =
    rawInterests
      .slice(0, 5)
      .map((item) => sanitizeSingleLine(item, 40))
      .filter(Boolean)
      .sort()
      .join(",") || null;
  const source = sanitizeSingleLine(d.source, 64) || "portal";

  const ipHash = await hashClientIp(clientIp, c.env);
  const rl = await checkAndIncrementRateLimit(c.env.DB, `rl:wl:${ipHash}`, 5, 900);
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSec));
    return c.json({ error: "Too many signup attempts. Please wait a few minutes." }, 429);
  }

  const dailyLimit = getDailyLimit(c.env.DAILY_FORM_LIMIT, 500);
  const daily = await checkAndIncrementDailyLimit(c.env.DB, "form", dailyLimit);
  if (!daily.allowed) {
    return dailyQuotaExceeded(c, "form");
  }

  const result = await upsertWaitlistSignup(c.env.DB, { email, role, interests, source });
  return c.json({ ok: true, alreadySubscribed: result.alreadySubscribed }, result.alreadySubscribed ? 200 : 201);
});

app.post("/api/workshop", async (c) => {
  if (!checkOrigin(c.req.raw, c.env)) {
    return c.json({ error: "Forbidden origin." }, 403);
  }

  const parsed = await readBoundedJson(c.req.raw, 4096);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, parsed.status);
  }
  const d = parsed.data;

  if (isHoneypotFilled(d.company_website)) {
    return c.json({ ok: true }, 200);
  }

  const name = sanitizeSingleLine(d.name, 120);
  const email = sanitizeSingleLine(d.email, 254).toLowerCase();
  const teamSize = sanitizeSingleLine(d.team_size, 32) || null;
  const message = sanitizeMultiline(d.message, 1500);

  if (isCyrillicSeoSpam(message) || isCyrillicSeoSpam(name)) {
    return c.json({ ok: true }, 200);
  }

  const clientIp = getClientIp(c.req.raw);
  const ts = await verifyTurnstile({
    token: d.turnstileToken,
    expectedAction: "workshop",
    clientIp,
    env: c.env,
  });
  if (!ts.ok) {
    return c.json({ error: ts.error }, ts.status);
  }

  if (name.length < 2 || !isValidEmail(email) || message.length < 5) {
    return c.json({ error: "Please provide your name, a valid email, and workshop goals." }, 400);
  }

  if (countUrls(message) > 4) {
    return c.json({ error: "Please include at most 4 URLs in your message." }, 400);
  }

  const ipHash = await hashClientIp(clientIp, c.env);
  const rl = await checkAndIncrementRateLimit(c.env.DB, `rl:ws:${ipHash}`, 5, 900);
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSec));
    return c.json({ error: "Too many inquiries submitted. Please wait a few minutes." }, 429);
  }

  const dailyLimit = getDailyLimit(c.env.DAILY_FORM_LIMIT, 500);
  const daily = await checkAndIncrementDailyLimit(c.env.DB, "form", dailyLimit);
  if (!daily.allowed) {
    return dailyQuotaExceeded(c, "form");
  }

  const dedupKey = `ws:${(await sha256Hex(`${email}|${message}`)).slice(0, 24)}`;
  const { deduplicated } = await insertWorkshopInquiryDeduped(
    c.env.DB,
    { name, email, teamSize, message },
    dedupKey,
    60,
  );
  return c.json({ ok: true }, deduplicated ? 200 : 201);
});

app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));
app.all("/api", (c) => c.json({ error: "Not found." }, 404));

app.all("*", (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: AppEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(pruneExpiredGuards(env.DB));
  },
};
