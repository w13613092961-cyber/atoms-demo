import { NextRequest } from "next/server";
import { z } from "zod";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import { commitRunVersion, RunConflictError } from "@/lib/runs/service";

export const dynamic = "force-dynamic";

const CommitSchema = z.object({
  candidateRevision: z.number().int().positive(),
  candidateHash: z.string().min(16).max(128),
  raceChoice: z.enum(["A", "B"]).optional(),
});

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
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权提交该版本。" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonNoStore({ error: "INVALID_JSON", message: "请求体不是有效 JSON。" }, { status: 400 });
  }

  const parsed = CommitSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore({ error: "INVALID_INPUT", message: "缺少有效的候选版本标识。" }, { status: 400 });
  }

  try {
    const result = await commitRunVersion({
      projectId: id,
      sessionId: session.sessionId,
      runId,
      candidateRevision: parsed.data.candidateRevision,
      candidateHash: parsed.data.candidateHash,
      raceChoice: parsed.data.raceChoice,
    });
    return jsonNoStore({
      ok: true,
      idempotent: result.idempotent,
      version: result.version,
      projectTitle: result.projectTitle,
    });
  } catch (err) {
    if (err instanceof RunConflictError) {
      return jsonNoStore(
        { error: err.code, message: err.message, ...(err.details ?? {}) },
        { status: err.status }
      );
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "提交版本失败。" }, { status: 500 });
  }
}
