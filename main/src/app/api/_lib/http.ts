import { NextRequest, NextResponse } from "next/server";

export const SKETCHFAB_UID_PATTERN = /^[a-f0-9]{32}$/i;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 10_000;

interface ErrorResponseOptions {
  code?: string;
  headers?: HeadersInit;
}

interface RateLimitOptions {
  namespace: string;
  limit: number;
  windowMs: number;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitEntries = new Map<string, RateLimitEntry>();
let lastRateLimitPruneAt = 0;

export function jsonError(
  message: string,
  status: number,
  options: ErrorResponseOptions = {},
) {
  return NextResponse.json(
    {
      error: message,
      ...(options.code ? { code: options.code } : {}),
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...options.headers,
      },
    },
  );
}

export function rejectCrossSiteRequest(request: NextRequest) {
  const fetchSite = request.headers.get("Sec-Fetch-Site")?.toLowerCase();
  if (fetchSite === "cross-site") {
    return jsonError("Cross-site requests are not allowed", 403, {
      code: "CROSS_SITE_REQUEST",
    });
  }

  const origin = request.headers.get("Origin");
  if (!origin) return null;

  try {
    if (new URL(origin).origin === request.nextUrl.origin) return null;
  } catch {
    // Invalid origins are rejected below.
  }

  return jsonError("Request origin is not allowed", 403, {
    code: "INVALID_ORIGIN",
  });
}

export function enforceLocalRateLimit(
  request: NextRequest,
  { namespace, limit, windowMs }: RateLimitOptions,
) {
  // Cloudflare supplies this header at the edge. Local/server-to-server calls
  // without a trusted client address are left to platform-level limits.
  const clientIp = request.headers
    .get("CF-Connecting-IP")
    ?.trim()
    .slice(0, 64);
  if (!clientIp) return null;

  const now = Date.now();
  const key = `${namespace}:${clientIp}`;
  const current = rateLimitEntries.get(key);
  const entry =
    !current || current.resetAt <= now
      ? { count: 0, resetAt: now + windowMs }
      : current;

  entry.count += 1;
  rateLimitEntries.set(key, entry);

  if (
    rateLimitEntries.size > 5_000 &&
    now - lastRateLimitPruneAt >= 30_000
  ) {
    lastRateLimitPruneAt = now;
    for (const [candidateKey, candidate] of rateLimitEntries) {
      if (candidate.resetAt <= now) rateLimitEntries.delete(candidateKey);
    }
  }
  while (rateLimitEntries.size > 10_000) {
    const oldestKey = rateLimitEntries.keys().next().value;
    if (typeof oldestKey !== "string") break;
    rateLimitEntries.delete(oldestKey);
  }

  if (entry.count <= limit) return null;

  const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1_000));
  return jsonError("Too many requests", 429, {
    code: "RATE_LIMITED",
    headers: { "Retry-After": retryAfter.toString() },
  });
}

export function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

export function retryAfterHeaders(response: Response): HeadersInit | undefined {
  const retryAfter = response.headers.get("Retry-After");
  return retryAfter ? { "Retry-After": retryAfter } : undefined;
}

export function upstreamErrorStatus(status: number): number {
  if (status === 404) return 404;
  if (status === 429) return 429;
  if (status === 408 || status === 504) return 504;
  return 502;
}
