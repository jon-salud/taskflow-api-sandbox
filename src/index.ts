import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { authenticateDemoUser, signToken, verifyToken, type AuthUser } from "./auth";
import {
  createTask,
  deleteTask,
  ensureSessionSeeded,
  getIdempotencyRecord,
  getTaskById,
  getTenantStats,
  listTasks,
  nextFlakeCount,
  incrementDailyUsage,
  purgeExpiredSessions,
  purgeOldDailyUsage,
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

function getDailyRequestLimit(env: Env): number {
  const parsed = Number.parseInt(env.DAILY_REQUEST_LIMIT, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 85000;
}

function dailyLimitResponse(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  limit: number,
): Response {
  const now = new Date();
  const nextUtcMidnight = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
  );
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((nextUtcMidnight.getTime() - now.getTime()) / 1000),
  );
  const resetsAt = nextUtcMidnight.toISOString();

  c.header("Retry-After", String(retryAfterSeconds));
  c.header("X-Daily-Quota-Limit", String(limit));
  c.header("X-Daily-Quota-Reset", resetsAt);

  return errorJson(
    c,
    429,
    "DAILY_SANDBOX_LIMIT_REACHED",
    "Today's free public sandbox quota has been reached. It resets at 00:00 UTC — or run the Local Twin / GitHub Codespace with zero limits.",
    {
      limit,
      resetsAt,
      localTwinRepo: c.env.LOCAL_TWIN_REPO_URL,
    },
  );
}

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

// 2b. Soft daily-limit guard on /api/* (keeps /, /health, /docs, /openapi.json always reachable)
app.use("/api/*", async (c, next) => {
  const limit = getDailyRequestLimit(c.env);
  if (c.get("bugMode") === "daily-limit-429") {
    return dailyLimitResponse(c, limit);
  }
  if (limit > 0) {
    const utcDay = new Date().toISOString().slice(0, 10);
    const count = await incrementDailyUsage(c.env.DB, utcDay);
    if (count > limit) {
      return dailyLimitResponse(c, limit);
    }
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

// 4. Session isolation middleware for /api/v1/tasks*, /api/v1/admin*, and /api/v1/sandbox*
async function requireSession(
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

  await ensureSessionSeeded(c.env.DB, sessionId, getTtlHours(c.env));

  const bugMode = c.get("bugMode");
  if (bugMode === "slow-response") {
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }

  if (bugMode === "flaky-503" && c.req.path.startsWith("/api/v1/tasks")) {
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

  return next();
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
  return c.html(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>TaskFlow API Testing Sandbox — Docs</title>
  </head>
  <body>
    <script id="api-reference" data-url="/openapi.json"></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
  </body>
</html>`);
});

// Auth routes
app.post("/api/v1/auth/login", async (c) => {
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
app.post("/api/v1/sandbox/reset", requireSession, async (c) => {
  const sessionId = c.get("sessionId");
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

// Protected + session-isolated Task CRUD routes
app.use("/api/v1/tasks*", requireSession, requireAuth);
app.use("/api/v1/admin*", requireSession, requireAuth);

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
  if (!Number.isFinite(page) || page < 1 || !Number.isFinite(limit) || limit < 1 || limit > 50) {
    return errorJson(
      c,
      400,
      "VALIDATION_ERROR",
      "page must be >= 1 and limit must be between 1 and 50.",
    );
  }

  const { items, total } = await listTasks(c.env.DB, {
    sessionId,
    tenantId: user.tenantId,
    status: statusParam as TaskStatus | undefined,
    priority: priorityParam as TaskPriority | undefined,
    q: qParam?.trim() || undefined,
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

  if (idemKey) {
    if (idemKey.length > 128) {
      return errorJson(c, 400, "VALIDATION_ERROR", "Idempotency-Key max length is 128.");
    }
    const cached = await getIdempotencyRecord(c.env.DB, sessionId, user.tenantId, idemKey);
    if (cached) {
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
  const existing = await getTaskById(c.env.DB, sessionId, c.req.param("id"));

  if (!existing) {
    return errorJson(c, 404, "TASK_NOT_FOUND", "Task not found.");
  }
  if (bugMode !== "bola-bypass" && existing.tenantId !== user.tenantId) {
    return errorJson(c, 403, "FORBIDDEN", "You do not have access to this tenant's task.");
  }

  const body = c.get("parsedBody") ?? {};
  const validated = validateTaskFields(body, true);
  if (!validated.ok) {
    return errorJson(c, 400, "VALIDATION_ERROR", validated.message, validated.details);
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
  const existing = await getTaskById(c.env.DB, sessionId, c.req.param("id"));

  if (!existing) {
    return errorJson(c, 404, "TASK_NOT_FOUND", "Task not found.");
  }
  if (bugMode !== "bola-bypass" && existing.tenantId !== user.tenantId) {
    return errorJson(c, 403, "FORBIDDEN", "You do not have access to this tenant's task.");
  }

  const body = c.get("parsedBody") ?? {};
  if (Object.keys(body).length === 0) {
    return errorJson(c, 400, "VALIDATION_ERROR", "PATCH body must include at least one field.");
  }

  const validated = validateTaskFields(body, false);
  if (!validated.ok) {
    return errorJson(c, 400, "VALIDATION_ERROR", validated.message, validated.details);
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
    const currentUtcDay = new Date().toISOString().slice(0, 10);
    const [purgedSessions, purgedDailyRows] = await Promise.all([
      purgeExpiredSessions(env.DB),
      purgeOldDailyUsage(env.DB, currentUtcDay),
    ]);
    console.log(
      JSON.stringify({ message: "purged expired sandbox state", purgedSessions, purgedDailyRows }),
    );
  },
} satisfies ExportedHandler<Env>;
