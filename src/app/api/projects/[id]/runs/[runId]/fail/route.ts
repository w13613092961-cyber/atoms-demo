import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import { markRunFailed } from "@/lib/runs/service";

export const dynamic = "force-dynamic";

const FailSchema = z.object({
  candidateRevision: z.number().int().positive(),
  candidateHash: z.string().min(16).max(128),
  errorCode: z.string().min(1).max(64).default("INIT_RUNTIME_ERROR"),
  errorMessage: z.string().min(1).max(2000),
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
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权操作该任务。" }, { status: 403 });
  }

  const db = await getDb();
  const [project] = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, id), eq(schema.projects.ownerSessionId, session.sessionId)))
    .limit(1);

  if (!project) {
    return jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在或无访问权限。" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonNoStore({ error: "INVALID_JSON", message: "请求体不是有效 JSON。" }, { status: 400 });
  }

  const parsed = FailSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore({ error: "INVALID_INPUT", message: "缺少有效的错误上报参数。" }, { status: 400 });
  }

  const updated = await markRunFailed({
    runId,
    projectId: id,
    errorCode: parsed.data.errorCode,
    errorMessage: parsed.data.errorMessage,
    expectedCandidate: {
      candidateRevision: parsed.data.candidateRevision,
      candidateHash: parsed.data.candidateHash,
    },
  });

  if (!updated) {
    return jsonNoStore(
      { error: "INVALID_RUN_STATE", message: "任务状态已变更或候选标识不匹配。" },
      { status: 409 }
    );
  }

  return jsonNoStore({ ok: true, status: "failed" });
}
