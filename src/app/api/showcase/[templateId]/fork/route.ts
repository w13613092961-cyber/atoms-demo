import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getOrCreateSession, jsonNoStore } from "@/lib/auth/session";
import { getShowcaseById } from "@/lib/showcase/registry";
import { seedAppData } from "@/lib/data/atoms-db";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ templateId: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { templateId } = await context.params;
  const sessionCtx = await getOrCreateSession(req);
  const showcase = getShowcaseById(templateId);

  if (!showcase) {
    return jsonNoStore({ error: "SHOWCASE_NOT_FOUND", message: "精选案例不存在。" }, { status: 404 }, sessionCtx);
  }

  const db = await getDb();
  const created = await db.transaction(async (tx) => {
    const [project] = await tx
      .insert(schema.projects)
      .values({
        ownerSessionId: sessionCtx.sessionId,
        title: `${showcase.title} (副本)`.slice(0, 80),
        forkedFromType: "showcase",
        forkedFromRef: showcase.templateId,
      })
      .returning();

    const [v1] = await tx
      .insert(schema.projectVersions)
      .values({
        projectId: project.id,
        versionNum: 1,
        summary: `从精选案例「${showcase.title}」Fork 初始化`,
        storageKeys: showcase.storageKeys,
        sourceCode: showcase.sourceCode,
        sourceCss: showcase.sourceCss,
        runtimeVersion: "1.0",
      })
      .returning();

    await tx
      .update(schema.projects)
      .set({ currentVersionId: v1.id })
      .where(eq(schema.projects.id, project.id));

    await tx.insert(schema.messages).values({
      projectId: project.id,
      role: "assistant",
      agentName: "builder",
      content: `已基于精选案例「${showcase.title}」创建您的独立项目副本。现在可以直接通过自然语言继续定制功能或修改视觉风格！`,
      metadata: {
        versionId: v1.id,
        versionNum: 1,
        storageKeys: showcase.storageKeys,
      },
    });

    return project;
  });

  // Seed independent business data into the forked project's own namespace
  await seedAppData(`project:${created.id}`, showcase.seedData);

  return jsonNoStore({ project: created }, { status: 201 }, sessionCtx);
}
