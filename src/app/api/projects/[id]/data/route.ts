import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import { resetAppDataNamespace } from "@/lib/data/atoms-db";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在。" }, { status: 404 });
  }

  const session = await getSession(req);
  if (!session) {
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权重置该项目数据。" }, { status: 403 });
  }

  const db = await getDb();
  const [project] = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, id), eq(schema.projects.ownerSessionId, session.sessionId)))
    .limit(1);

  if (!project) {
    return jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在或无访问权限。" }, { status: 404 });
  }

  await resetAppDataNamespace(`project:${id}`);
  return jsonNoStore({ ok: true });
}
