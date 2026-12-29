import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getSession, isValidUuid, jsonNoStore } from "@/lib/auth/session";
import { consumeGenerationQuota, getTrustedClientIpHash } from "@/lib/rate-limit";
import {
  computeCandidateHash,
  MAX_PROMPT_CHARS,
  PlannerOutput,
  sanitizeErrorMessage,
  validateAppContract,
} from "@/lib/runtime/contract";
import {
  RACE_VARIANT_SPECS,
  runAdvisorAgent,
  runBuilderAgent,
  runFixerAgent,
  runPlannerAgent,
} from "@/lib/agent/workflow";
import { LlmServiceError } from "@/lib/agent/llm";
import {
  markRunFailed,
  RunConflictError,
  startGenerationRun,
  StoredRaceVariant,
  transitionRunToRaceValidating,
  transitionRunToValidating,
} from "@/lib/runs/service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const SelectedElementSchema = z
  .object({
    tagName: z.string().max(40),
    text: z.string().max(120).optional(),
    className: z.string().max(200).optional(),
    id: z.string().max(80).optional(),
  })
  .optional()
  .nullable();

const GenerateRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(1, "请输入应用需求")
    .max(MAX_PROMPT_CHARS, `需求长度不能超过 ${MAX_PROMPT_CHARS} 字符`),
  mode: z.enum(["team", "engineer", "race"]).default("team"),
  selectedElement: SelectedElementSchema,
});

function formatSseEvent(payload: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`);
}

function detectMention(prompt: string): { agent: "emma" | "bob" | "alex" | null; cleanPrompt: string } {
  const m = prompt.match(/^@(emma|bob|alex)\b[:：,\s]*/i);
  if (!m) return { agent: null, cleanPrompt: prompt };
  const agent = m[1].toLowerCase() as "emma" | "bob" | "alex";
  const rest = prompt.slice(m[0].length).trim() || prompt;
  return { agent, cleanPrompt: rest };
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

  const { prompt, mode, selectedElement } = parsed.data;
  const mention = detectMention(prompt);

  // Advisor-only path: @Emma (PM) or @Bob (Architect) discuss & suggest without altering code/versions.
  if (mention.agent === "emma" || mention.agent === "bob") {
    const advisorAgent = mention.agent;
    const db = await getDb();
    const [project] = await db
      .select()
      .from(schema.projects)
      .where(and(eq(schema.projects.id, id), eq(schema.projects.ownerSessionId, session.sessionId)))
      .limit(1);

    if (!project) {
      return jsonNoStore({ error: "PROJECT_NOT_FOUND", message: "项目不存在或无访问权限。" }, { status: 404 });
    }

    let existingVersion: schema.ProjectVersionRow | null = null;
    if (project.currentVersionId) {
      const [ver] = await db
        .select()
        .from(schema.projectVersions)
        .where(eq(schema.projectVersions.id, project.currentVersionId))
        .limit(1);
      existingVersion = ver ?? null;
    }

    await db.insert(schema.messages).values({
      projectId: id,
      role: "user",
      content: prompt,
      metadata: { mention: advisorAgent },
    });

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (payload: Record<string, unknown>) => {
          try {
            controller.enqueue(formatSseEvent(payload));
          } catch {
            // ignore
          }
        };
        try {
          send({ type: "advisor.started", agent: advisorAgent });
          const advice = await runAdvisorAgent({
            agent: advisorAgent,
            prompt: mention.cleanPrompt,
            existingVersion: existingVersion
              ? {
                  title: project.title,
                  summary: existingVersion.summary,
                  storageKeys: existingVersion.storageKeys ?? [],
                  sourceCode: existingVersion.sourceCode,
                }
              : null,
            signal: req.signal,
          });
          const [savedMsg] = await db
            .insert(schema.messages)
            .values({
              projectId: id,
              role: "assistant",
              agentName: advisorAgent,
              content: advice.reply,
              metadata: { suggestions: advice.suggestions },
            })
            .returning();

          send({
            type: "advisor.completed",
            agent: advisorAgent,
            message: savedMsg,
            suggestions: advice.suggestions,
          });
        } catch (err) {
          const msg = err instanceof LlmServiceError ? err.message : sanitizeErrorMessage(err);
          send({ type: "generation.failed", code: "ADVISOR_ERROR", message: msg });
        } finally {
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

  let started: Awaited<ReturnType<typeof startGenerationRun>>;
  try {
    started = await startGenerationRun({
      projectId: id,
      sessionId: session.sessionId,
      prompt,
      metadata: {
        mode,
        selectedElement: selectedElement ?? null,
      },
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
  const effectivePrompt = mention.agent === "alex" ? mention.cleanPrompt : prompt;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        try {
          controller.enqueue(formatSseEvent(payload));
        } catch {
          // disconnected
        }
      };

      const abortController = new AbortController();
      const onAbort = () => abortController.abort();
      req.signal.addEventListener("abort", onAbort);

      try {
        send({ type: "run.started", runId: run.id, mode });

        // RACE MODE: parallel A/B generation with two distinct design directions
        if (mode === "race") {
          send({
            type: "race.started",
            runId: run.id,
            variants: [
              { key: "A", label: RACE_VARIANT_SPECS.A.label },
              { key: "B", label: RACE_VARIANT_SPECS.B.label },
            ],
          });

          const variantKeys: Array<"A" | "B"> = ["A", "B"];
          const results: Partial<Record<"A" | "B", StoredRaceVariant>> = {};

          await Promise.allSettled(
            variantKeys.map(async (vKey) => {
              const spec = RACE_VARIANT_SPECS[vKey];
              try {
                const artifact = await runBuilderAgent({
                  prompt: effectivePrompt,
                  styleDirective: spec.styleDirective,
                  selectedElement: selectedElement ?? null,
                  existingVersion: baseVersion
                    ? {
                        title: project.title,
                        sourceCode: baseVersion.sourceCode,
                        sourceCss: baseVersion.sourceCss,
                        storageKeys: baseVersion.storageKeys ?? [],
                      }
                    : null,
                  signal: abortController.signal,
                  onDelta: (chars) => send({ type: "race.variant_delta", variant: vKey, chars }),
                });
                const check = validateAppContract(artifact.code, artifact.css);
                if (!check.ok) {
                  send({
                    type: "race.variant_failed",
                    variant: vKey,
                    message: check.errorMessage || "契约校验未通过",
                  });
                  return;
                }
                const hash = computeCandidateHash(artifact.code, artifact.css);
                results[vKey] = { label: spec.label, hash, artifact };
                send({
                  type: "race.variant_ready",
                  variant: vKey,
                  label: spec.label,
                  hash,
                  artifact,
                });
              } catch (err) {
                const msg = err instanceof LlmServiceError ? err.message : sanitizeErrorMessage(err);
                send({ type: "race.variant_failed", variant: vKey, message: msg });
              }
            })
          );

          if (!results.A && !results.B) {
            await markRunFailed({
              runId: run.id,
              projectId: id,
              errorCode: "RACE_ALL_FAILED",
              errorMessage: "Race Mode 两套方案均生成失败，已保留上一版本，请重试。",
            });
            send({
              type: "generation.failed",
              runId: run.id,
              code: "RACE_ALL_FAILED",
              message: "Race Mode 两套方案均未通过校验，请重试或切换为 Team Mode。",
            });
            return;
          }

          const transitioned = await transitionRunToRaceValidating({
            runId: run.id,
            projectId: id,
            variants: results,
          });

          if (!transitioned.ok || !transitioned.candidateRevision) {
            send({ type: "generation.cancelled", runId: run.id });
            return;
          }

          send({
            type: "race.ready",
            runId: run.id,
            candidateRevision: transitioned.candidateRevision,
            variants: results,
          });
          return;
        }

        // STANDARD MODE: Team Mode (Emma plans on initial create) or Engineer Mode (direct to Alex)
        let plan: PlannerOutput | null = null;
        const shouldPlan = mode === "team" && !baseVersion && mention.agent !== "alex";
        if (shouldPlan) {
          send({ type: "plan.started" });
          plan = await runPlannerAgent({ prompt: effectivePrompt, signal: abortController.signal });
          send({ type: "plan.created", title: plan.title, tasks: plan.tasks });
        }

        send({ type: "generation.started" });
        let artifact = await runBuilderAgent({
          prompt: effectivePrompt,
          plan,
          selectedElement: selectedElement ?? null,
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
