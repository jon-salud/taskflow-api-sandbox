export type UserRole = "member" | "admin";

export interface AuthUser {
  sub: string;
  email: string;
  tenantId: string;
  role: UserRole;
}

interface DemoAccount extends AuthUser {
  password: string;
}

/**
 * Synthetic non-production demo accounts for API testing labs.
 */
export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    sub: "usr_alice",
    email: "alice@acme.test",
    password: "demo-alice-pass",
    tenantId: "acme",
    role: "member",
  },
  {
    sub: "usr_admin",
    email: "admin@acme.test",
    password: "demo-admin-pass",
    tenantId: "acme",
    role: "admin",
  },
  {
    sub: "usr_bob",
    email: "bob@globex.test",
    password: "demo-bob-pass",
    tenantId: "globex",
    role: "member",
  },
];

const TOKEN_TTL_SECONDS = 7200; // 2 hours
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array<ArrayBuffer> | null {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  if (mod === 1) return null;
  const normalized = mod === 0 ? padded : padded + "=".repeat(4 - mod);
  try {
    const binary = atob(normalized);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/**
 * Constant-time equality over fixed-length SHA-256 digests so comparison timing
 * does not leak credential length or prefix characters.
 */
async function timingSafeStringEqual(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

/**
 * Authenticates against the synthetic demo accounts.
 */
export async function authenticateDemoUser(
  email: string,
  password: string,
): Promise<AuthUser | null> {
  if (email.length > 120 || password.length > 128) return null;
  const normalizedEmail = email.trim().toLowerCase();
  let matchedAccount: DemoAccount | null = null;

  for (const account of DEMO_ACCOUNTS) {
    const emailMatches = account.email === normalizedEmail;
    const passMatches = await timingSafeStringEqual(password, account.password);
    if (emailMatches && passMatches) {
      matchedAccount = account;
    }
  }

  if (!matchedAccount) return null;
  return {
    sub: matchedAccount.sub,
    email: matchedAccount.email,
    tenantId: matchedAccount.tenantId,
    role: matchedAccount.role,
  };
}

/**
 * Signs an HS256 JWT using Web Crypto with a 2-hour expiration.
 */
export async function signToken(
  user: AuthUser,
  secret: string,
): Promise<{ token: string; expiresIn: number }> {
  const now = Math.floor(Date.now() / 1000);
  const headerPart = toBase64Url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payloadPart = toBase64Url(
    encoder.encode(
      JSON.stringify({
        sub: user.sub,
        email: user.email,
        tenantId: user.tenantId,
        role: user.role,
        iat: now,
        exp: now + TOKEN_TTL_SECONDS,
      }),
    ),
  );
  const signingInput = `${headerPart}.${payloadPart}`;
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput));
  const sigPart = toBase64Url(new Uint8Array(signature));
  return { token: `${signingInput}.${sigPart}`, expiresIn: TOKEN_TTL_SECONDS };
}

/**
 * Verifies an HS256 JWT signature and expiration using Web Crypto.
 */
export async function verifyToken(token: string, secret: string): Promise<AuthUser | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerPart, payloadPart, sigPart] = parts;
  const headerBytes = fromBase64Url(headerPart);
  const sigBytes = fromBase64Url(sigPart);
  const payloadBytes = fromBase64Url(payloadPart);
  if (!headerBytes || !sigBytes || !payloadBytes) return null;

  try {
    const header = JSON.parse(decoder.decode(headerBytes)) as Record<string, unknown>;
    if (header.alg !== "HS256") return null;
  } catch {
    return null;
  }

  const key = await importHmacKey(secret);
  const validSig = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    encoder.encode(`${headerPart}.${payloadPart}`),
  );
  if (!validSig) return null;

  try {
    const payload = JSON.parse(decoder.decode(payloadBytes)) as Record<string, unknown>;
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      typeof payload.tenantId !== "string" ||
      (payload.role !== "member" && payload.role !== "admin") ||
      typeof payload.exp !== "number" ||
      payload.exp <= now
    ) {
      return null;
    }
    return {
      sub: payload.sub,
      email: payload.email,
      tenantId: payload.tenantId,
      role: payload.role,
    };
  } catch {
    return null;
  }
}
