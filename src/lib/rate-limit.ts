// ── Best-effort login throttle (defense-in-depth) ───────────────────────────
// Slows credential-stuffing / brute-force against /api/auth/login.
//
// LIMITATION: serverless instances each keep their own memory and reset on cold
// start, so this is best-effort, not a hard guarantee. For production-grade
// limiting across all instances, back this with a shared store (Vercel KV /
// Upstash Redis) — the public API here (loginRateCheck / loginRecordFailure /
// loginRecordSuccess) can be reimplemented against KV without touching callers.

interface Bucket {
  count: number;
  firstAt: number;
  blockedUntil: number;
}

const buckets = new Map<string, Bucket>();

const WINDOW_MS = 15 * 60 * 1000; // rolling window per key
const BLOCK_MS = 15 * 60 * 1000; // lockout once a threshold is crossed
const MAX_PER_USER = 8; // failures for one IP+username before lockout
const MAX_PER_IP = 25; // failures from one IP (any username) before lockout

// Bound memory: drop stale buckets opportunistically.
function sweep(now: number) {
  if (buckets.size < 5000) return;
  for (const [k, b] of buckets) {
    if (b.blockedUntil < now && now - b.firstAt > WINDOW_MS) buckets.delete(k);
  }
}

function peek(key: string, now: number): number {
  const b = buckets.get(key);
  if (!b) return 0;
  if (b.blockedUntil > now) return Math.ceil((b.blockedUntil - now) / 1000);
  return 0;
}

function bump(key: string, max: number, now: number) {
  let b = buckets.get(key);
  if (!b || now - b.firstAt > WINDOW_MS) {
    b = { count: 0, firstAt: now, blockedUntil: 0 };
    buckets.set(key, b);
  }
  b.count += 1;
  if (b.count >= max) b.blockedUntil = now + BLOCK_MS;
}

/** Derive a best-effort client IP from proxy headers (Vercel sets XFF). */
export function getClientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]!.trim();
  return headers.get("x-real-ip") || "unknown";
}

export interface RateState {
  limited: boolean;
  retryAfterSec: number;
}

/** Read-only check (no increment). Call before processing a login attempt. */
export function loginRateCheck(ip: string, username: string): RateState {
  const now = Date.now();
  const userKey = `u:${ip}:${username.trim().toLowerCase()}`;
  const ipKey = `ip:${ip}`;
  const retry = Math.max(peek(userKey, now), peek(ipKey, now));
  return { limited: retry > 0, retryAfterSec: retry };
}

/** Record a failed attempt against both the per-user and per-IP buckets. */
export function loginRecordFailure(ip: string, username: string): void {
  const now = Date.now();
  sweep(now);
  bump(`u:${ip}:${username.trim().toLowerCase()}`, MAX_PER_USER, now);
  bump(`ip:${ip}`, MAX_PER_IP, now);
}

/** Clear the per-user bucket after a successful login. */
export function loginRecordSuccess(ip: string, username: string): void {
  buckets.delete(`u:${ip}:${username.trim().toLowerCase()}`);
}
