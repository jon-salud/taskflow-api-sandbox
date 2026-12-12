import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { authenticateDemoUser, signToken, verifyToken, type AuthUser } from "./auth";
import {
  ROW_COST,
  calcSessionClearRows,
  calcSessionResetRows,
  chargeRequest,
  getBudgetConfig,
  secondsUntilUtcMidnight,
  type ApiSessionRowCounts,
} from "./budget";
import {
  MAX_IDEMPOTENCY_KEYS_PER_SESSION,
  MAX_TASKS_PER_SESSION,
  createTask,
  deleteTask,
  ensureSessionSeeded,
  getIdempotencyRecord,
  getSessionRowCounts,
  getTaskById,
  getTenantStats,
  listTasks,
  nextFlakeCount,
  purgeExpiredSessions,
  purgeOldDailyBudgets,
  resetSession,
  saveIdempotencyRecord,
  updateTask,
  type TaskPriority,
  type TaskStatus,
} from "./db";
import { buildOpenApiSpec } from "./openapi";

type BugMode =
  | "bola-bypass"
  | "schema-drift"
  | "flaky-503"
  | "slow-response"
  | "daily-limit-429";

interface AppVariables {
  user?: AuthUser;
  sessionId: string;
  bugMode: BugMode | null;
  parsedBody?: Record<string, unknown>;
}

const VALID_BUG_MODES = new Set<BugMode>([
  "bola-bypass",
  "schema-drift",
  "flaky-503",
  "slow-response",
  "daily-limit-429",
]);
const VALID_STATUSES = new Set<TaskStatus>(["todo", "in_progress", "done"]);
const VALID_PRIORITIES = new Set<TaskPriority>(["low", "medium", "high"]);
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

function errorJson(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  status: 400 | 401 | 403 | 404 | 413 | 422 | 429 | 500 | 503,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): Response {
  return c.json(
    {
      error: details ? { code, message, details } : { code, message },
    },
    status,
  );
}

function getSigningSecret(env: Env): string {
  if (!env.SANDBOX_SIGNING_SECRET) {
    throw new Error("SANDBOX_SIGNING_SECRET is not configured");
  }
  return env.SANDBOX_SIGNING_SECRET;
}

function getTtlHours(env: Env): number {
  const parsed = Number.parseInt(env.SESSION_TTL_HOURS, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 24;
}

function getMaxBodyBytes(env: Env): number {
  const parsed = Number.parseInt(env.MAX_BODY_BYTES, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 16384;
}

function dailyLimitResponse(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  limit: number,
  reason: "requests" | "rows" = "requests",
): Response {
  const retryAfterSeconds = secondsUntilUtcMidnight();
  const resetsAt = new Date(Date.now() + retryAfterSeconds * 1000);
  resetsAt.setUTCHours(0, 0, 0, 0);
  if (resetsAt.getTime() <= Date.now()) {
    resetsAt.setUTCDate(resetsAt.getUTCDate() + 1);
  }
  const resetsAtIso = resetsAt.toISOString();

  c.header("Retry-After", String(retryAfterSeconds));
  c.header("X-Daily-Quota-Limit", String(limit));
  c.header("X-Daily-Quota-Reset", resetsAtIso);

  return errorJson(
    c,
    429,
    "DAILY_SANDBOX_LIMIT_REACHED",
    "Today's free public sandbox quota has been reached. It resets at 00:00 UTC — or run the Local Twin / GitHub Codespace with zero limits.",
    {
      limit,
      reason,
      resetsAt: resetsAtIso,
      localTwinRepo: c.env.LOCAL_TWIN_REPO_URL,
    },
  );
}

async function checkHeavyLimit(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
): Promise<Response | null> {
  if (c.env.ENVIRONMENT !== "local" && !c.env.HEAVY_LIMITER) {
    return errorJson(c, 503, "RATE_LIMITER_UNAVAILABLE", "Heavy-request protection is unavailable.");
  }
  if (c.env.ENVIRONMENT !== "local" && c.env.HEAVY_LIMITER) {
    const ip = c.req.header("CF-Connecting-IP") || "unknown";
    const { success } = await c.env.HEAVY_LIMITER.limit({ key: `ip:${ip}` });
    if (!success) {
      c.header("Retry-After", "60");
      return errorJson(
        c,
        429,
        "RATE_LIMITED",
        "Too many heavy or session-creating requests from this IP. Pause briefly or run the Local Twin.",
      );
    }
  }
  return null;
}

// 0. Baseline security headers on all responses
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  if (c.req.path.startsWith("/api/")) {
    c.header("Cache-Control", "no-store");
  }
});

// 1. CORS headers for browser tools, Scalar docs, and course embeds
app.use(
  "*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "X-Session-Id",
      "X-Bug-Mode",
      "Idempotency-Key",
    ],
    exposeHeaders: [
      "X-Session-Id",
      "X-Active-Bug-Mode",
      "X-Sandbox-Hint",
      "Location",
      "Retry-After",
      "X-Daily-Quota-Limit",
      "X-Daily-Quota-Reset",
    ],
  }),
);

// 1b. Zero-write per-IP rate limiter before logging, body parsing, or D1 access
app.use("*", async (c, next) => {
  if (c.req.method !== "OPTIONS" && c.env.ENVIRONMENT !== "local" && !c.env.API_LIMITER) {
    return errorJson(c, 503, "RATE_LIMITER_UNAVAILABLE", "API request protection is unavailable.");
  }
  if (c.req.method !== "OPTIONS" && c.env.ENVIRONMENT !== "local" && c.env.API_LIMITER) {
    const ip = c.req.header("CF-Connecting-IP") || "unknown";
    const { success } = await c.env.API_LIMITER.limit({ key: `ip:${ip}` });
    if (!success) {
      c.header("Retry-After", "60");
      return errorJson(
        c,
        429,
        "RATE_LIMITED",
        "Too many requests from this IP. Pause briefly or run the Local Twin.",
      );
    }
  }
  return next();
});

// 2. Structured JSON observability logging + bug-mode header inspection
app.use("*", async (c, next) => {
  const start = Date.now();
  const rawBugMode = c.req.header("X-Bug-Mode")?.trim() || null;
  if (rawBugMode && !VALID_BUG_MODES.has(rawBugMode as BugMode)) {
    return errorJson(
      c,
      400,
      "INVALID_BUG_MODE",
      "X-Bug-Mode must be one of: bola-bypass, schema-drift, flaky-503, slow-response, daily-limit-429.",
    );
  }
  const bugMode = rawBugMode as BugMode | null;
  c.set("bugMode", bugMode);

  if (bugMode) {
    c.header("X-Active-Bug-Mode", bugMode);
  }

  await next();

  console.log(
    JSON.stringify({
      message: "sandbox request",
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - start,
      sessionId: c.get("sessionId") ?? null,
      bugMode,
    }),
  );
});

// 2b. Zero-write simulated daily-limit 429 toggle on /api/*
app.use("/api/*", async (c, next) => {
  if (c.get("bugMode") === "daily-limit-429") {
    const cfg = getBudgetConfig(c.env);
    return dailyLimitResponse(c, cfg.requestLimit, "requests");
  }
  return next();
});

// 3. Bounded streaming JSON body guard (16 KB default) on write methods
app.use("*", async (c, next) => {
  if (!["POST", "PUT", "PATCH"].includes(c.req.method)) {
    return next();
  }

  // /api/v1/sandbox/reset may have an empty body
  const maxBytes = getMaxBodyBytes(c.env);
  const contentLengthHeader = c.req.header("Content-Length");
  if (contentLengthHeader) {
    const contentLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return errorJson(
        c,
        413,
        "PAYLOAD_TOO_LARGE",
        `Request payload exceeds the ${maxBytes}-byte sandbox limit.`,
      );
    }
  }

  const bodyStream = c.req.raw.body;
  if (!bodyStream) {
    c.set("parsedBody", {});
    return next();
  }

  const reader = bodyStream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return errorJson(
          c,
          413,
          "PAYLOAD_TOO_LARGE",
          `Request payload exceeds the ${maxBytes}-byte sandbox limit.`,
        );
      }
      chunks.push(value);
    }
  }

  if (totalBytes === 0) {
    c.set("parsedBody", {});
    return next();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder().decode(combined);
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return errorJson(c, 400, "INVALID_JSON", "Request body must be a JSON object.");
    }
    c.set("parsedBody", parsed as Record<string, unknown>);
  } catch {
    return errorJson(c, 400, "INVALID_JSON", "Malformed JSON request body.");
  }

  return next();
});

// 4. Zero-write session header validation (seeding & D1 charging happen inside route handlers)
async function parseSessionMiddleware(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: () => Promise<void>,
): Promise<Response | void> {
  const rawSession = c.req.header("X-Session-Id");
  const sessionId = rawSession ? rawSession.trim() : "public-demo";

  if (!SESSION_ID_RE.test(sessionId)) {
    return errorJson(
      c,
      400,
      "INVALID_SESSION_ID",
      "X-Session-Id must be 1-64 characters using only letters, digits, underscores, or hyphens.",
    );
  }

  if (!rawSession) {
    c.header("X-Sandbox-Hint", "Pass X-Session-Id header for an isolated sandbox session");
  }
  c.header("X-Session-Id", sessionId);
  c.set("sessionId", sessionId);
  return next();
}

async function chargeAndEnsureSession(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  baseCost: number,
  opts?: { prefetchedCounts?: ApiSessionRowCounts; applySlowAndFlaky?: boolean },
): Promise<Response | null> {
  const sessionId = c.get("sessionId");
  const counts = opts?.prefetchedCounts ?? (await getSessionRowCounts(c.env.DB, sessionId));
  const needsSeed = !counts.exists || counts.expired;

  if (needsSeed) {
    const limited = await checkHeavyLimit(c);
    if (limited) return limited;
  }

  let extraCost = 0;
  if (!counts.exists) {
    extraCost = ROW_COST.sessionSeed;
  } else if (counts.expired) {
    extraCost = calcSessionClearRows(counts) + ROW_COST.sessionSeed;
  }

  const bugMode = c.get("bugMode");
  const isFlakyTaskRoute =
    Boolean(opts?.applySlowAndFlaky) &&
    bugMode === "flaky-503" &&
    c.req.path.startsWith("/api/v1/tasks");
  if (isFlakyTaskRoute) {
    extraCost += ROW_COST.flakeBump;
  }

  const cfg = getBudgetConfig(c.env);
  const budget = await chargeRequest(c.env.DB, cfg, baseCost + extraCost);
  if (!budget.allowed) {
    const limit = budget.reason === "requests" ? cfg.requestLimit : cfg.rowLimit;
    return dailyLimitResponse(c, limit, budget.reason);
  }

  if (needsSeed) {
    await ensureSessionSeeded(c.env.DB, sessionId, getTtlHours(c.env));
  }

  if (opts?.applySlowAndFlaky) {
    if (bugMode === "slow-response") {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    if (isFlakyTaskRoute) {
      const attempt = await nextFlakeCount(c.env.DB, sessionId);
      if (attempt % 2 === 1) {
        return errorJson(
          c,
          503,
          "UPSTREAM_FLAKY",
          `Simulated transient failure (attempt ${attempt}). Retry succeeds on even attempts.`,
          { attempt },
        );
      }
    }
  }

  return null;
}

// 5. Bearer JWT auth middleware
async function requireAuth(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: () => Promise<void>,
): Promise<Response | void> {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return errorJson(c, 401, "UNAUTHORIZED", "Missing or malformed Bearer token.");
  }

  const token = authHeader.slice("Bearer ".length).trim();
  const user = await verifyToken(token, getSigningSecret(c.env));
  if (!user) {
    return errorJson(c, 401, "INVALID_TOKEN", "Access token is invalid or expired.");
  }

  c.set("user", user);
  return next();
}

// Public utility routes
app.get("/", (c) => {
  return c.json({
    service: "TaskFlow API Testing Sandbox",
    version: "1.0.0",
    docs: "/docs",
    openapi: "/openapi.json",
    health: "/health",
    tip: "Pass X-Session-Id to isolate your state, and X-Bug-Mode (bola-bypass | schema-drift | flaky-503 | slow-response | daily-limit-429) for fault-injection labs.",
    demoAccounts: [
      { email: "alice@acme.test", role: "member", tenantId: "acme" },
      { email: "admin@acme.test", role: "admin", tenantId: "acme" },
      { email: "bob@globex.test", role: "member", tenantId: "globex" },
    ],
  });
});

app.get("/health", (c) => {
  return c.json({
    status: "ok",
    service: "api-testing-sandbox",
    environment: c.env.SANDBOX_ENV,
    timestamp: new Date().toISOString(),
  });
});

app.get("/openapi.json", (c) => {
  const origin = new URL(c.req.url).origin;
  return c.json(buildOpenApiSpec(origin));
});

app.get("/docs", (c) => {
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data: https:; font-src 'self' data: https://cdn.jsdelivr.net https://fonts.scalar.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
  );
  return c.html(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>TaskFlow API Testing Sandbox — Docs</title>
  </head>
  <body>
    <script id="api-reference" data-url="/openapi.json"></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.88.0/dist/browser/standalone.min.js" integrity="sha384-EqxZbpc6fWzLoOtNJjm24j61zNQ6Rx5036TDFn84mI+ScgpUOYBghjuYMGddOviy" crossorigin="anonymous"></script>
  </body>
</html>`);
});

// Auth routes
app.post("/api/v1/auth/login", async (c) => {
  const limited = await checkHeavyLimit(c);
  if (limited) return limited;

  const body = c.get("parsedBody") ?? {};
  const email = body.email;
  const password = body.password;

  if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
    return errorJson(
      c,
      400,
      "VALIDATION_ERROR",
      "Both email and password strings are required.",
    );
  }
  if (email.length > 120 || password.length > 128) {
    return errorJson(
      c,
      400,
      "VALIDATION_ERROR",
      "email must be <= 120 characters and password <= 128 characters.",
    );
  }

  const user = await authenticateDemoUser(email, password);
  if (!user) {
    return errorJson(c, 401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const { token, expiresIn } = await signToken(user, getSigningSecret(c.env));
  return c.json({
    accessToken: token,
    tokenType: "Bearer",
    expiresIn,
    user,
  });
});

app.get("/api/v1/auth/me", requireAuth, (c) => {
  return c.json({ user: c.get("user") });
});

// Session-isolated sandbox reset
app.post("/api/v1/sandbox/reset", parseSessionMiddleware, async (c) => {
  const limited = await checkHeavyLimit(c);
  if (limited) return limited;

  const sessionId = c.get("sessionId");
  const cfg = getBudgetConfig(c.env);
  const counts = await getSessionRowCounts(c.env.DB, sessionId);
  const budget = await chargeRequest(c.env.DB, cfg, calcSessionResetRows(counts));
  if (!budget.allowed) {
    const limit = budget.reason === "requests" ? cfg.requestLimit : cfg.rowLimit;
    return dailyLimitResponse(c, limit, budget.reason);
  }

  await resetSession(c.env.DB, sessionId, getTtlHours(c.env));
  return c.json({
    status: "reset",
    sessionId,
    message: "Sandbox session reset and starter fixtures restored.",
  });
});

// Validation helper for task writes
function validateTaskFields(
  body: Record<string, unknown>,
  requireAll: boolean,
):
  | {
      ok: true;
      data: {
        title?: string;
        description?: string;
        status?: TaskStatus;
        priority?: TaskPriority;
        dueDate?: string | null;
      };
    }
  | { ok: false; message: string; details: Record<string, unknown> } {
  const errors: Record<string, string> = {};
  const data: {
    title?: string;
    description?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    dueDate?: string | null;
  } = {};

  if (requireAll || "title" in body) {
    if (typeof body.title !== "string" || body.title.trim().length < 3 || body.title.trim().length > 120) {
      errors.title = "title must be a string between 3 and 120 characters.";
    } else {
      data.title = body.title.trim();
    }
  }

  if (requireAll || "description" in body) {
    if (typeof body.description !== "string" || body.description.length > 500) {
      errors.description = "description must be a string up to 500 characters.";
    } else {
      data.description = body.description;
    }
  }

  if (requireAll || "status" in body) {
    if (typeof body.status !== "string" || !VALID_STATUSES.has(body.status as TaskStatus)) {
      errors.status = "status must be one of: todo, in_progress, done.";
    } else {
      data.status = body.status as TaskStatus;
    }
  }

  if (requireAll || "priority" in body) {
    if (typeof body.priority !== "string" || !VALID_PRIORITIES.has(body.priority as TaskPriority)) {
      errors.priority = "priority must be one of: low, medium, high.";
    } else {
      data.priority = body.priority as TaskPriority;
    }
  }

  if (requireAll || "dueDate" in body) {
    if (body.dueDate === null) {
      data.dueDate = null;
    } else if (typeof body.dueDate !== "string" || !DATE_RE.test(body.dueDate)) {
      errors.dueDate = "dueDate must be null or YYYY-MM-DD.";
    } else {
      data.dueDate = body.dueDate;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, message: "Task payload validation failed.", details: errors };
  }
  return { ok: true, data };
}

// Protected + session-isolated Task CRUD routes (auth runs first so unauth calls write 0 D1 rows)
app.use("/api/v1/tasks*", requireAuth, parseSessionMiddleware);
app.use("/api/v1/admin*", requireAuth, parseSessionMiddleware);

app.get("/api/v1/tasks", async (c) => {
  const user = c.get("user")!;
  const sessionId = c.get("sessionId");
  const bugMode = c.get("bugMode");

  const statusParam = c.req.query("status");
  const priorityParam = c.req.query("priority");
  const qParam = c.req.query("q");
  const pageRaw = c.req.query("page") ?? "1";
  const limitRaw = c.req.query("limit") ?? "20";

  if (statusParam && !VALID_STATUSES.has(statusParam as TaskStatus)) {
    return errorJson(c, 400, "VALIDATION_ERROR", "Invalid status filter.");
  }
  if (priorityParam && !VALID_PRIORITIES.has(priorityParam as TaskPriority)) {
    return errorJson(c, 400, "VALIDATION_ERROR", "Invalid priority filter.");
  }

  const page = Number.parseInt(pageRaw, 10);
  const limit = Number.parseInt(limitRaw, 10);
  if (!Number.isFinite(page) || page < 1 || page > 100 || !Number.isFinite(limit) || limit < 1 || limit > 50) {
    return errorJson(
      c,
      400,
      "VALIDATION_ERROR",
      "page must be between 1 and 100 and limit must be between 1 and 50.",
    );
  }

  const denied = await chargeAndEnsureSession(c, ROW_COST.readOnly, { applySlowAndFlaky: true });
  if (denied) return denied;

  const { items, total } = await listTasks(c.env.DB, {
    sessionId,
    tenantId: user.tenantId,
    status: statusParam as TaskStatus | undefined,
    priority: priorityParam as TaskPriority | undefined,
    q: qParam?.trim().slice(0, 100) || undefined,
    page,
    limit,
  });

  if (bugMode === "schema-drift") {
    const driftedItems = items.map(({ priority, ...rest }) => ({
      ...rest,
      urgency: priority,
    }));
    return c.json({
      items: driftedItems,
      pagination: { page, limit, total: String(total) },
    });
  }

  return c.json({
    items,
    pagination: { page, limit, total },
  });
});

app.post("/api/v1/tasks", async (c) => {
  const user = c.get("user")!;
  const sessionId = c.get("sessionId");
  const body = c.get("parsedBody") ?? {};
  const idemKey = c.req.header("Idempotency-Key")?.trim();

  if (idemKey && idemKey.length > 128) {
    return errorJson(c, 400, "VALIDATION_ERROR", "Idempotency-Key max length is 128.");
  }

  const counts = await getSessionRowCounts(c.env.DB, sessionId);
  if (idemKey && counts.exists && !counts.expired) {
    const cached = await getIdempotencyRecord(c.env.DB, sessionId, user.tenantId, idemKey);
    if (cached) {
      const denied = await chargeAndEnsureSession(c, ROW_COST.readOnly, {
        prefetchedCounts: counts,
        applySlowAndFlaky: true,
      });
      if (denied) return denied;

      const parsed = JSON.parse(cached.responseBody) as { task?: { id?: string } };
      if (parsed.task?.id) {
        c.header("Location", `/api/v1/tasks/${parsed.task.id}`);
      }
      return c.json(parsed, cached.statusCode as 201);
    }
  }

  const validated = validateTaskFields(
    {
      description: "",
      status: "todo",
      priority: "medium",
      dueDate: null,
      ...body,
    },
    true,
  );
  if (!validated.ok) {
    return errorJson(c, 400, "VALIDATION_ERROR", validated.message, validated.details);
  }

  if (counts.exists && !counts.expired && counts.tasks >= MAX_TASKS_PER_SESSION) {
    return errorJson(
      c,
      400,
      "SESSION_LIMIT_REACHED",
      `Maximum ${MAX_TASKS_PER_SESSION} tasks per session reached. Call POST /api/v1/sandbox/reset to continue.`,
    );
  }
  if (idemKey && counts.exists && !counts.expired && counts.idempotencyKeys >= MAX_IDEMPOTENCY_KEYS_PER_SESSION) {
    return errorJson(
      c,
      400,
      "SESSION_LIMIT_REACHED",
      `Maximum ${MAX_IDEMPOTENCY_KEYS_PER_SESSION} idempotency keys per session reached. Call POST /api/v1/sandbox/reset to continue.`,
    );
  }

  const baseCost = idemKey ? ROW_COST.taskInsertWithIdem : ROW_COST.taskInsert;
  const denied = await chargeAndEnsureSession(c, baseCost, {
    prefetchedCounts: counts,
    applySlowAndFlaky: true,
  });
  if (denied) return denied;

  const task = await createTask(c.env.DB, {
    sessionId,
    tenantId: user.tenantId,
    createdBy: user.sub,
    title: validated.data.title!,
    description: validated.data.description ?? "",
    status: validated.data.status ?? "todo",
    priority: validated.data.priority ?? "medium",
    dueDate: validated.data.dueDate ?? null,
  });

  const payload = { task };
  if (idemKey) {
    await saveIdempotencyRecord(
      c.env.DB,
      sessionId,
      user.tenantId,
      idemKey,
      201,
      JSON.stringify(payload),
    );
  }

  c.header("Location", `/api/v1/tasks/${task.id}`);
  return c.json(payload, 201);
});

app.get("/api/v1/tasks/:id", async (c) => {
  const user = c.get("user")!;
  const sessionId = c.get("sessionId");
  const bugMode = c.get("bugMode");

  const denied = await chargeAndEnsureSession(c, ROW_COST.readOnly, { applySlowAndFlaky: true });
  if (denied) return denied;

  const task = await getTaskById(c.env.DB, sessionId, c.req.param("id"));

  if (!task) {
    return errorJson(c, 404, "TASK_NOT_FOUND", "Task not found.");
  }

  if (bugMode !== "bola-bypass" && task.tenantId !== user.tenantId) {
    return errorJson(c, 403, "FORBIDDEN", "You do not have access to this tenant's task.");
  }

  return c.json({ task });
});

app.put("/api/v1/tasks/:id", async (c) => {
  const user = c.get("user")!;
  const sessionId = c.get("sessionId");
  const bugMode = c.get("bugMode");

  const body = c.get("parsedBody") ?? {};
  const validated = validateTaskFields(body, true);
  if (!validated.ok) {
    return errorJson(c, 400, "VALIDATION_ERROR", validated.message, validated.details);
  }

  const denied = await chargeAndEnsureSession(c, ROW_COST.taskUpdate, { applySlowAndFlaky: true });
  if (denied) return denied;

  const existing = await getTaskById(c.env.DB, sessionId, c.req.param("id"));

  if (!existing) {
    return errorJson(c, 404, "TASK_NOT_FOUND", "Task not found.");
  }
  if (bugMode !== "bola-bypass" && existing.tenantId !== user.tenantId) {
    return errorJson(c, 403, "FORBIDDEN", "You do not have access to this tenant's task.");
  }

  const updated = await updateTask(c.env.DB, sessionId, existing.id, {
    title: validated.data.title!,
    description: validated.data.description!,
    status: validated.data.status!,
    priority: validated.data.priority!,
    dueDate: validated.data.dueDate ?? null,
  });

  return c.json({ task: updated });
});

app.patch("/api/v1/tasks/:id", async (c) => {
  const user = c.get("user")!;
  const sessionId = c.get("sessionId");
  const bugMode = c.get("bugMode");

  const body = c.get("parsedBody") ?? {};
  if (Object.keys(body).length === 0) {
    return errorJson(c, 400, "VALIDATION_ERROR", "PATCH body must include at least one field.");
  }

  const validated = validateTaskFields(body, false);
  if (!validated.ok) {
    return errorJson(c, 400, "VALIDATION_ERROR", validated.message, validated.details);
  }
  if (Object.keys(validated.data).length === 0) {
    return errorJson(
      c,
      400,
      "VALIDATION_ERROR",
      "PATCH body must include at least one valid task field (title, description, status, priority, dueDate).",
    );
  }

  const denied = await chargeAndEnsureSession(c, ROW_COST.taskUpdate, { applySlowAndFlaky: true });
  if (denied) return denied;

  const existing = await getTaskById(c.env.DB, sessionId, c.req.param("id"));

  if (!existing) {
    return errorJson(c, 404, "TASK_NOT_FOUND", "Task not found.");
  }
  if (bugMode !== "bola-bypass" && existing.tenantId !== user.tenantId) {
    return errorJson(c, 403, "FORBIDDEN", "You do not have access to this tenant's task.");
  }

  if (existing.status === "done" && validated.data.status === "in_progress") {
    return errorJson(
      c,
      422,
      "INVALID_STATE_TRANSITION",
      "Cannot transition a done task directly to in_progress; reopen to todo first.",
    );
  }

  const updated = await updateTask(c.env.DB, sessionId, existing.id, {
    title: validated.data.title ?? existing.title,
    description: validated.data.description ?? existing.description,
    status: validated.data.status ?? existing.status,
    priority: validated.data.priority ?? existing.priority,
    dueDate: "dueDate" in validated.data ? (validated.data.dueDate ?? null) : existing.dueDate,
  });

  return c.json({ task: updated });
});

app.delete("/api/v1/tasks/:id", async (c) => {
  const user = c.get("user")!;
  const sessionId = c.get("sessionId");
  const bugMode = c.get("bugMode");

  const denied = await chargeAndEnsureSession(c, ROW_COST.taskDelete, { applySlowAndFlaky: true });
  if (denied) return denied;

  const existing = await getTaskById(c.env.DB, sessionId, c.req.param("id"));

  if (!existing) {
    return errorJson(c, 404, "TASK_NOT_FOUND", "Task not found.");
  }
  if (bugMode !== "bola-bypass" && existing.tenantId !== user.tenantId) {
    return errorJson(c, 403, "FORBIDDEN", "You do not have access to this tenant's task.");
  }

  await deleteTask(c.env.DB, sessionId, existing.id);
  return c.body(null, 204);
});

// Role-restricted admin route (BFLA practice)
app.get("/api/v1/admin/stats", async (c) => {
  const user = c.get("user")!;
  if (user.role !== "admin") {
    return errorJson(c, 403, "ADMIN_REQUIRED", "Admin role is required to view tenant stats.");
  }

  const denied = await chargeAndEnsureSession(c, ROW_COST.readOnly);
  if (denied) return denied;

  const stats = await getTenantStats(c.env.DB, c.get("sessionId"), user.tenantId);
  return c.json(stats);
});

app.onError((err, c) => {
  console.error(
    JSON.stringify({
      message: "unhandled sandbox error",
      path: c.req.path,
      error: err instanceof Error ? err.message : String(err),
    }),
  );
  return errorJson(c, 500, "INTERNAL_ERROR", "An unexpected sandbox error occurred.");
});

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    const cfg = getBudgetConfig(env);
    const currentUtcDay = new Date().toISOString().slice(0, 10);
    const purgedSessions = await purgeExpiredSessions(env.DB, cfg);
    const purgedDailyRows = await purgeOldDailyBudgets(env.DB, cfg, currentUtcDay);
    console.log(
      JSON.stringify({ message: "purged expired sandbox state", purgedSessions, purgedDailyRows }),
    );
  },
} satisfies ExportedHandler<Env>;
