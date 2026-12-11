import { sanitizeSingleLine } from "./security";

export const ALLOWED_TELEMETRY_COURSES = new Set(["api-testing"]);
const ALLOWED_EVENT_TYPES = new Set(["course_map_view", "slide_view", "check_attempt", "module_complete"]);
const ALLOWED_MODES = new Set(["self", "present"]);
const SESSION_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const MODULE_RE = /^[a-z0-9_-]{1,32}$/;

/** Max events per beacon; the course client batches up to this many. */
export const MAX_TELEMETRY_BATCH = 20;
/** Max age of a queued event when it reaches the Worker (client flushes far sooner). */
const MAX_EVENT_AGE_MS = 10 * 60 * 1000;

export interface TelemetryEvent {
  sessionId: string;
  eventType: string;
  course: string;
  module: string;
  h: number | null;
  v: number | null;
  mode: string | null;
  dwellMs: number | null;
  checkId: string | null;
  passed: boolean | null;
  attempt: number | null;
  ageMs: number;
}

export function boundedInt(val: unknown, min: number, max: number): number | null {
  if (val === undefined || val === null || val === "") return null;
  if (typeof val !== "number" || !Number.isInteger(val)) return null;
  if (val < min || val > max) return null;
  return val;
}

function parseEvent(raw: unknown): TelemetryEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const d = raw as Record<string, unknown>;
  const sessionId = typeof d.session_id === "string" ? d.session_id : "";
  const eventType = typeof d.event_type === "string" ? d.event_type : "";
  const course = typeof d.course === "string" ? d.course : "";
  const moduleId = typeof d.module === "string" ? d.module : "";
  if (
    !SESSION_RE.test(sessionId) ||
    !ALLOWED_EVENT_TYPES.has(eventType) ||
    !ALLOWED_TELEMETRY_COURSES.has(course) ||
    !MODULE_RE.test(moduleId)
  ) {
    return null;
  }
  const passed =
    typeof d.passed === "boolean" ? d.passed : d.passed === 0 || d.passed === 1 ? d.passed === 1 : null;
  return {
    sessionId,
    eventType,
    course,
    module: moduleId,
    h: boundedInt(d.h, 0, 200),
    v: boundedInt(d.v, 0, 200),
    mode: typeof d.mode === "string" && ALLOWED_MODES.has(d.mode) ? d.mode : null,
    dwellMs: boundedInt(d.dwell_ms, 0, 3_600_000),
    checkId: d.check_id ? sanitizeSingleLine(d.check_id, 64) || null : null,
    passed,
    attempt: boundedInt(d.attempt, 1, 100),
    ageMs: boundedInt(d.age_ms, 0, MAX_EVENT_AGE_MS) ?? 0,
  };
}

/**
 * Accepts either a single legacy event object or `{ events: [...] }`.
 * Invalid events are dropped individually so one bad entry cannot discard a batch.
 */
export function parseTelemetryBody(
  body: Record<string, unknown>,
): { ok: true; events: TelemetryEvent[] } | { ok: false; error: string } {
  const rawEvents = Array.isArray(body.events) ? body.events : [body];
  if (rawEvents.length === 0 || rawEvents.length > MAX_TELEMETRY_BATCH) {
    return { ok: false, error: `Send between 1 and ${MAX_TELEMETRY_BATCH} telemetry events per request.` };
  }
  const events = rawEvents.map(parseEvent).filter((e): e is TelemetryEvent => e !== null);
  if (events.length === 0) {
    return { ok: false, error: "Invalid telemetry payload." };
  }
  return { ok: true, events };
}

/** Builds a PostHog /batch/ body. Only allow-listed, non-identifying fields leave the Worker. */
export function toPostHogBatch(apiKey: string, events: TelemetryEvent[], nowMs = Date.now()) {
  return {
    api_key: apiKey,
    batch: events.map((e) => {
      const properties: Record<string, unknown> = {
        course: e.course,
        module: e.module,
        // Anonymous, personless events: no person profiles, no GeoIP (the Worker's IP is not the learner's).
        $process_person_profile: false,
        $geoip_disable: true,
        $lib: "learn-jonsalud-worker",
      };
      if (e.h !== null) properties.h = e.h;
      if (e.v !== null) properties.v = e.v;
      if (e.mode !== null) properties.mode = e.mode;
      if (e.dwellMs !== null) properties.dwell_ms = e.dwellMs;
      if (e.checkId !== null) properties.check_id = e.checkId;
      if (e.passed !== null) properties.passed = e.passed;
      if (e.attempt !== null) properties.attempt = e.attempt;
      return {
        event: e.eventType,
        distinct_id: e.sessionId,
        timestamp: new Date(nowMs - e.ageMs).toISOString(),
        properties,
      };
    }),
  };
}

export async function forwardToPostHog(
  host: string,
  apiKey: string,
  events: TelemetryEvent[],
): Promise<void> {
  const url = `${host.replace(/\/+$/, "")}/batch/`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toPostHogBatch(apiKey, events)),
    });
    if (!res.ok) {
      console.error(JSON.stringify({ level: "warn", msg: "posthog_forward_failed", status: res.status, n: events.length }));
    }
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", msg: "posthog_forward_error", err: String(err), n: events.length }));
  }
}
