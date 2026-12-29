import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import { expireStaleRunsForProject } from "@/lib/runs/service";
import { resetAppDataNamespace } from "@/lib/data/atoms-db";

export const dynamic = "force-dynamic";

const RenameSchema = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(80, "标题最多 80 字符"),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在。" }, { status: 404 });
  }

  const session = await getSession(req);
  if (!session) {
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权访问该项目。" }, { status: 403 });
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

  // Expire any stale active runs on read so returning users immediately recover from crashes.
  await expireStaleRunsForProject(id);

  const [versions, projectMessages, activeRuns, activeShares] = await Promise.all([
    db
      .select()
      .from(schema.projectVersions)
      .where(eq(schema.projectVersions.projectId, id))
      .orderBy(desc(schema.projectVersions.versionNum)),
    db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.projectId, id))
      .orderBy(asc(schema.messages.createdAt)),
    db
      .select({
        id: schema.generationRuns.id,
        status: schema.generationRuns.status,
        attemptCount: schema.generationRuns.attemptCount,
        candidateRevision: schema.generationRuns.candidateRevision,
        candidateHash: schema.generationRuns.candidateHash,
        leaseExpiresAt: schema.generationRuns.leaseExpiresAt,
      })
      .from(schema.generationRuns)
      .where(
        and(
          eq(schema.generationRuns.projectId, id),
          sql`${schema.generationRuns.status} IN ('running', 'validating')`
        )
      )
      .limit(1),
    db
      .select({
        id: schema.shares.id,
        slug: schema.shares.slug,
        versionId: schema.shares.versionId,
        createdAt: schema.shares.createdAt,
      })
      .from(schema.shares)
      .where(and(eq(schema.shares.projectId, id), isNull(schema.shares.revokedAt)))
      .orderBy(desc(schema.shares.createdAt))
      .limit(1),
  ]);

  const currentVersion =
    versions.find((v) => v.id === project.currentVersionId) ?? versions[0] ?? null;

  return jsonNoStore({
    project,
    currentVersion,
    versions: versions.map((v) => ({
      id: v.id,
      versionNum: v.versionNum,
      summary: v.summary,
      storageKeys: v.storageKeys,
      createdAt: v.createdAt,
    })),
    messages: projectMessages,
    activeRun: activeRuns[0] ?? null,
    activeShare: activeShares[0] ?? null,
  });
}

export async function PATCH(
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
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权修改该项目。" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonNoStore({ error: "INVALID_JSON", message: "请求体不是有效 JSON。" }, { status: 400 });
  }

  const parsed = RenameSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "参数非法。" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const [updated] = await db
    .update(schema.projects)
    .set({ title: parsed.data.title, updatedAt: new Date() })
    .where(and(eq(schema.projects.id, id), eq(schema.projects.ownerSessionId, session.sessionId)))
    .returning();

  if (!updated) {
    return jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在或无访问权限。" }, { status: 404 });
  }

  return jsonNoStore({ project: updated });
}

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
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权删除该项目。" }, { status: 403 });
  }

  const db = await getDb();
  const deleted = await db
    .delete(schema.projects)
    .where(and(eq(schema.projects.id, id), eq(schema.projects.ownerSessionId, session.sessionId)))
    .returning({ id: schema.projects.id });

  if (deleted.length === 0) {
    return jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在或无访问权限。" }, { status: 404 });
  }

  // Clean up project-scoped app_data (shares/versions/messages/runs cascade via FK).
  await resetAppDataNamespace(`project:${id}`);

  return jsonNoStore({ ok: true });
}
