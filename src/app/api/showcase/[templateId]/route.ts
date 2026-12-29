import { NextRequest } from "next/server";
import { getOrCreateSession, jsonNoStore } from "@/lib/auth/session";
import { getShowcaseById } from "@/lib/showcase/registry";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ templateId: string }> }
) {
  const { templateId } = await context.params;
  const sessionCtx = await getOrCreateSession(req);
  const showcase = getShowcaseById(templateId);

  if (!showcase) {
    return jsonNoStore({ error: "SHOWCASE_NOT_FOUND", message: "精选案例不存在。" }, { status: 404 }, sessionCtx);
  }

  return jsonNoStore({ showcase }, undefined, sessionCtx);
}
