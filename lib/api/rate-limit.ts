import { NextResponse } from 'next/server'
import { apiError } from './error'

interface RateLimitEntry {
  count: number
  resetAt: number
}

export interface RateLimitPolicy {
  /** Stable route template, for example `/api/github/commit/[sha]`. */
  bucket: string
  limit?: number
  windowMs?: number
  /** Cost charged for this request. Defaults to one unit. */
  cost?: number
}

interface RateLimitResult {
  allowed: boolean
  remaining: number
  resetAt: number
}

const DEFAULT_LIMIT = 60
const DEFAULT_WINDOW_MS = 60_000

/**
 * In-memory rate limit store, keyed by route-template bucket and client identity.
 *
 * NOTE: In serverless environments (e.g. Vercel), this state resets on cold
 * starts. This provides best-effort protection, not a hard guarantee.
 */
const store = new Map<string, RateLimitEntry>()

/** Which window each admitted request was charged to, per bucket, as its `resetAt`. */
const chargedWindows = new WeakMap<Request, Map<string, number>>()

const CLEANUP_INTERVAL_MS = 60_000
let lastCleanup = Date.now()

function cleanupExpiredEntries(): void {
  const now = Date.now()
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return
  lastCleanup = now

  for (const [key, entry] of store) {
    if (entry.resetAt <= now) {
      store.delete(key)
    }
  }
}

/**
 * Check whether the given IP is within its rate limit window. A rejected request
 * does no work, so it is not charged; otherwise one rejected high-cost request
 * would keep blocking the client after earlier requests are refunded.
 */
export function rateLimit(
  identity: string,
  policy: RateLimitPolicy,
): RateLimitResult {
  const limit = policy.limit ?? DEFAULT_LIMIT
  const windowMs = policy.windowMs ?? DEFAULT_WINDOW_MS
  const now = Date.now()
  const key = JSON.stringify([policy.bucket, identity])

  cleanupExpiredEntries()

  let entry = store.get(key)
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs }
    store.set(key, entry)
  }

  const cost = Math.max(1, policy.cost ?? 1)
  const allowed = entry.count + cost <= limit
  if (allowed) entry.count += cost

  return { allowed, remaining: Math.max(0, limit - entry.count), resetAt: entry.resetAt }
}

/**
 * Extract client IP from request headers.
 * Prefers Vercel's unmodified forwarding header. Local development falls back
 * to x-forwarded-for, x-real-ip, then loopback.
 */
export function getClientIp(request: Request): string {
  const vercelForwarded = request.headers.get('x-vercel-forwarded-for')?.trim()
  if (vercelForwarded) return vercelForwarded

  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }

  const realIp = request.headers.get('x-real-ip')
  if (realIp) return realIp.trim()

  return '127.0.0.1'
}

/**
 * Apply rate limiting to a request. Returns a 429 response if the limit is
 * exceeded, or null if the request is allowed.
 */
export function applyRateLimit(
  request: Request,
  policy: RateLimitPolicy,
): NextResponse | null {
  const ip = getClientIp(request)
  const result = rateLimit(ip, policy)

  if (!result.allowed) {
    const retryAfterSec = Math.ceil((result.resetAt - Date.now()) / 1000)
    const response = apiError('RATE_LIMITED', 'Too many requests', 429)
    response.headers.set('Retry-After', String(Math.max(retryAfterSec, 1)))
    response.headers.set('X-RateLimit-Limit', String(policy.limit ?? DEFAULT_LIMIT))
    response.headers.set('X-RateLimit-Remaining', '0')
    response.headers.set('X-RateLimit-Reset', String(result.resetAt))
    return response
  }

  const charged = chargedWindows.get(request) ?? new Map<string, number>()
  chargedWindows.set(request, charged.set(policy.bucket, result.resetAt))
  return null
}

/**
 * Return unused cost for a request admitted at its worst-case cost that
 * finished with less work (for example fewer upstream pages). Refunds only
 * the window that was charged and never below zero.
 */
export function refundRateLimit(request: Request, policy: RateLimitPolicy): void {
  const entry = store.get(JSON.stringify([policy.bucket, getClientIp(request)]))
  if (!entry || chargedWindows.get(request)?.get(policy.bucket) !== entry.resetAt) return
  entry.count = Math.max(0, entry.count - Math.max(0, policy.cost ?? 1))
}

/** Exposed for testing — clears the internal rate limit store. */
export function _resetStore(): void {
  store.clear()
}
