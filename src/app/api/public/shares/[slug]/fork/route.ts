import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getOrCreateSession, jsonNoStore } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { slug } = await context.params;
  const sessionCtx = await getOrCreateSession(req);
  const db = await getDb();

  const rows = await db
    .select({
      shareId: schema.shares.id,
      revokedAt: schema.shares.revokedAt,
      projectTitle: schema.projects.title,
      sourceCode: schema.projectVersions.sourceCode,
      sourceCss: schema.projectVersions.sourceCss,
      storageKeys: schema.projectVersions.storageKeys,
      runtimeVersion: schema.projectVersions.runtimeVersion,
    })
    .from(schema.shares)
    .innerJoin(schema.projects, eq(schema.shares.projectId, schema.projects.id))
    .innerJoin(schema.projectVersions, eq(schema.shares.versionId, schema.projectVersions.id))
    .where(eq(schema.shares.slug, slug))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return jsonNoStore({ error: "SHARE_NOT_FOUND", message: "分享链接不存在。" }, { status: 404 }, sessionCtx);
  }
  if (row.revokedAt) {
    return jsonNoStore(
      { error: "SHARE_REVOKED", message: "该分享链接已被作者撤销，无法 Fork。" },
      { status: 410 },
      sessionCtx
    );
  }

  const created = await db.transaction(async (tx) => {
    const [newProject] = await tx
      .insert(schema.projects)
      .values({
        ownerSessionId: sessionCtx.sessionId,
        title: `${row.projectTitle} (Fork)`.slice(0, 80),
        forkedFromType: "share",
        forkedFromRef: slug,
      })
      .returning();

    const [v1] = await tx
      .insert(schema.projectVersions)
      .values({
        projectId: newProject.id,
        versionNum: 1,
        summary: `从公开分享页 Fork 创建`,
        storageKeys: row.storageKeys ?? [],
        sourceCode: row.sourceCode,
        sourceCss: row.sourceCss,
        runtimeVersion: row.runtimeVersion,
      })
      .returning();

    await tx
      .update(schema.projects)
      .set({ currentVersionId: v1.id })
      .where(eq(schema.projects.id, newProject.id));

    return newProject;
  });

  return jsonNoStore({ project: created }, { status: 201 }, sessionCtx);
}
