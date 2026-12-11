import { Hono, type Context } from "hono";
import {
  type BudgetResult,
  type BudgetScope,
  ROW_COST,
  chargeRequest,
  getBudgetConfig,
  recordRowsWritten,
  reserveMetric,
} from "./budget";
import {
  insertCourseRatingDeduped,
  insertSlideFeedbackDeduped,
  insertWorkshopInquiryDeduped,
  pruneExpiredGuards,
  upsertWaitlistSignup,
} from "./db";
import {
  type AppEnv,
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
import { boundedInt, forwardToPostHog, parseTelemetryBody } from "./telemetry";

const ALLOWED_COURSES = new Set(["api-testing"]);
const ALLOWED_TAGS = new Set(["confusing", "bug", "suggestion"]);
const ALLOWED_MODES = new Set(["self", "present"]);
const MODULE_RE = /^[a-z0-9_-]{1,32}$/;
const TRACK_RE = /^[A-Z0-9_-]{1,16}$/;
const FORM_POST_PATHS = new Set(["/api/feedback", "/api/waitlist", "/api/workshop", "/api/course-feedback"]);

function isFeatureEnabled(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw.trim() === "") return defaultValue;
  return /^(true|1|yes|on)$/i.test(raw.trim());
}

function getFeatureFlags(env: AppEnv) {
  return {
    waitlistForm: isFeatureEnabled(env.FEATURE_WAITLIST_FORM, true),
    workshopForm: isFeatureEnabled(env.FEATURE_WORKSHOP_FORM, false),
    courseFeedback: isFeatureEnabled(env.FEATURE_COURSE_FEEDBACK, true),
  };
}

const app = new Hono<{ Bindings: AppEnv }>();

function dailyQuotaExceeded(c: Context<{ Bindings: AppEnv }>, scope: BudgetScope): Response {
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

/** Which soft cap a denied budget reservation should be reported against. */
function denialScope(result: BudgetResult, routeScope: BudgetScope): BudgetScope {
  if (result.allowed || result.reason === "requests") return "api";
  return routeScope;
}

/** Reserves a form submission plus its D1 row cost; returns a 429 response when over budget. */
async function reserveForm(c: Context<{ Bindings: AppEnv }>, payloadRows: number): Promise<Response | null> {
  const cfg = getBudgetConfig(c.env);
  const result = await reserveMetric(
    c.env.DB,
    "form_submissions",
    1,
    cfg.formLimit,
    ROW_COST.budgetUpdate + payloadRows,
    cfg.rowLimit,
  );
  return result.allowed ? null : dailyQuotaExceeded(c, "form");
}

app.onError((err, c) => {
  console.error(JSON.stringify({ level: "error", path: c.req.path, msg: String(err) }));
  return c.json({ error: "Internal server error." }, 500);
});

// Every Worker request is counted against the daily request cap, and reserves
// the D1 rows it may write before it reaches the route (see budget.ts).
app.use("*", async (c, next) => {
  const cfg = getBudgetConfig(c.env);
  const isPost = c.req.method === "POST";
  const features = getFeatureFlags(c.env);
  if (isPost && c.req.path === "/api/waitlist" && !features.waitlistForm) {
    return c.json({ error: "Not found." }, 404);
  }
  if (isPost && c.req.path === "/api/workshop" && !features.workshopForm) {
    return c.json({ error: "Not found." }, 404);
  }
  if (isPost && c.req.path === "/api/course-feedback" && !features.courseFeedback) {
    return c.json({ error: "Not found." }, 404);
  }
  const isTelemetry = isPost && c.req.path === "/api/telemetry";
  if (isTelemetry) {
    if (!checkOrigin(c.req.raw, c.env)) {
      return c.json({ error: "Forbidden origin." }, 403);
    }
    if (c.env.TELEMETRY_LIMITER) {
      const ipHash = await hashClientIp(getClientIp(c.req.raw), c.env);
      const { success } = await c.env.TELEMETRY_LIMITER.limit({ key: `tel:${ipHash}` });
      if (!success) {
        c.header("Retry-After", "60");
        return c.json({ error: "Too many telemetry events." }, 429);
      }
    }
  }
  const isForm = isPost && FORM_POST_PATHS.has(c.req.path);
  const routeScope: BudgetScope = isTelemetry ? "telemetry" : isForm ? "form" : "api";
  // Forms also write a D1 rate-limit row; telemetry uses the Rate Limiting binding instead.
  const rows = ROW_COST.budgetUpdate + (isForm ? ROW_COST.rateLimitUpsert : 0);
  // Telemetry may not eat into the slice of the D1 budget held back for forms.
  const ceiling = isTelemetry ? cfg.telemetryRowCeiling : cfg.rowLimit;
  const result = await chargeRequest(c.env.DB, cfg, rows, ceiling);
  if (!result.allowed) {
    return dailyQuotaExceeded(c, denialScope(result, routeScope));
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
    features: getFeatureFlags(c.env),
  });
});

app.post("/api/telemetry", async (c) => {
  // Up to MAX_TELEMETRY_BATCH (20) compact events per beacon.
  const parsed = await readBoundedJson(c.req.raw, 8192);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, parsed.status);
  }
  const batch = parseTelemetryBody(parsed.data);
  if (!batch.ok) {
    return c.json({ error: batch.error }, 400);
  }
  const { events } = batch;

  // Daily event cap (PostHog free tier ≈ 1M events/month) + this statement's own D1 row.
  const cfg = getBudgetConfig(c.env);
  const reserved = await reserveMetric(
    c.env.DB,
    "telemetry_events",
    events.length,
    cfg.telemetryEventLimit,
    ROW_COST.budgetUpdate,
    cfg.telemetryRowCeiling,
  );
  if (!reserved.allowed) {
    return dailyQuotaExceeded(c, "telemetry");
  }

  // Telemetry is not stored in D1: forward to PostHog after responding.
  if (c.env.POSTHOG_API_KEY) {
    c.executionCtx.waitUntil(
      forwardToPostHog(c.env.POSTHOG_HOST || "https://eu.i.posthog.com", c.env.POSTHOG_API_KEY, events),
    );
  }

  return c.json({ ok: true, accepted: events.length }, 202);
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

  const overBudget = await reserveForm(c, ROW_COST.feedbackInsert);
  if (overBudget) return overBudget;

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

  const overBudget = await reserveForm(c, ROW_COST.waitlistUpsert);
  if (overBudget) return overBudget;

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

  const overBudget = await reserveForm(c, ROW_COST.workshopInsert);
  if (overBudget) return overBudget;

  const dedupKey = `ws:${(await sha256Hex(`${email}|${message}`)).slice(0, 24)}`;
  const { deduplicated } = await insertWorkshopInquiryDeduped(
    c.env.DB,
    { name, email, teamSize, message },
    dedupKey,
    60,
  );
  return c.json({ ok: true }, deduplicated ? 200 : 201);
});

app.post("/api/course-feedback", async (c) => {
  if (!checkOrigin(c.req.raw, c.env)) {
    return c.json({ error: "Forbidden origin." }, 403);
  }

  const parsed = await readBoundedJson(c.req.raw, 4096);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, parsed.status);
  }
  const d = parsed.data;

  if (isHoneypotFilled(d.company_website)) {
    return c.json({ ok: true, subscribed: false }, 200);
  }

  const course = typeof d.course === "string" ? d.course.trim() : "";
  const track = typeof d.track === "string" ? d.track.trim().toUpperCase() : "";
  const rating = typeof d.rating === "number" && Number.isInteger(d.rating) ? d.rating : -1;
  const feedback = sanitizeMultiline(d.feedback, 1500) || null;

  if (feedback && isCyrillicSeoSpam(feedback)) {
    return c.json({ ok: true, subscribed: false }, 200);
  }

  const clientIp = getClientIp(c.req.raw);
  const ts = await verifyTurnstile({
    token: d.turnstileToken,
    expectedAction: "course_feedback",
    clientIp,
    env: c.env,
  });
  if (!ts.ok) {
    return c.json({ error: ts.error }, ts.status);
  }

  if (!ALLOWED_COURSES.has(course) || !TRACK_RE.test(track) || rating < 1 || rating > 5) {
    return c.json({ error: "Please choose a valid rating (1-5)." }, 400);
  }

  if (feedback && countUrls(feedback) > 4) {
    return c.json({ error: "Please include at most 4 URLs in your feedback." }, 400);
  }

  const features = getFeatureFlags(c.env);
  const rawNotifyEmail = typeof d.notify_email === "string" ? sanitizeSingleLine(d.notify_email, 254).toLowerCase() : "";
  const notifyEmail = rawNotifyEmail && features.waitlistForm ? rawNotifyEmail : "";
  if (rawNotifyEmail && features.waitlistForm && !isValidEmail(rawNotifyEmail)) {
    return c.json({ error: "Please enter a valid email address or leave it blank." }, 400);
  }

  const ipHash = await hashClientIp(clientIp, c.env);
  const rl = await checkAndIncrementRateLimit(c.env.DB, `rl:cr:${ipHash}`, 5, 900);
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSec));
    return c.json({ error: "Too many feedback submissions. Please wait a few minutes." }, 429);
  }

  const payloadRows = ROW_COST.ratingInsert + (notifyEmail ? ROW_COST.waitlistUpsert : 0);
  const overBudget = await reserveForm(c, payloadRows);
  if (overBudget) return overBudget;

  const dedupKey = `cr:${ipHash}:${(await sha256Hex(`${course}|${track}|${rating}|${feedback || ""}`)).slice(0, 16)}`;
  const { deduplicated } = await insertCourseRatingDeduped(
    c.env.DB,
    { course, track, rating, feedback },
    dedupKey,
    60,
  );

  if (notifyEmail) {
    await upsertWaitlistSignup(c.env.DB, {
      email: notifyEmail,
      role: null,
      interests: null,
      source: `${course}:${track}:rating`,
    });
  }

  return c.json({ ok: true, subscribed: Boolean(notifyEmail) }, deduplicated ? 200 : 201);
});

app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));
app.all("/api", (c) => c.json({ error: "Not found." }, 404));

app.all("*", (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: AppEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        // Cleanup deletes also count as D1 rows written: charge them to today's budget.
        const rowsWritten = await pruneExpiredGuards(env.DB);
        await recordRowsWritten(env.DB, rowsWritten);
      })(),
    );
  },
};
