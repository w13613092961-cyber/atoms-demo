import { and, eq, isNull } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * Publish -> Update: updates an active share link to point to the project's latest currentVersionId.
 */
export async function PATCH(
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
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权更新该分享。" }, { status: 403 });
  }

  const db = await getDb();
  const rows = await db
    .select({
      shareId: schema.shares.id,
      slug: schema.shares.slug,
      projectId: schema.shares.projectId,
      currentVersionId: schema.projects.currentVersionId,
    })
    .from(schema.shares)
    .innerJoin(schema.projects, eq(schema.shares.projectId, schema.projects.id))
    .where(
      and(
        eq(schema.shares.id, id),
        eq(schema.projects.ownerSessionId, session.sessionId),
        isNull(schema.shares.revokedAt)
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    return jsonNoStore(
      { error: "SHARE_NOT_FOUND", message: "分享记录不存在、已撤销或无权限。" },
      { status: 404 }
    );
  }
  if (!row.currentVersionId) {
    return jsonNoStore(
      { error: "NO_PUBLISHED_VERSION", message: "当前项目没有可发布版本。" },
      { status: 400 }
    );
  }

  const [version] = await db
    .select({ id: schema.projectVersions.id, versionNum: schema.projectVersions.versionNum })
    .from(schema.projectVersions)
    .where(
      and(
        eq(schema.projectVersions.id, row.currentVersionId),
        eq(schema.projectVersions.projectId, row.projectId)
      )
    )
    .limit(1);

  if (!version) {
    return jsonNoStore({ error: "VERSION_NOT_FOUND", message: "目标版本不存在。" }, { status: 404 });
  }

  const [updated] = await db
    .update(schema.shares)
    .set({ versionId: version.id })
    .where(eq(schema.shares.id, id))
    .returning();

  return jsonNoStore({
    ok: true,
    share: {
      id: updated.id,
      slug: updated.slug,
      versionId: updated.versionId,
      versionNum: version.versionNum,
      createdAt: updated.createdAt,
    },
  });
}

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
