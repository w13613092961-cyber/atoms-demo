import { NextRequest } from "next/server";
import { z } from "zod";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import { consumeGenerationQuota, getTrustedClientIpHash } from "@/lib/rate-limit";
import {
  MAX_PROMPT_CHARS,
  PlannerOutput,
  sanitizeErrorMessage,
  validateAppContract,
} from "@/lib/runtime/contract";
import { runBuilderAgent, runFixerAgent, runPlannerAgent } from "@/lib/agent/workflow";
import { LlmServiceError } from "@/lib/agent/llm";
import {
  markRunFailed,
  RunConflictError,
  startGenerationRun,
  transitionRunToValidating,
} from "@/lib/runs/service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const GenerateRequestSchema = z.object({
  prompt: z.string().trim().min(1, "请输入应用需求").max(MAX_PROMPT_CHARS, `需求长度不能超过 ${MAX_PROMPT_CHARS} 字符`),
});

function formatSseEvent(payload: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在。" }, { status: 404 });
  }

  const session = await getSession(req);
  if (!session) {
    return jsonNoStore({ error: "UNAUTHORIZED", message: "请先建立匿名会话再发起生成。" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonNoStore({ error: "INVALID_JSON", message: "请求体不是有效 JSON。" }, { status: 400 });
  }

  const parsed = GenerateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: "INVALID_INPUT", message: parsed.error.issues[0]?.message || "参数非法。" },
      { status: 400 }
    );
  }

  const ipHash = getTrustedClientIpHash(req);
  const quota = await consumeGenerationQuota(session.sessionId, ipHash);
  if (!quota.allowed) {
    return jsonNoStore(
      {
        error: "RATE_LIMITED",
        message: "当前体验配额已达上限，请稍后再试；您仍可继续使用已有应用与精选案例。",
        retryAfterSeconds: quota.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { "Retry-After": String(quota.retryAfterSeconds ?? 60) },
      }
    );
  }

  let started: Awaited<ReturnType<typeof startGenerationRun>>;
  try {
    started = await startGenerationRun({
      projectId: id,
      sessionId: session.sessionId,
      prompt: parsed.data.prompt,
    });
  } catch (err) {
    if (err instanceof RunConflictError) {
      return jsonNoStore(
        { error: err.code, message: err.message, ...(err.details ?? {}) },
        { status: err.status }
      );
    }
    return jsonNoStore({ error: "INTERNAL_ERROR", message: "启动生成任务失败。" }, { status: 500 });
  }

  const { run, project, baseVersion } = started;
  const prompt = parsed.data.prompt;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        try {
          controller.enqueue(formatSseEvent(payload));
        } catch {
          // Client disconnected
        }
      };

      const abortController = new AbortController();
      const onAbort = () => abortController.abort();
      req.signal.addEventListener("abort", onAbort);

      try {
        send({ type: "run.started", runId: run.id });

        // Deterministic two-stage workflow: Planner runs only on initial creation.
        let plan: PlannerOutput | null = null;
        if (!baseVersion) {
          send({ type: "plan.started" });
          plan = await runPlannerAgent({ prompt, signal: abortController.signal });
          send({ type: "plan.created", title: plan.title, tasks: plan.tasks });
        }

        send({ type: "generation.started" });
        let artifact = await runBuilderAgent({
          prompt,
          plan,
          existingVersion: baseVersion
            ? {
                title: project.title,
                sourceCode: baseVersion.sourceCode,
                sourceCss: baseVersion.sourceCss,
                storageKeys: baseVersion.storageKeys ?? [],
              }
            : null,
          signal: abortController.signal,
          onDelta: (chars) => send({ type: "generation.delta", chars }),
        });

        send({ type: "validation.started" });
        let attemptCount = 0;
        let check = validateAppContract(artifact.code, artifact.css);

        // Unified single repair budget: if server contract/syntax fails, spend the 1 repair attempt here.
        if (!check.ok && check.errorCode) {
          attemptCount = 1;
          send({
            type: "repair.started",
            attempt: 1,
            reason: check.errorMessage || "契约或语法校验未通过",
          });
          artifact = await runFixerAgent({
            errorCode: check.errorCode,
            errorMessage: check.errorMessage || "Compile error",
            brokenCode: artifact.code,
            brokenCss: artifact.css,
            title: artifact.title,
            storageKeys: artifact.storageKeys,
            signal: abortController.signal,
            onDelta: (chars) => send({ type: "generation.delta", chars }),
          });
          send({ type: "validation.started" });
          check = validateAppContract(artifact.code, artifact.css);
        }

        if (!check.ok) {
          await markRunFailed({
            runId: run.id,
            projectId: id,
            errorCode: check.errorCode || "COMPILE_ERROR",
            errorMessage: check.errorMessage || "生成代码未通过运行时契约校验。",
          });
          send({
            type: "generation.failed",
            runId: run.id,
            code: check.errorCode || "COMPILE_ERROR",
            message: check.errorMessage || "生成代码未通过运行时契约校验，已保留上一成功版本。",
          });
          return;
        }

        const transitioned = await transitionRunToValidating({
          runId: run.id,
          projectId: id,
          artifact,
          plan,
          attemptCount,
        });

        if (!transitioned.ok || !transitioned.candidateRevision || !transitioned.candidateHash) {
          send({ type: "generation.cancelled", runId: run.id });
          return;
        }

        send({
          type: "candidate.ready",
          runId: run.id,
          attemptCount,
          candidateRevision: transitioned.candidateRevision,
          candidateHash: transitioned.candidateHash,
          artifact,
          plan,
        });
      } catch (err) {
        if (abortController.signal.aborted || (err instanceof Error && err.message === "ABORTED")) {
          send({ type: "generation.cancelled", runId: run.id });
        } else if (err instanceof LlmServiceError) {
          await markRunFailed({
            runId: run.id,
            projectId: id,
            errorCode: err.code,
            errorMessage: err.message,
          });
          send({
            type: "generation.failed",
            runId: run.id,
            code: err.code,
            message: err.message,
            retryAfterSeconds: err.retryAfterSeconds,
          });
        } else {
          const msg = sanitizeErrorMessage(err);
          await markRunFailed({
            runId: run.id,
            projectId: id,
            errorCode: "INTERNAL_ERROR",
            errorMessage: msg,
          });
          send({
            type: "generation.failed",
            runId: run.id,
            code: "INTERNAL_ERROR",
            message: `生成过程发生异常：${msg}`,
          });
        }
      } finally {
        req.signal.removeEventListener("abort", onAbort);
        try {
          controller.close();
        } catch {
          // already closed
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
