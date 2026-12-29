import { NextRequest } from "next/server";
import { assertSameOrigin, getOrCreateSession, jsonNoStore } from "@/lib/auth/session";
import { getShowcaseById } from "@/lib/showcase/registry";
import {
  AppDataError,
  getAppDataKey,
  removeAppDataKey,
  setAppDataKey,
} from "@/lib/data/atoms-db";
import { consumeDataWriteQuota } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ templateId: string; key: string }> }
) {
  const { templateId, key } = await context.params;
  const sessionCtx = await getOrCreateSession(req);
  const showcase = getShowcaseById(templateId);

  if (!showcase) {
    return jsonNoStore({ error: "SHOWCASE_NOT_FOUND", message: "精选案例不存在。" }, { status: 404 }, sessionCtx);
  }

  const namespace = `showcase:${showcase.templateId}:${sessionCtx.sessionId}`;
  try {
    const value = await getAppDataKey(namespace, key);
    return jsonNoStore({ key, value }, undefined, sessionCtx);
  } catch (err) {
    if (err instanceof AppDataError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status }, sessionCtx);
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "读取数据失败。" }, { status: 500 }, sessionCtx);
  }
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ templateId: string; key: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { templateId, key } = await context.params;
  const sessionCtx = await getOrCreateSession(req);
  const showcase = getShowcaseById(templateId);

  if (!showcase) {
    return jsonNoStore({ error: "SHOWCASE_NOT_FOUND", message: "精选案例不存在。" }, { status: 404 }, sessionCtx);
  }

  const quota = await consumeDataWriteQuota(sessionCtx.sessionId);
  if (!quota.allowed) {
    return jsonNoStore(
      { error: "RATE_LIMITED", message: "数据写入过于频繁，请稍后再试。" },
      { status: 429, headers: { "Retry-After": String(quota.retryAfterSeconds ?? 60) } },
      sessionCtx
    );
  }

  let body: { value?: unknown };
  try {
    body = (await req.json()) as { value?: unknown };
  } catch {
    return jsonNoStore({ error: "INVALID_JSON", message: "请求体不是有效 JSON。" }, { status: 400 }, sessionCtx);
  }

  const namespace = `showcase:${showcase.templateId}:${sessionCtx.sessionId}`;
  try {
    await setAppDataKey(namespace, key, body.value);
    return jsonNoStore({ ok: true }, undefined, sessionCtx);
  } catch (err) {
    if (err instanceof AppDataError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status }, sessionCtx);
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "保存数据失败。" }, { status: 500 }, sessionCtx);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ templateId: string; key: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { templateId, key } = await context.params;
  const sessionCtx = await getOrCreateSession(req);
  const showcase = getShowcaseById(templateId);

  if (!showcase) {
    return jsonNoStore({ error: "SHOWCASE_NOT_FOUND", message: "精选案例不存在。" }, { status: 404 }, sessionCtx);
  }

  const namespace = `showcase:${showcase.templateId}:${sessionCtx.sessionId}`;
  try {
    await removeAppDataKey(namespace, key);
    return jsonNoStore({ ok: true }, undefined, sessionCtx);
  } catch (err) {
    if (err instanceof AppDataError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status }, sessionCtx);
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "删除数据失败。" }, { status: 500 }, sessionCtx);
  }
}
