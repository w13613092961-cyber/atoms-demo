import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getOrCreateSession, jsonNoStore } from "@/lib/auth/session";
import { resetAppDataNamespace } from "@/lib/data/atoms-db";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { slug } = await context.params;
  const sessionCtx = await getOrCreateSession(req);
  const db = await getDb();

  const [share] = await db
    .select({ id: schema.shares.id, revokedAt: schema.shares.revokedAt })
    .from(schema.shares)
    .where(eq(schema.shares.slug, slug))
    .limit(1);

  if (!share) {
    return jsonNoStore({ error: "SHARE_NOT_FOUND", message: "分享链接不存在。" }, { status: 404 }, sessionCtx);
  }
  if (share.revokedAt) {
    return jsonNoStore(
      { error: "SHARE_REVOKED", message: "该分享链接已被作者撤销。" },
      { status: 410 },
      sessionCtx
    );
  }

  await resetAppDataNamespace(`share:${share.id}:${sessionCtx.sessionId}`);
  return jsonNoStore({ ok: true }, undefined, sessionCtx);
}
