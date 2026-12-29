import { and, desc, eq, gt, sql } from "drizzle-orm";
import { getDb, schema, type AppDb } from "@/lib/db";
import {
  computeCandidateHash,
  GeneratedAppArtifact,
  GeneratedAppArtifactSchema,
  PlannerOutput,
  sanitizeErrorMessage,
} from "@/lib/runtime/contract";

export const RUNNING_LEASE_SECONDS = 120;
export const VALIDATING_LEASE_SECONDS = 60;
export const RACE_VALIDATING_LEASE_SECONDS = 300; // 5 min for interactive A/B comparison

export class RunConflictError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
  }
}

export interface StoredRaceVariant {
  label: string;
  hash: string;
  artifact: GeneratedAppArtifact;
}

export interface StoredCandidatePayload {
  artifact?: GeneratedAppArtifact;
  raceVariants?: Partial<Record<"A" | "B", StoredRaceVariant>>;
  plan?: PlannerOutput | null;
}

type TxLike = Pick<AppDb, "execute" | "select" | "insert" | "update" | "delete">;

export async function expireStaleRunsInTx(tx: TxLike, projectId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE generation_runs
    SET status = 'expired',
        error_code = COALESCE(error_code, 'LEASE_EXPIRED'),
        error_message = COALESCE(error_message, '任务租约已过期并自动回收。'),
        finished_at = now(),
        updated_at = now()
    WHERE project_id = ${projectId}::uuid
      AND status IN ('running', 'validating')
      AND lease_expires_at <= now()
  `);
}

export async function expireStaleRunsForProject(projectId: string): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    await expireStaleRunsInTx(tx, projectId);
  });
}

export async function startGenerationRun(params: {
  projectId: string;
  sessionId: string;
  prompt: string;
  metadata?: Record<string, unknown>;
}) {
  const db = await getDb();

  return db.transaction(async (tx) => {
    const projRes = await tx.execute(sql`
      SELECT id, owner_session_id, title, current_version_id
      FROM projects
      WHERE id = ${params.projectId}::uuid
      FOR UPDATE
    `);
    const projRows = Array.isArray(projRes)
      ? (projRes as unknown as Array<{
          id: string;
          owner_session_id: string;
          title: string;
          current_version_id: string | null;
        }>)
      : ((projRes as unknown as {
          rows?: Array<{
            id: string;
            owner_session_id: string;
            title: string;
            current_version_id: string | null;
          }>;
        }).rows ?? []);

    const project = projRows[0];
    if (!project || project.owner_session_id !== params.sessionId) {
      throw new RunConflictError(404, "PROJECT_NOT_FOUND", "项目不存在或无访问权限。");
    }

    await expireStaleRunsInTx(tx, params.projectId);

    const activeRuns = await tx
      .select({
        id: schema.generationRuns.id,
        status: schema.generationRuns.status,
        leaseExpiresAt: schema.generationRuns.leaseExpiresAt,
      })
      .from(schema.generationRuns)
      .where(
        and(
          eq(schema.generationRuns.projectId, params.projectId),
          sql`${schema.generationRuns.status} IN ('running', 'validating')`
        )
      )
      .limit(1);

    if (activeRuns.length > 0) {
      throw new RunConflictError(
        409,
        "ACTIVE_RUN_EXISTS",
        "当前项目已有进行中的生成任务，请等待完成或先取消。",
        {
          activeRunId: activeRuns[0].id,
          activeStatus: activeRuns[0].status,
          leaseExpiresAt: activeRuns[0].leaseExpiresAt.toISOString(),
        }
      );
    }

    let baseVersion: schema.ProjectVersionRow | null = null;
    if (project.current_version_id) {
      const [ver] = await tx
        .select()
        .from(schema.projectVersions)
        .where(
          and(
            eq(schema.projectVersions.id, project.current_version_id),
            eq(schema.projectVersions.projectId, params.projectId)
          )
        )
        .limit(1);
      baseVersion = ver ?? null;
    }

    const leaseExpiresAt = new Date(Date.now() + RUNNING_LEASE_SECONDS * 1000);
    const [run] = await tx
      .insert(schema.generationRuns)
      .values({
        projectId: params.projectId,
        baseVersionId: project.current_version_id,
        status: "running",
        attemptCount: 0,
        candidateRevision: 0,
        leaseExpiresAt,
      })
      .returning();

    await tx.insert(schema.messages).values({
      projectId: params.projectId,
      role: "user",
      content: params.prompt,
      metadata: params.metadata ?? null,
      runId: run.id,
    });

    return {
      run,
      project: {
        id: project.id,
        title: project.title,
        currentVersionId: project.current_version_id,
      },
      baseVersion,
    };
  });
}

export async function transitionRunToValidating(params: {
  runId: string;
  projectId: string;
  artifact: GeneratedAppArtifact;
  plan?: PlannerOutput | null;
  attemptCount?: number;
}): Promise<{ ok: boolean; candidateRevision?: number; candidateHash?: string }> {
  const db = await getDb();
  const candidateHash = computeCandidateHash(params.artifact.code, params.artifact.css);
  const leaseExpiresAt = new Date(Date.now() + VALIDATING_LEASE_SECONDS * 1000);
  const payload: StoredCandidatePayload = {
    artifact: params.artifact,
    plan: params.plan ?? null,
  };

  const now = new Date();
  const updated = await db
    .update(schema.generationRuns)
    .set({
      status: "validating",
      candidateRevision: sql`${schema.generationRuns.candidateRevision} + 1`,
      candidateHash,
      candidateJson: payload,
      attemptCount:
        typeof params.attemptCount === "number"
          ? params.attemptCount
          : schema.generationRuns.attemptCount,
      leaseExpiresAt,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.generationRuns.id, params.runId),
        eq(schema.generationRuns.projectId, params.projectId),
        eq(schema.generationRuns.status, "running"),
        gt(schema.generationRuns.leaseExpiresAt, now)
      )
    )
    .returning({
      candidateRevision: schema.generationRuns.candidateRevision,
      candidateHash: schema.generationRuns.candidateHash,
    });

  if (updated.length === 0) {
    return { ok: false };
  }

  return {
    ok: true,
    candidateRevision: updated[0].candidateRevision,
    candidateHash: updated[0].candidateHash ?? candidateHash,
  };
}

export async function transitionRunToRaceValidating(params: {
  runId: string;
  projectId: string;
  variants: Partial<Record<"A" | "B", StoredRaceVariant>>;
  plan?: PlannerOutput | null;
}): Promise<{ ok: boolean; candidateRevision?: number; combinedHash?: string }> {
  const db = await getDb();
  const combinedHash = computeCandidateHash(
    params.variants.A?.hash ?? "",
    params.variants.B?.hash ?? ""
  );
  const leaseExpiresAt = new Date(Date.now() + RACE_VALIDATING_LEASE_SECONDS * 1000);
  const payload: StoredCandidatePayload = {
    raceVariants: params.variants,
    plan: params.plan ?? null,
  };

  const now = new Date();
  const updated = await db
    .update(schema.generationRuns)
    .set({
      status: "validating",
      candidateRevision: sql`${schema.generationRuns.candidateRevision} + 1`,
      candidateHash: combinedHash,
      candidateJson: payload,
      leaseExpiresAt,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.generationRuns.id, params.runId),
        eq(schema.generationRuns.projectId, params.projectId),
        eq(schema.generationRuns.status, "running"),
        gt(schema.generationRuns.leaseExpiresAt, now)
      )
    )
    .returning({
      candidateRevision: schema.generationRuns.candidateRevision,
    });

  if (updated.length === 0) {
    return { ok: false };
  }

  return {
    ok: true,
    candidateRevision: updated[0].candidateRevision,
    combinedHash,
  };
}

export async function markRunFailed(params: {
  runId: string;
  projectId: string;
  errorCode: string;
  errorMessage: string;
  expectedCandidate?: { candidateRevision: number; candidateHash: string };
}): Promise<boolean> {
  const db = await getDb();
  const now = new Date();
  const safeMsg = sanitizeErrorMessage(params.errorMessage);

  const conditions = [
    eq(schema.generationRuns.id, params.runId),
    eq(schema.generationRuns.projectId, params.projectId),
  ];

  if (params.expectedCandidate) {
    conditions.push(
      eq(schema.generationRuns.status, "validating"),
      eq(schema.generationRuns.candidateRevision, params.expectedCandidate.candidateRevision),
      eq(schema.generationRuns.candidateHash, params.expectedCandidate.candidateHash)
    );
  } else {
    conditions.push(sql`${schema.generationRuns.status} IN ('running', 'validating')`);
  }

  const res = await db
    .update(schema.generationRuns)
    .set({
      status: "failed",
      errorCode: params.errorCode,
      errorMessage: safeMsg,
      finishedAt: now,
      updatedAt: now,
    })
    .where(and(...conditions))
    .returning({ id: schema.generationRuns.id });

  return res.length > 0;
}

export async function commitRunVersion(params: {
  projectId: string;
  sessionId: string;
  runId: string;
  candidateRevision: number;
  candidateHash: string;
  raceChoice?: "A" | "B";
}) {
  const db = await getDb();

  return db.transaction(async (tx) => {
    const projRes = await tx.execute(sql`
      SELECT id, owner_session_id, title, current_version_id
      FROM projects
      WHERE id = ${params.projectId}::uuid
      FOR UPDATE
    `);
    const projRows = Array.isArray(projRes)
      ? (projRes as unknown as Array<{
          id: string;
          owner_session_id: string;
          title: string;
          current_version_id: string | null;
        }>)
      : ((projRes as unknown as {
          rows?: Array<{
            id: string;
            owner_session_id: string;
            title: string;
            current_version_id: string | null;
          }>;
        }).rows ?? []);

    const project = projRows[0];
    if (!project || project.owner_session_id !== params.sessionId) {
      throw new RunConflictError(404, "PROJECT_NOT_FOUND", "项目不存在或无访问权限。");
    }

    const runRes = await tx.execute(sql`
      SELECT id, project_id, base_version_id, status, candidate_revision, candidate_hash,
             candidate_json, result_version_id, lease_expires_at
      FROM generation_runs
      WHERE id = ${params.runId}::uuid AND project_id = ${params.projectId}::uuid
      FOR UPDATE
    `);
    const runRows = Array.isArray(runRes)
      ? (runRes as unknown as Array<{
          id: string;
          project_id: string;
          base_version_id: string | null;
          status: string;
          candidate_revision: number;
          candidate_hash: string | null;
          candidate_json: StoredCandidatePayload | null;
          result_version_id: string | null;
          lease_expires_at: Date | string;
        }>)
      : ((runRes as unknown as {
          rows?: Array<{
            id: string;
            project_id: string;
            base_version_id: string | null;
            status: string;
            candidate_revision: number;
            candidate_hash: string | null;
            candidate_json: StoredCandidatePayload | null;
            result_version_id: string | null;
            lease_expires_at: Date | string;
          }>;
        }).rows ?? []);

    const run = runRows[0];
    if (!run) {
      throw new RunConflictError(404, "RUN_NOT_FOUND", "生成任务不存在。");
    }

    const isRace = Boolean(params.raceChoice && run.candidate_json?.raceVariants);
    const chosenRaceVariant = isRace
      ? run.candidate_json?.raceVariants?.[params.raceChoice!]
      : undefined;

    const expectedHash = isRace ? chosenRaceVariant?.hash : run.candidate_hash;

    // Idempotent retry check
    if (
      run.status === "committed" &&
      run.candidate_revision === params.candidateRevision &&
      expectedHash === params.candidateHash &&
      run.result_version_id
    ) {
      const [existingVersion] = await tx
        .select()
        .from(schema.projectVersions)
        .where(eq(schema.projectVersions.id, run.result_version_id))
        .limit(1);
      return {
        version: existingVersion,
        idempotent: true,
      };
    }

    if (run.status !== "validating") {
      throw new RunConflictError(
        409,
        "INVALID_RUN_STATE",
        `任务当前状态为 ${run.status}，无法提交版本。`
      );
    }

    const leaseExp = new Date(run.lease_expires_at);
    if (leaseExp.getTime() <= Date.now()) {
      await tx
        .update(schema.generationRuns)
        .set({
          status: "expired",
          errorCode: "LEASE_EXPIRED",
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(schema.generationRuns.id, run.id));
      throw new RunConflictError(409, "LEASE_EXPIRED", "校验租约已过期，请重新发起生成。");
    }

    if (
      run.candidate_revision !== params.candidateRevision ||
      !expectedHash ||
      expectedHash !== params.candidateHash
    ) {
      throw new RunConflictError(
        409,
        "CANDIDATE_MISMATCH",
        "候选版本标识不匹配，已拒绝提交过期候选。"
      );
    }

    // NULL-safe CAS on base_version_id
    if ((project.current_version_id ?? null) !== (run.base_version_id ?? null)) {
      throw new RunConflictError(
        409,
        "BASE_VERSION_CONFLICT",
        "项目当前版本已发生变化，已取消冲突提交。"
      );
    }

    const rawArtifact = isRace ? chosenRaceVariant?.artifact : run.candidate_json?.artifact;
    const parsedCandidate = GeneratedAppArtifactSchema.safeParse(rawArtifact);
    if (!parsedCandidate.success) {
      throw new RunConflictError(400, "INVALID_CANDIDATE", "数据库中的候选产物无效。");
    }
    const artifact = parsedCandidate.data;

    const latestVer = await tx
      .select({ versionNum: schema.projectVersions.versionNum })
      .from(schema.projectVersions)
      .where(eq(schema.projectVersions.projectId, params.projectId))
      .orderBy(desc(schema.projectVersions.versionNum))
      .limit(1);

    const nextVersionNum = (latestVer[0]?.versionNum ?? 0) + 1;
    const now = new Date();
    const summaryText = isRace
      ? `[Race 胜出 · ${chosenRaceVariant?.label}] ${artifact.summary}`
      : artifact.summary;

    const [createdVersion] = await tx
      .insert(schema.projectVersions)
      .values({
        projectId: params.projectId,
        parentVersionId: run.base_version_id,
        sourceRunId: run.id,
        versionNum: nextVersionNum,
        summary: summaryText,
        planJson: run.candidate_json?.plan ?? null,
        storageKeys: artifact.storageKeys,
        sourceCode: artifact.code,
        sourceCss: artifact.css,
        runtimeVersion: "1.0",
      })
      .returning();

    const nextTitle =
      nextVersionNum === 1 && (!project.title || project.title === "未命名应用")
        ? artifact.title
        : project.title;

    await tx
      .update(schema.projects)
      .set({
        title: nextTitle,
        currentVersionId: createdVersion.id,
        updatedAt: now,
      })
      .where(eq(schema.projects.id, params.projectId));

    await tx
      .update(schema.generationRuns)
      .set({
        status: "committed",
        resultVersionId: createdVersion.id,
        finishedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.generationRuns.id, run.id));

    await tx.insert(schema.messages).values({
      projectId: params.projectId,
      role: "assistant",
      agentName: "alex",
      content: summaryText,
      metadata: {
        versionId: createdVersion.id,
        versionNum: createdVersion.versionNum,
        plan: run.candidate_json?.plan ?? null,
        storageKeys: artifact.storageKeys,
        raceChoice: params.raceChoice ?? null,
      },
      runId: run.id,
    });

    return {
      version: createdVersion,
      projectTitle: nextTitle,
      idempotent: false,
    };
  });
}

export async function claimRepairRun(params: {
  projectId: string;
  sessionId: string;
  runId: string;
  candidateRevision: number;
  candidateHash: string;
}) {
  const db = await getDb();

  return db.transaction(async (tx) => {
    const [project] = await tx
      .select({ id: schema.projects.id, ownerSessionId: schema.projects.ownerSessionId })
      .from(schema.projects)
      .where(eq(schema.projects.id, params.projectId))
      .limit(1);

    if (!project || project.ownerSessionId !== params.sessionId) {
      throw new RunConflictError(404, "PROJECT_NOT_FOUND", "项目不存在或无访问权限。");
    }

    const now = new Date();
    const newLease = new Date(Date.now() + RUNNING_LEASE_SECONDS * 1000);

    const claimed = await tx
      .update(schema.generationRuns)
      .set({
        status: "running",
        attemptCount: 1,
        leaseExpiresAt: newLease,
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.generationRuns.id, params.runId),
          eq(schema.generationRuns.projectId, params.projectId),
          eq(schema.generationRuns.status, "validating"),
          eq(schema.generationRuns.attemptCount, 0),
          eq(schema.generationRuns.candidateRevision, params.candidateRevision),
          eq(schema.generationRuns.candidateHash, params.candidateHash),
          gt(schema.generationRuns.leaseExpiresAt, now)
        )
      )
      .returning();

    if (claimed.length === 0) {
      throw new RunConflictError(
        409,
        "REPAIR_NOT_ALLOWED",
        "无法发起自动修复：任务状态不合法、租约已过期、候选不匹配或已达 1 次修复上限。"
      );
    }

    const payload = claimed[0].candidateJson as StoredCandidatePayload | null;
    if (!payload?.artifact) {
      throw new RunConflictError(400, "MISSING_CANDIDATE", "缺少待修复的候选代码。");
    }

    return { run: claimed[0], payload };
  });
}

export async function cancelRun(params: {
  projectId: string;
  sessionId: string;
  runId: string;
}) {
  const db = await getDb();

  return db.transaction(async (tx) => {
    const [project] = await tx
      .select({ id: schema.projects.id, ownerSessionId: schema.projects.ownerSessionId })
      .from(schema.projects)
      .where(eq(schema.projects.id, params.projectId))
      .limit(1);

    if (!project || project.ownerSessionId !== params.sessionId) {
      throw new RunConflictError(404, "PROJECT_NOT_FOUND", "项目不存在或无访问权限。");
    }

    const [run] = await tx
      .select()
      .from(schema.generationRuns)
      .where(
        and(
          eq(schema.generationRuns.id, params.runId),
          eq(schema.generationRuns.projectId, params.projectId)
        )
      )
      .limit(1);

    if (!run) {
      throw new RunConflictError(404, "RUN_NOT_FOUND", "任务不存在。");
    }

    if (run.status === "committed") {
      throw new RunConflictError(409, "ALREADY_COMMITTED", "该版本已成功提交，无法取消。", {
        resultVersionId: run.resultVersionId,
      });
    }

    if (run.status === "cancelled" || run.status === "failed" || run.status === "expired") {
      return { status: run.status };
    }

    const now = new Date();
    const updated = await tx
      .update(schema.generationRuns)
      .set({
        status: "cancelled",
        errorCode: "USER_CANCELLED",
        finishedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.generationRuns.id, run.id),
          sql`${schema.generationRuns.status} IN ('running', 'validating')`
        )
      )
      .returning({ status: schema.generationRuns.status });

    if (updated.length === 0) {
      throw new RunConflictError(409, "CONCURRENT_STATE_CHANGE", "任务状态已变更，请刷新确认。");
    }

    return { status: "cancelled" };
  });
}

export async function restoreProjectVersion(params: {
  projectId: string;
  sessionId: string;
  versionId: string;
}) {
  const db = await getDb();

  return db.transaction(async (tx) => {
    const projRes = await tx.execute(sql`
      SELECT id, owner_session_id, current_version_id
      FROM projects
      WHERE id = ${params.projectId}::uuid
      FOR UPDATE
    `);
    const projRows = Array.isArray(projRes)
      ? (projRes as unknown as Array<{
          id: string;
          owner_session_id: string;
          current_version_id: string | null;
        }>)
      : ((projRes as unknown as {
          rows?: Array<{
            id: string;
            owner_session_id: string;
            current_version_id: string | null;
          }>;
        }).rows ?? []);

    const project = projRows[0];
    if (!project || project.owner_session_id !== params.sessionId) {
      throw new RunConflictError(404, "PROJECT_NOT_FOUND", "项目不存在或无访问权限。");
    }

    await expireStaleRunsInTx(tx, params.projectId);

    const activeRuns = await tx
      .select({ id: schema.generationRuns.id })
      .from(schema.generationRuns)
      .where(
        and(
          eq(schema.generationRuns.projectId, params.projectId),
          sql`${schema.generationRuns.status} IN ('running', 'validating')`
        )
      )
      .limit(1);

    if (activeRuns.length > 0) {
      throw new RunConflictError(
        409,
        "ACTIVE_RUN_EXISTS",
        "项目正在生成中，请先等待完成或取消当前任务后再回滚版本。"
      );
    }

    const [version] = await tx
      .select()
      .from(schema.projectVersions)
      .where(
        and(
          eq(schema.projectVersions.id, params.versionId),
          eq(schema.projectVersions.projectId, params.projectId)
        )
      )
      .limit(1);

    if (!version) {
      throw new RunConflictError(404, "VERSION_NOT_FOUND", "目标版本不存在。");
    }

    await tx
      .update(schema.projects)
      .set({ currentVersionId: version.id, updatedAt: new Date() })
      .where(eq(schema.projects.id, params.projectId));

    return version;
  });
}
