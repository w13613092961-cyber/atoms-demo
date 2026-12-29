import crypto from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function POST(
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
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权分享该项目。" }, { status: 403 });
  }

  const db = await getDb();
  const [project] = await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, id), eq(schema.projects.ownerSessionId, session.sessionId)))
    .limit(1);

  if (!project) {
    return jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在或无访问权限。" }, { status: 404 });
  }

  if (!project.currentVersionId) {
    return jsonNoStore(
      { error: "NO_PUBLISHED_VERSION", message: "当前项目尚未生成可运行版本，无法分享。" },
      { status: 400 }
    );
  }

  // Ensure version belongs to this project
  const [version] = await db
    .select({ id: schema.projectVersions.id, versionNum: schema.projectVersions.versionNum })
    .from(schema.projectVersions)
    .where(
      and(
        eq(schema.projectVersions.id, project.currentVersionId),
        eq(schema.projectVersions.projectId, project.id)
      )
    )
    .limit(1);

  if (!version) {
    return jsonNoStore({ error: "VERSION_NOT_FOUND", message: "当前版本不存在。" }, { status: 404 });
  }

  // Reuse active share if already locked to this exact version
  const [existing] = await db
    .select()
    .from(schema.shares)
    .where(
      and(
        eq(schema.shares.projectId, project.id),
        eq(schema.shares.versionId, version.id),
        isNull(schema.shares.revokedAt)
      )
    )
    .limit(1);

  if (existing) {
    return jsonNoStore({
      share: {
        id: existing.id,
        slug: existing.slug,
        versionId: existing.versionId,
        versionNum: version.versionNum,
        createdAt: existing.createdAt,
      },
    });
  }

  const slug = crypto.randomBytes(6).toString("base64url");
  const [created] = await db
    .insert(schema.shares)
    .values({
      slug,
      projectId: project.id,
      versionId: version.id,
    })
    .returning();

  return jsonNoStore(
    {
      share: {
        id: created.id,
        slug: created.slug,
        versionId: created.versionId,
        versionNum: version.versionNum,
        createdAt: created.createdAt,
      },
    },
    { status: 201 }
  );
}
