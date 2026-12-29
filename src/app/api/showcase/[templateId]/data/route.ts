import { NextRequest } from "next/server";
import { assertSameOrigin, getOrCreateSession, jsonNoStore } from "@/lib/auth/session";
import { getShowcaseById } from "@/lib/showcase/registry";
import { resetAppDataNamespace } from "@/lib/data/atoms-db";

export const dynamic = "force-dynamic";

export async function DELETE(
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

  await resetAppDataNamespace(`showcase:${showcase.templateId}:${sessionCtx.sessionId}`);
  return jsonNoStore({ ok: true }, undefined, sessionCtx);
}
