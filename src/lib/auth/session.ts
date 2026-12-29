import crypto from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDb, schema } from "@/lib/db";

export const SESSION_COOKIE_NAME = "atoms_session";
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export const NO_STORE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, max-age=0",
};

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim();
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET (>= 16 chars) is required in production.");
  }
  return "atoms-demo-local-dev-session-secret-do-not-use-in-prod";
}

export function hashSecretValue(raw: string): string {
  return crypto.createHmac("sha256", getSessionSecret()).update(raw).digest("hex");
}

export function isHttpsRequest(req: NextRequest): boolean {
  const fwdProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (fwdProto) return fwdProto === "https";
  const cfVisitor = req.headers.get("cf-visitor");
  if (cfVisitor && cfVisitor.includes('"https"')) return true;
  return req.nextUrl.protocol === "https:";
}

export function buildSessionCookieValue(token: string, isSecure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export interface SessionContext {
  sessionId: string;
  isNew: boolean;
  setCookieHeader?: string;
}

export async function getSession(req: NextRequest): Promise<{ sessionId: string } | null> {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token || token.length < 20) return null;

  const db = await getDb();
  const tokenHash = hashSecretValue(token);
  const now = new Date();

  const [row] = await db
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.tokenHash, tokenHash), gt(schema.sessions.expiresAt, now)))
    .limit(1);

  if (!row) return null;
  return { sessionId: row.id };
}

export async function getOrCreateSession(req: NextRequest): Promise<SessionContext> {
  const existing = await getSession(req);
  if (existing) {
    return { sessionId: existing.sessionId, isNew: false };
  }

  const db = await getDb();
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashSecretValue(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);

  const [created] = await db
    .insert(schema.sessions)
    .values({ tokenHash, expiresAt })
    .returning({ id: schema.sessions.id });

  return {
    sessionId: created.id,
    isNew: true,
    setCookieHeader: buildSessionCookieValue(token, isHttpsRequest(req)),
  };
}

export function applySessionHeaders(
  res: NextResponse,
  ctx?: Pick<SessionContext, "setCookieHeader">
): NextResponse {
  res.headers.set("Cache-Control", "no-store, max-age=0");
  if (ctx?.setCookieHeader) {
    res.headers.append("Set-Cookie", ctx.setCookieHeader);
  }
  return res;
}

export function jsonNoStore(
  body: unknown,
  init?: { status?: number; headers?: Record<string, string> },
  sessionCtx?: Pick<SessionContext, "setCookieHeader">
): NextResponse {
  const res = NextResponse.json(body, {
    status: init?.status ?? 200,
    headers: {
      ...NO_STORE_HEADERS,
      ...(init?.headers ?? {}),
    },
  });
  return applySessionHeaders(res, sessionCtx);
}

/**
 * CSRF protection for mutating endpoints: verifies Origin (or Referer fallback) matches Host.
 */
export function assertSameOrigin(req: NextRequest): NextResponse | null {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return null;
  }

  const host =
    req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    req.headers.get("host")?.trim();
  if (!host) return null;

  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        return jsonNoStore(
          { error: "FORBIDDEN_ORIGIN", message: "跨站写请求被拒绝。" },
          { status: 403 }
        );
      }
      return null;
    } catch {
      return jsonNoStore(
        { error: "INVALID_ORIGIN", message: "非法请求来源。" },
        { status: 403 }
      );
    }
  }

  const referer = req.headers.get("referer");
  if (referer) {
    try {
      const refHost = new URL(referer).host;
      if (refHost !== host) {
        return jsonNoStore(
          { error: "FORBIDDEN_ORIGIN", message: "跨站写请求被拒绝。" },
          { status: 403 }
        );
      }
    } catch {
      return jsonNoStore(
        { error: "INVALID_ORIGIN", message: "非法请求来源。" },
        { status: 403 }
      );
    }
  }

  return null;
}

export function isValidUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}
