import { NextRequest } from "next/server";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import { cancelRun, RunConflictError } from "@/lib/runs/service";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string; runId: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { id, runId } = await context.params;
  if (!isValidUuid(id) || !isValidUuid(runId)) {
    return jsonNoStore({ error: "NOT_FOUND", message: "项目或任务不存在。" }, { status: 404 });
  }

  const session = await getSession(req);
  if (!session) {
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权取消该任务。" }, { status: 403 });
  }

  try {
    const res = await cancelRun({
      projectId: id,
      sessionId: session.sessionId,
      runId,
    });
    return jsonNoStore({ ok: true, ...res });
  } catch (err) {
    if (err instanceof RunConflictError) {
      return jsonNoStore(
        { error: err.code, message: err.message, ...(err.details ?? {}) },
        { status: err.status }
      );
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "取消任务失败。" }, { status: 500 });
  }
}
