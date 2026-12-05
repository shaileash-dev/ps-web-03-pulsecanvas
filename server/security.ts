import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export interface SanitizedPresenceMember {
  id: string;
  name: string;
  color: string;
  lang?: string;
}

const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const SAFE_HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const SAFE_LANG_RE = /^[a-zA-Z0-9_-]{2,12}$/;

let cachedServerSecret: string | null = null;

/**
 * Loads or generates the HMAC signing secret used for WebSocket capability tokens.
 * Prefers `PULSECANVAS_TOKEN_SECRET` in production; falls back to an owner-only local file.
 */
export function getTokenSecret(dataDir?: string): string {
  const envSecret = process.env.PULSECANVAS_TOKEN_SECRET?.trim();
  if (envSecret) return envSecret;
  if (cachedServerSecret) return cachedServerSecret;

  if (dataDir) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const secretFile = path.join(dataDir, '.token-secret');
      if (fs.existsSync(secretFile)) {
        const stored = fs.readFileSync(secretFile, 'utf8').trim();
        if (stored.length >= 32) {
          cachedServerSecret = stored;
          return stored;
        }
      }
      const generated = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(secretFile, generated, { mode: 0o600 });
      cachedServerSecret = generated;
      return generated;
    } catch {
      // fall through to ephemeral in-memory secret
    }
  }

  cachedServerSecret = crypto.randomBytes(32).toString('hex');
  return cachedServerSecret;
}

export function setSecurityHeaders(res: http.ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'",
      "worker-src 'self' blob:",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob:",
      "connect-src 'self' ws: wss: https://cdn.jsdelivr.net https://tessdata.projectnaptha.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
    ].join('; ')
  );
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

/**
 * Validates HTTP CORS and WebSocket Upgrade origins against the request host,
 * local dev loopback proxy, and optional `ALLOWED_ORIGINS` allowlist.
 */
export function isOriginAllowed(
  origin: string | undefined,
  hostHeader: string | undefined
): boolean {
  if (!origin) return true; // Non-browser / server-to-server / direct CLI clients

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  const extra = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (extra.includes(parsedOrigin.origin)) {
    return true;
  }

  if (!hostHeader) return false;
  if (parsedOrigin.host.toLowerCase() === hostHeader.toLowerCase()) {
    return true;
  }

  const reqHostname = hostHeader.split(':')[0] || '';
  if (isLoopbackHost(parsedOrigin.hostname) && isLoopbackHost(reqHostname)) {
    return true;
  }

  return false;
}

/**
 * Sliding-window per-client rate limiter to mitigate brute-force and DoS bursts.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly maxRequests: number
  ) {}

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (list.length >= this.maxRequests) {
      const oldest = list[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.set(key, list);
      return { allowed: false, retryAfterSec };
    }

    list.push(now);
    this.hits.set(key, list);

    if (this.hits.size > 4000) {
      for (const [k, timestamps] of this.hits.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          this.hits.delete(k);
        }
      }
    }

    return { allowed: true, retryAfterSec: 0 };
  }
}

export function getClientIp(req: http.IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

export class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload too large');
  }
}

export class MalformedJsonError extends Error {
  constructor() {
    super('Malformed JSON request body');
  }
}

/**
 * Reads and parses a JSON HTTP request body while enforcing a strict byte limit.
 */
export async function readJsonBody<T = Record<string, unknown>>(
  req: http.IncomingMessage,
  maxBytes: number
): Promise<T> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > maxBytes) {
      throw new PayloadTooLargeError();
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {} as T;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new MalformedJsonError();
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MalformedJsonError();
  }

  return parsed as T;
}

/**
 * Hashes a room password with a per-room random salt via scrypt.
 * Returns null for empty/open-room passwords.
 */
export function hashRoomPassword(password: string): string | null {
  const trimmed = password.trim();
  if (!trimmed) return null;
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(trimmed, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

/**
 * Verifies a plaintext room password against either salted scrypt hashes or legacy SHA-256 hashes.
 */
export function verifyRoomPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash) return true;
  const trimmed = password.trim();
  if (!trimmed) return false;

  if (storedHash.startsWith('scrypt:')) {
    const [, salt, hex] = storedHash.split(':');
    if (!salt || !hex) return false;
    const candidate = crypto.scryptSync(trimmed, salt, 32);
    const expected = Buffer.from(hex, 'hex');
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
  }

  // Legacy sha256 room metadata compatibility
  const sha = crypto.createHash('sha256').update(trimmed).digest('hex');
  const a = Buffer.from(sha, 'utf8');
  const b = Buffer.from(storedHash, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Issues a signed HMAC-SHA256 room capability token for WebSocket authentication so
 * password hashes never leave the server or appear in WS query strings.
 */
export function issueRoomToken(
  roomKey: string,
  passwordHash: string | null,
  secret: string
): string {
  const exp = Date.now() + TOKEN_TTL_MS;
  const ver = passwordHash
    ? crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 12)
    : 'open';
  const payload = Buffer.from(JSON.stringify({ r: roomKey, v: ver, exp }), 'utf8').toString(
    'base64url'
  );
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyRoomToken(
  token: string,
  expectedRoomKey: string,
  passwordHash: string | null,
  secret: string
): boolean {
  if (!passwordHash) return true;
  if (!token || !token.includes('.')) return false;

  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;

  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      r?: string;
      v?: string;
      exp?: number;
    };
    const expectedVer = crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 12);
    return (
      decoded.r === expectedRoomKey &&
      decoded.v === expectedVer &&
      typeof decoded.exp === 'number' &&
      decoded.exp > Date.now()
    );
  } catch {
    return false;
  }
}

export function sanitizeRoomName(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned || 'default-studio';
}

/**
 * Safely resolves an untrusted relative path inside a base directory, rejecting null bytes
 * and directory traversal segments (`..`).
 */
export function resolveSafePath(baseDir: string, untrustedPath: string): string | null {
  if (untrustedPath.includes('\0')) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(untrustedPath);
  } catch {
    return null;
  }

  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const trimmed = decoded.replace(/^\/+/, '');
  const baseResolved = path.resolve(baseDir);
  const candidate = path.resolve(baseResolved, trimmed);
  const rel = path.relative(baseResolved, candidate);

  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return candidate;
}

export function sanitizePresenceMember(raw: unknown): SanitizedPresenceMember | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.name !== 'string') return null;

  const id = obj.id.trim().slice(0, 64);
  const name = obj.name.trim().slice(0, 32) || 'Anonymous';
  if (!id) return null;

  const color =
    typeof obj.color === 'string' && SAFE_HEX_COLOR_RE.test(obj.color.trim())
      ? obj.color.trim()
      : '#38BDF8';

  const lang =
    typeof obj.lang === 'string' && SAFE_LANG_RE.test(obj.lang.trim())
      ? obj.lang.trim()
      : undefined;

  return { id, name, color, ...(lang ? { lang } : {}) };
}
