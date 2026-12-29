import { NextRequest } from "next/server";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import { restoreProjectVersion, RunConflictError } from "@/lib/runs/service";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string; vid: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { id, vid } = await context.params;
  if (!isValidUuid(id) || !isValidUuid(vid)) {
    return jsonNoStore({ error: "NOT_FOUND", message: "项目或版本不存在。" }, { status: 404 });
  }

  const session = await getSession(req);
  if (!session) {
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权操作该项目。" }, { status: 403 });
  }

  try {
    const version = await restoreProjectVersion({
      projectId: id,
      sessionId: session.sessionId,
      versionId: vid,
    });
    return jsonNoStore({ ok: true, version });
  } catch (err) {
    if (err instanceof RunConflictError) {
      return jsonNoStore(
        { error: err.code, message: err.message, ...(err.details ?? {}) },
        { status: err.status }
      );
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "版本回滚失败。" }, { status: 500 });
  }
}
