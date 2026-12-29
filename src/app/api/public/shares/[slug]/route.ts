import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { getOrCreateSession, jsonNoStore } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const sessionCtx = await getOrCreateSession(req);
  const db = await getDb();

  const rows = await db
    .select({
      shareId: schema.shares.id,
      slug: schema.shares.slug,
      revokedAt: schema.shares.revokedAt,
      projectTitle: schema.projects.title,
      versionNum: schema.projectVersions.versionNum,
      sourceCode: schema.projectVersions.sourceCode,
      sourceCss: schema.projectVersions.sourceCss,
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
      { error: "SHARE_REVOKED", message: "该分享链接已被作者撤销，无法继续访问。" },
      { status: 410 },
      sessionCtx
    );
  }

  // Strict public DTO whitelist: never exposes ownerSessionId, prompts, messages, or private data.
  return jsonNoStore(
    {
      share: {
        slug: row.slug,
        title: row.projectTitle,
        versionNum: row.versionNum,
        sourceCode: row.sourceCode,
        sourceCss: row.sourceCss,
        runtimeVersion: row.runtimeVersion,
      },
    },
    undefined,
    sessionCtx
  );
}
