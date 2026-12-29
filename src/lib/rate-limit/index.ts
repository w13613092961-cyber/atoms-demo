import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { hashSecretValue } from "@/lib/auth/session";

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getTrustedClientIpHash(req: NextRequest): string {
  // In production (Cloudflare Tunnel / Vercel / Tailscale Funnel / reverse proxy), prefer trusted edge headers.
  const xffParts = req.headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const trustedProxyXff =
    process.env.TRUST_PROXY_X_FORWARDED_FOR === "true"
      ? xffParts?.[xffParts.length - 1]
      : undefined;

  const ip =
    req.headers.get("cf-connecting-ip")?.trim() ||
    req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    trustedProxyXff ||
    (process.env.NODE_ENV !== "production" ? xffParts?.[0] : undefined) ||
    "unknown-ip";

  return hashSecretValue(`ip:${ip}`);
}

interface BucketCheck {
  scope: string;
  subjectHash: string;
  windowSeconds: number;
  limit: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds?: number;
  scope?: string;
}

function getAlignedWindowStart(nowMs: number, windowSeconds: number): {
  windowStart: Date;
  retryAfterSeconds: number;
} {
  const windowMs = windowSeconds * 1000;
  const startMs = Math.floor(nowMs / windowMs) * windowMs;
  const endMs = startMs + windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((endMs - nowMs) / 1000));
  return { windowStart: new Date(startMs), retryAfterSeconds };
}

/**
 * Atomically checks and increments multiple fixed-window buckets in a single PostgreSQL transaction.
 * If any bucket exceeds its limit, the entire transaction rolls back (no partial deduction).
 */
async function consumeBucketsAtomic(checks: BucketCheck[]): Promise<RateLimitResult> {
  const db = await getDb();
  const nowMs = Date.now();

  class QuotaExceededError extends Error {
    constructor(
      public readonly scope: string,
      public readonly retryAfterSeconds: number
    ) {
      super(`Rate limit exceeded for ${scope}`);
    }
  }

  try {
    await db.transaction(async (tx) => {
      for (const check of checks) {
        const { windowStart, retryAfterSeconds } = getAlignedWindowStart(
          nowMs,
          check.windowSeconds
        );
        const windowStartIso = windowStart.toISOString();

        // Single atomic conditional upsert: either inserts (used=1) or increments ONLY if used < limit.
        const result = await tx.execute(sql`
          INSERT INTO rate_limit_buckets (scope, subject_hash, window_start, window_seconds, used)
          VALUES (${check.scope}, ${check.subjectHash}, ${windowStartIso}::timestamptz, ${check.windowSeconds}, 1)
          ON CONFLICT (scope, subject_hash, window_start, window_seconds)
          DO UPDATE SET used = rate_limit_buckets.used + 1
          WHERE rate_limit_buckets.used < ${check.limit}
          RETURNING used
        `);

        const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] }).rows ?? [];
        if (rows.length === 0) {
          throw new QuotaExceededError(check.scope, retryAfterSeconds);
        }
      }
    });

    return { allowed: true };
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      return {
        allowed: false,
        scope: err.scope,
        retryAfterSeconds: err.retryAfterSeconds,
      };
    }
    throw err;
  }
}

export async function consumeGenerationQuota(
  sessionId: string,
  ipHash: string
): Promise<RateLimitResult> {
  const sessionHash = hashSecretValue(`session:${sessionId}`);
  return consumeBucketsAtomic([
    {
      scope: "session_gen",
      subjectHash: sessionHash,
      windowSeconds: 60,
      limit: envInt("SESSION_MINUTE_GENERATION_LIMIT", 4),
    },
    {
      scope: "session_gen",
      subjectHash: sessionHash,
      windowSeconds: 86400,
      limit: envInt("SESSION_DAILY_GENERATION_LIMIT", 30),
    },
    {
      scope: "ip_gen",
      subjectHash: ipHash,
      windowSeconds: 60,
      limit: envInt("IP_MINUTE_GENERATION_LIMIT", 15),
    },
    {
      scope: "ip_gen",
      subjectHash: ipHash,
      windowSeconds: 86400,
      limit: envInt("IP_DAILY_GENERATION_LIMIT", 100),
    },
  ]);
}

export async function consumeGlobalLlmCall(): Promise<RateLimitResult> {
  return consumeBucketsAtomic([
    {
      scope: "global_llm",
      subjectHash: "global",
      windowSeconds: 86400,
      limit: envInt("DAILY_GLOBAL_LLM_CALL_LIMIT", 500),
    },
  ]);
}

export async function consumeDataWriteQuota(sessionId: string): Promise<RateLimitResult> {
  const sessionHash = hashSecretValue(`session:${sessionId}`);
  return consumeBucketsAtomic([
    {
      scope: "session_data",
      subjectHash: sessionHash,
      windowSeconds: 60,
      limit: envInt("SESSION_MINUTE_DATA_WRITE_LIMIT", 60),
    },
  ]);
}
