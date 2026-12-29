import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getOrCreateSession, jsonNoStore } from "@/lib/auth/session";
import {
  AppDataError,
  getAppDataKey,
  removeAppDataKey,
  setAppDataKey,
} from "@/lib/data/atoms-db";
import { consumeDataWriteQuota } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

async function resolveActiveShareNamespace(req: NextRequest, slug: string) {
  const sessionCtx = await getOrCreateSession(req);
  const db = await getDb();

  const rows = await db
    .select({
      shareId: schema.shares.id,
      revokedAt: schema.shares.revokedAt,
    })
    .from(schema.shares)
    .innerJoin(schema.projects, eq(schema.shares.projectId, schema.projects.id))
    .innerJoin(schema.projectVersions, eq(schema.shares.versionId, schema.projectVersions.id))
    .where(eq(schema.shares.slug, slug))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return {
      error: jsonNoStore(
        { error: "SHARE_NOT_FOUND", message: "分享链接不存在。" },
        { status: 404 },
        sessionCtx
      ),
    };
  }
  if (row.revokedAt) {
    return {
      error: jsonNoStore(
        { error: "SHARE_REVOKED", message: "该分享链接已被作者撤销，无法访问数据。" },
        { status: 410 },
        sessionCtx
      ),
    };
  }

  return {
    sessionCtx,
    namespace: `share:${row.shareId}:${sessionCtx.sessionId}`,
  };
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string; key: string }> }
) {
  const { slug, key } = await context.params;
  const resolved = await resolveActiveShareNamespace(req, slug);
  if ("error" in resolved) return resolved.error;

  try {
    const value = await getAppDataKey(resolved.namespace, key);
    return jsonNoStore({ key, value }, undefined, resolved.sessionCtx);
  } catch (err) {
    if (err instanceof AppDataError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status }, resolved.sessionCtx);
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "读取数据失败。" }, { status: 500 }, resolved.sessionCtx);
  }
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ slug: string; key: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { slug, key } = await context.params;
  const resolved = await resolveActiveShareNamespace(req, slug);
  if ("error" in resolved) return resolved.error;

  const quota = await consumeDataWriteQuota(resolved.sessionCtx.sessionId);
  if (!quota.allowed) {
    return jsonNoStore(
      { error: "RATE_LIMITED", message: "数据写入过于频繁，请稍后再试。" },
      { status: 429, headers: { "Retry-After": String(quota.retryAfterSeconds ?? 60) } },
      resolved.sessionCtx
    );
  }

  let body: { value?: unknown };
  try {
    body = (await req.json()) as { value?: unknown };
  } catch {
    return jsonNoStore({ error: "INVALID_JSON", message: "请求体不是有效 JSON。" }, { status: 400 }, resolved.sessionCtx);
  }

  try {
    await setAppDataKey(resolved.namespace, key, body.value);
    return jsonNoStore({ ok: true }, undefined, resolved.sessionCtx);
  } catch (err) {
    if (err instanceof AppDataError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status }, resolved.sessionCtx);
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "保存数据失败。" }, { status: 500 }, resolved.sessionCtx);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ slug: string; key: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { slug, key } = await context.params;
  const resolved = await resolveActiveShareNamespace(req, slug);
  if ("error" in resolved) return resolved.error;

  try {
    await removeAppDataKey(resolved.namespace, key);
    return jsonNoStore({ ok: true }, undefined, resolved.sessionCtx);
  } catch (err) {
    if (err instanceof AppDataError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status }, resolved.sessionCtx);
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "删除数据失败。" }, { status: 500 }, resolved.sessionCtx);
  }
}
