import { isIP } from "node:net";

const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const MAX_BUCKETS = 20_000;
const buckets = new Map<string, { failures: number; resetAt: number; blockedUntil: number }>();
let lastPruneAt = 0;

function clientIp(request: Request): string {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && isIP(realIp)) return realIp;

  const forwardedIp = request.headers.get("x-forwarded-for")?.split(",").pop()?.trim();
  if (forwardedIp && isIP(forwardedIp)) return forwardedIp;

  return "unknown";
}

function bucketKeys(request: Request, username: string): string[] {
  return [`ip:${clientIp(request)}`, `username:${username.trim().toLocaleLowerCase("en-US")}`];
}

function prune(now: number): void {
  if (now - lastPruneAt < 60_000 && buckets.size < MAX_BUCKETS) return;
  lastPruneAt = now;
  for (const [key, bucket] of buckets) {
    if (bucket.blockedUntil <= now && bucket.resetAt <= now) buckets.delete(key);
  }
  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next();
    if (oldest.done) break;
    buckets.delete(oldest.value);
  }
}

function getBucket(key: string, now: number) {
  const current = buckets.get(key);
  if (!current || (current.blockedUntil <= now && current.resetAt <= now)) return undefined;
  buckets.delete(key);
  buckets.set(key, current);
  return current;
}

export function loginRetryAfter(request: Request, username: string, now = Date.now()): number {
  prune(now);
  const blockedUntil = Math.max(...bucketKeys(request, username)
    .map((key) => getBucket(key, now)?.blockedUntil ?? 0));
  return Math.max(0, Math.ceil((blockedUntil - now) / 1000));
}

export function recordLoginFailure(request: Request, username: string, now = Date.now()): number {
  prune(now);
  let blockedUntil = 0;
  for (const key of bucketKeys(request, username)) {
    const current = getBucket(key, now);
    const bucket = current && current.resetAt > now
      ? current
      : { failures: 0, resetAt: now + WINDOW_MS, blockedUntil: 0 };
    bucket.failures += 1;
    if (bucket.failures >= MAX_FAILURES) bucket.blockedUntil = now + BLOCK_MS;
    buckets.delete(key);
    buckets.set(key, bucket);
    blockedUntil = Math.max(blockedUntil, bucket.blockedUntil);
  }
  prune(now);
  return Math.max(0, Math.ceil((blockedUntil - now) / 1000));
}

export function clearLoginFailures(request: Request, username: string): void {
  buckets.delete(`username:${username.trim().toLocaleLowerCase("en-US")}`);
}
