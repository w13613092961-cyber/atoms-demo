import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import {
  AppDataError,
  getAppDataKey,
  removeAppDataKey,
  setAppDataKey,
} from "@/lib/data/atoms-db";
import { consumeDataWriteQuota } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

async function authorizeProjectOwner(req: NextRequest, projectId: string) {
  if (!isValidUuid(projectId)) {
    return { error: jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在。" }, { status: 404 }) };
  }
  const session = await getSession(req);
  if (!session) {
    return { error: jsonNoStore({ error: "UNAUTHORIZED", message: "无权访问该项目数据。" }, { status: 403 }) };
  }
  const db = await getDb();
  const [project] = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.ownerSessionId, session.sessionId)))
    .limit(1);

  if (!project) {
    return { error: jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在或无访问权限。" }, { status: 404 }) };
  }
  return { sessionId: session.sessionId, namespace: `project:${projectId}` };
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string; key: string }> }
) {
  const { id, key } = await context.params;
  const auth = await authorizeProjectOwner(req, id);
  if ("error" in auth) return auth.error;

  try {
    const value = await getAppDataKey(auth.namespace, key);
    return jsonNoStore({ key, value });
  } catch (err) {
    if (err instanceof AppDataError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status });
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "读取数据失败。" }, { status: 500 });
  }
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string; key: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { id, key } = await context.params;
  const auth = await authorizeProjectOwner(req, id);
  if ("error" in auth) return auth.error;

  const quota = await consumeDataWriteQuota(auth.sessionId);
  if (!quota.allowed) {
    return jsonNoStore(
      { error: "RATE_LIMITED", message: "应用数据写入过于频繁，请稍后再试。" },
      { status: 429, headers: { "Retry-After": String(quota.retryAfterSeconds ?? 60) } }
    );
  }

  let body: { value?: unknown };
  try {
    body = (await req.json()) as { value?: unknown };
  } catch {
    return jsonNoStore({ error: "INVALID_JSON", message: "请求体不是有效 JSON。" }, { status: 400 });
  }

  try {
    await setAppDataKey(auth.namespace, key, body.value);
    return jsonNoStore({ ok: true });
  } catch (err) {
    if (err instanceof AppDataError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status });
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "保存数据失败。" }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string; key: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { id, key } = await context.params;
  const auth = await authorizeProjectOwner(req, id);
  if ("error" in auth) return auth.error;

  try {
    await removeAppDataKey(auth.namespace, key);
    return jsonNoStore({ ok: true });
  } catch (err) {
    if (err instanceof AppDataError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status });
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "删除数据失败。" }, { status: 500 });
  }
}
