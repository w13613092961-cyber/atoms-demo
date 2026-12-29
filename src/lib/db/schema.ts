import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  integer,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
  unique,
  primaryKey,
} from "drizzle-orm/pg-core";

export const sessions = pgTable("sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerSessionId: uuid("owner_session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    currentVersionId: uuid("current_version_id"),
    forkedFromType: text("forked_from_type"), // 'showcase' | 'share' | null
    forkedFromRef: text("forked_from_ref"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_projects_owner").on(table.ownerSessionId, table.updatedAt),
  ]
);

export const projectVersions = pgTable(
  "project_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    parentVersionId: uuid("parent_version_id"),
    sourceRunId: uuid("source_run_id").unique(),
    versionNum: integer("version_num").notNull(),
    summary: text("summary").notNull(),
    planJson: jsonb("plan_json"),
    storageKeys: jsonb("storage_keys").$type<string[]>().default([]).notNull(),
    sourceCode: text("source_code").notNull(),
    sourceCss: text("source_css").default("").notNull(),
    runtimeVersion: text("runtime_version").default("1.0").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("uq_project_version_num").on(table.projectId, table.versionNum),
    index("idx_versions_project").on(table.projectId, table.versionNum),
  ]
);

export const generationRuns = pgTable(
  "generation_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    baseVersionId: uuid("base_version_id"),
    status: text("status").notNull(), // 'running' | 'validating' | 'committed' | 'failed' | 'cancelled' | 'expired'
    attemptCount: integer("attempt_count").default(0).notNull(),
    candidateRevision: integer("candidate_revision").default(0).notNull(),
    candidateHash: text("candidate_hash"),
    candidateJson: jsonb("candidate_json"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    resultVersionId: uuid("result_version_id"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("idx_runs_single_active")
      .on(table.projectId)
      .where(sql`${table.status} IN ('running', 'validating')`),
    index("idx_runs_project_created").on(table.projectId, table.createdAt),
  ]
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // 'user' | 'assistant'
    agentName: text("agent_name"), // 'planner' | 'builder' | 'fixer' | null
    content: text("content").notNull(),
    metadata: jsonb("metadata"),
    runId: uuid("run_id").references(() => generationRuns.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_messages_project").on(table.projectId, table.createdAt)]
);

export const shares = pgTable(
  "shares",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull().unique(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => projectVersions.id, { onDelete: "cascade" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_shares_project").on(table.projectId, table.createdAt)]
);

export const appData = pgTable(
  "app_data",
  {
    namespace: text("namespace").notNull(),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.namespace, table.key] })]
);

export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    scope: text("scope").notNull(),
    subjectHash: text("subject_hash").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    windowSeconds: integer("window_seconds").notNull(),
    used: integer("used").default(0).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.scope, table.subjectHash, table.windowStart, table.windowSeconds],
    }),
  ]
);

export type SessionRow = typeof sessions.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type ProjectVersionRow = typeof projectVersions.$inferSelect;
export type GenerationRunRow = typeof generationRuns.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type ShareRow = typeof shares.$inferSelect;
