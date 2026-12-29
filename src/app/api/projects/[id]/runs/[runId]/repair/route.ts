import { NextRequest } from "next/server";
import { z } from "zod";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import {
  isRepairableErrorCode,
  sanitizeErrorMessage,
  validateAppContract,
} from "@/lib/runtime/contract";
import { runFixerAgent } from "@/lib/agent/workflow";
import { LlmServiceError } from "@/lib/agent/llm";
import {
  claimRepairRun,
  markRunFailed,
  RunConflictError,
  transitionRunToValidating,
} from "@/lib/runs/service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const RepairSchema = z.object({
  candidateRevision: z.number().int().positive(),
  candidateHash: z.string().min(16).max(128),
  errorCode: z.string().min(1).max(64),
  errorMessage: z.string().min(1).max(2000),
});

function formatSseEvent(payload: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`);
}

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
    return jsonNoStore({ error: "UNAUTHORIZED", message: "无权修复该任务。" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonNoStore({ error: "INVALID_JSON", message: "请求体不是有效 JSON。" }, { status: 400 });
  }

  const parsed = RepairSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore({ error: "INVALID_INPUT", message: "修复请求参数不合法。" }, { status: 400 });
  }

  if (!isRepairableErrorCode(parsed.data.errorCode)) {
    return jsonNoStore(
      { error: "NON_REPAIRABLE_ERROR", message: "该错误类型不支持自动修复。" },
      { status: 400 }
    );
  }

  let claimed: Awaited<ReturnType<typeof claimRepairRun>>;
  try {
    claimed = await claimRepairRun({
      projectId: id,
      sessionId: session.sessionId,
      runId,
      candidateRevision: parsed.data.candidateRevision,
      candidateHash: parsed.data.candidateHash,
    });
  } catch (err) {
    if (err instanceof RunConflictError) {
      return jsonNoStore({ error: err.code, message: err.message }, { status: err.status });
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "启动自动修复失败。" }, { status: 500 });
  }

  const { payload } = claimed;
  const brokenArtifact = payload.artifact;
  if (!brokenArtifact) {
    return jsonNoStore({ error: "MISSING_CANDIDATE", message: "缺少待修复的候选代码。" }, { status: 400 });
  }
  const safeErrMsg = sanitizeErrorMessage(parsed.data.errorMessage);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (evt: Record<string, unknown>) => {
        try {
          controller.enqueue(formatSseEvent(evt));
        } catch {
          // disconnected
        }
      };

      const abortController = new AbortController();
      const onAbort = () => abortController.abort();
      req.signal.addEventListener("abort", onAbort);

      try {
        send({ type: "repair.started", attempt: 1, reason: safeErrMsg });
        const fixed = await runFixerAgent({
          errorCode: parsed.data.errorCode,
          errorMessage: safeErrMsg,
          brokenCode: brokenArtifact.code,
          brokenCss: brokenArtifact.css,
          title: brokenArtifact.title,
          storageKeys: brokenArtifact.storageKeys,
          signal: abortController.signal,
          onDelta: (chars) => send({ type: "generation.delta", chars }),
        });

        send({ type: "validation.started" });
        const check = validateAppContract(fixed.code, fixed.css);
        if (!check.ok) {
          await markRunFailed({
            runId,
            projectId: id,
            errorCode: check.errorCode || "COMPILE_ERROR",
            errorMessage: check.errorMessage || "修复后的代码仍未通过校验。",
          });
          send({
            type: "generation.failed",
            runId,
            code: check.errorCode || "COMPILE_ERROR",
            message: check.errorMessage || "自动修复失败，已保留上一成功版本。",
          });
          return;
        }

        const transitioned = await transitionRunToValidating({
          runId,
          projectId: id,
          artifact: fixed,
          plan: payload.plan ?? null,
          attemptCount: 1,
        });

        if (!transitioned.ok || !transitioned.candidateRevision || !transitioned.candidateHash) {
          send({ type: "generation.cancelled", runId });
          return;
        }

        send({
          type: "candidate.ready",
          runId,
          attemptCount: 1,
          candidateRevision: transitioned.candidateRevision,
          candidateHash: transitioned.candidateHash,
          artifact: fixed,
          plan: payload.plan ?? null,
        });
      } catch (err) {
        if (abortController.signal.aborted || (err instanceof Error && err.message === "ABORTED")) {
          send({ type: "generation.cancelled", runId });
        } else if (err instanceof LlmServiceError) {
          await markRunFailed({
            runId,
            projectId: id,
            errorCode: err.code,
            errorMessage: err.message,
          });
          send({
            type: "generation.failed",
            runId,
            code: err.code,
            message: err.message,
          });
        } else {
          const msg = sanitizeErrorMessage(err);
          await markRunFailed({
            runId,
            projectId: id,
            errorCode: "INTERNAL_ERROR",
            errorMessage: msg,
          });
          send({
            type: "generation.failed",
            runId,
            code: "INTERNAL_ERROR",
            message: `自动修复失败：${msg}`,
          });
        }
      } finally {
        req.signal.removeEventListener("abort", onAbort);
        try {
          controller.close();
        } catch {
          // ignore
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
