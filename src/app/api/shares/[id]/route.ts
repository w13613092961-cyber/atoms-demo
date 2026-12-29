import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return jsonNoStore({ error: "SHARE_NOT_FOUND", message: "分享记录不存在。" }, { status: 404 });
  }

  const session = await getSession(req);
  if (!session) {
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权撤销该分享。" }, { status: 403 });
  }

  const db = await getDb();
  const rows = await db
    .select({
      shareId: schema.shares.id,
      ownerSessionId: schema.projects.ownerSessionId,
    })
    .from(schema.shares)
    .innerJoin(schema.projects, eq(schema.shares.projectId, schema.projects.id))
    .where(and(eq(schema.shares.id, id), eq(schema.projects.ownerSessionId, session.sessionId)))
    .limit(1);

  if (rows.length === 0) {
    return jsonNoStore({ error: "SHARE_NOT_FOUND", message: "分享记录不存在或无操作权限。" }, { status: 404 });
  }

  await db
    .update(schema.shares)
    .set({ revokedAt: new Date() })
    .where(eq(schema.shares.id, id));

  return jsonNoStore({ ok: true, revoked: true });
}
