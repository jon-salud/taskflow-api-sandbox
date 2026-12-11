export type AppEnv = Omit<
  Env,
  | "ENVIRONMENT"
  | "IP_HASH_SALT"
  | "DAILY_REQUEST_LIMIT"
  | "DAILY_D1_WRITE_LIMIT"
  | "DAILY_TELEMETRY_LIMIT"
  | "DAILY_FORM_LIMIT"
  | "POSTHOG_HOST"
  | "TELEMETRY_LIMITER"
  | "FEATURE_WAITLIST_FORM"
  | "FEATURE_WORKSHOP_FORM"
  | "FEATURE_COURSE_FEEDBACK"
> & {
  ENVIRONMENT: string;
  TURNSTILE_SECRET_KEY?: string;
  IP_HASH_SALT?: string;
  LOCAL_TWIN_REPO_URL?: string;
  DAILY_REQUEST_LIMIT?: string;
  DAILY_D1_WRITE_LIMIT?: string;
  DAILY_TELEMETRY_LIMIT?: string;
  DAILY_FORM_LIMIT?: string;
  FEATURE_WAITLIST_FORM?: string;
  FEATURE_WORKSHOP_FORM?: string;
  FEATURE_COURSE_FEEDBACK?: string;
  /** PostHog project API key (phc_...). Unset = telemetry is validated, metered, and dropped. */
  POSTHOG_API_KEY?: string;
  /** PostHog ingestion host, e.g. https://eu.i.posthog.com (or a local mock in dev). */
  POSTHOG_HOST?: string;
  /** Workers Rate Limiting binding (no D1 writes) for per-IP telemetry throttling. */
  TELEMETRY_LIMITER?: RateLimit;
};

export function getClientIp(req: Request): string {
  const cfIp = req.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const xff = req.headers.get("X-Forwarded-For");
  if (xff) return xff.split(",")[0].trim();
  return "127.0.0.1";
}

export function checkOrigin(req: Request, env: AppEnv): boolean {
  const allowed = new Set(
    (env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (allowed.size === 0) return false;

  const origin = req.headers.get("Origin");
  if (origin) return allowed.has(origin);

  const referer = req.headers.get("Referer");
  if (referer) {
    try {
      return allowed.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  return false;
}

export async function readBoundedJson(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: 400 | 413; error: string }> {
  const contentLength = req.headers.get("Content-Length");
  if (contentLength !== null) {
    const parsedLen = Number(contentLength);
    if (!Number.isFinite(parsedLen) || parsedLen > maxBytes) {
      return { ok: false, status: 413, error: `Request body exceeds ${maxBytes} bytes.` };
    }
  }

  let buf: ArrayBuffer;
  try {
    buf = await req.arrayBuffer();
  } catch {
    return { ok: false, status: 400, error: "Could not read request body." };
  }

  if (buf.byteLength > maxBytes) {
    return { ok: false, status: 413, error: `Request body exceeds ${maxBytes} bytes.` };
  }

  const text = new TextDecoder().decode(buf);
  if (!text.trim()) {
    return { ok: false, status: 400, error: "Empty JSON payload." };
  }

  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: "JSON payload must be an object." };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, error: "Malformed JSON payload." };
  }
}

export function isHoneypotFilled(val: unknown): boolean {
  return typeof val === "string" && val.trim().length > 0;
}

export function isCyrillicSeoSpam(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const cyrillicMatches = trimmed.match(/[\u0400-\u04FF]/g) || [];
  if (cyrillicMatches.length > 20 && cyrillicMatches.length / trimmed.length > 0.4) {
    const hasUrls = /https?:\/\/[^\s]+/i.test(trimmed);
    const hasSpamKeywords =
      /(seo|crypto|telegram|bitcoin|casino|казино|продвижение|трафик|раскрутк|заработ|вывод)/i.test(trimmed);
    return hasUrls || hasSpamKeywords;
  }
  return false;
}

export function sanitizeSingleLine(val: unknown, maxLen: number): string {
  if (typeof val !== "string") return "";
  return val
    .replace(/[\r\n\t\x00-\x1F\x7F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function sanitizeMultiline(val: unknown, maxLen: number): string {
  if (typeof val !== "string") return "";
  return val
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLen);
}

export function countUrls(text: string): number {
  const matches = text.match(/https?:\/\/[^\s]+/gi);
  return matches ? matches.length : 0;
}

export function isValidEmail(email: string): boolean {
  if (email.length < 5 || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export async function verifyTurnstile(opts: {
  token: unknown;
  expectedAction: string;
  clientIp: string;
  env: AppEnv;
}): Promise<{ ok: true; bypassed?: boolean } | { ok: false; status: 403 | 503; error: string }> {
  const { token, expectedAction, clientIp, env } = opts;
  const isProd = env.ENVIRONMENT === "production";
  const secret = (env.TURNSTILE_SECRET_KEY || "").trim();

  if (!secret) {
    if (isProd) {
      console.error(JSON.stringify({ level: "error", msg: "TURNSTILE_SECRET_KEY missing in production" }));
      return { ok: false, status: 503, error: "Verification service is temporarily unavailable." };
    }
    return { ok: true, bypassed: true };
  }

  const expectedHostnames = new Set(
    (env.TURNSTILE_HOSTNAMES || "")
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean),
  );

  if (typeof token !== "string" || token.length === 0 || token.length > 2048 || expectedHostnames.size === 0) {
    return { ok: false, status: 403, error: "Bot verification required. Please retry." };
  }

  const body = new URLSearchParams({
    secret,
    response: token,
  });
  if (clientIp && clientIp !== "unknown") {
    body.append("remoteip", clientIp);
  }

  let result: { success?: boolean; action?: string; hostname?: string; "error-codes"?: string[] };
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: body.toString(),
    });
    if (!r.ok) {
      console.error(JSON.stringify({ level: "error", msg: "Turnstile siteverify HTTP error", status: r.status }));
      return { ok: false, status: 503, error: "Verification service temporarily unavailable." };
    }
    result = (await r.json()) as typeof result;
  } catch (err) {
    console.error(JSON.stringify({ level: "error", msg: "Turnstile siteverify failed", err: String(err) }));
    return { ok: false, status: 403, error: "Bot verification failed. Please retry." };
  }

  const allowTestHostname = !isProd && secret.startsWith("1x0000") && result.hostname === "example.com";
  const hostValid = Boolean(result.hostname && (expectedHostnames.has(result.hostname) || allowTestHostname));

  if (!result.success || result.action !== expectedAction || !hostValid) {
    return { ok: false, status: 403, error: "Verification expired or invalid. Please retry." };
  }

  return { ok: true };
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nextMidnightUtcDate(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
}

export function secondsUntilMidnightUtc(): number {
  const diffMs = nextMidnightUtcDate().getTime() - Date.now();
  return Math.max(1, Math.ceil(diffMs / 1000));
}

export function nextMidnightUtcIso(): string {
  return nextMidnightUtcDate().toISOString();
}

export async function hashClientIp(ip: string, env: AppEnv): Promise<string> {
  const salt = env.IP_HASH_SALT || "dev-salt";
  const digest = await sha256Hex(`${todayUtc()}|${salt}|${ip}`);
  return digest.slice(0, 24);
}

export async function checkAndIncrementRateLimit(
  db: D1Database,
  key: string,
  limit: number,
  windowSec: number,
): Promise<{ allowed: boolean; count: number; retryAfterSec: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = nowSec + windowSec;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket_key, count, expires_at)
       VALUES (?1, 1, ?2)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN rate_limits.expires_at <= ?3 THEN 1 ELSE rate_limits.count + 1 END,
         expires_at = CASE WHEN rate_limits.expires_at <= ?3 THEN ?2 ELSE rate_limits.expires_at END
       RETURNING count, expires_at`,
    )
    .bind(key, expiresAt, nowSec)
    .first<{ count: number; expires_at: number }>();

  const count = row?.count ?? 1;
  const retryAfterSec = Math.max(1, (row?.expires_at ?? expiresAt) - nowSec);
  return { allowed: count <= limit, count, retryAfterSec };
}


