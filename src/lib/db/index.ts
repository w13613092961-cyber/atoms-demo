import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type AppDb = PostgresJsDatabase<typeof schema>;

const BOOTSTRAP_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    current_version_id UUID,
    forked_from_type TEXT,
    forked_from_ref TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_session_id, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS project_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    parent_version_id UUID,
    source_run_id UUID UNIQUE,
    version_num INT NOT NULL,
    summary TEXT NOT NULL,
    plan_json JSONB,
    storage_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
    source_code TEXT NOT NULL,
    source_css TEXT NOT NULL DEFAULT '',
    runtime_version TEXT NOT NULL DEFAULT '1.0',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, version_num)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_versions_project ON project_versions(project_id, version_num DESC)`,
  `CREATE TABLE IF NOT EXISTS generation_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    base_version_id UUID,
    status TEXT NOT NULL,
    attempt_count INT NOT NULL DEFAULT 0,
    candidate_revision INT NOT NULL DEFAULT 0,
    candidate_hash TEXT,
    candidate_json JSONB,
    error_code TEXT,
    error_message TEXT,
    result_version_id UUID,
    lease_expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_runs_single_active ON generation_runs(project_id) WHERE status IN ('running', 'validating')`,
  `CREATE INDEX IF NOT EXISTS idx_runs_project_created ON generation_runs(project_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    agent_name TEXT,
    content TEXT NOT NULL,
    metadata JSONB,
    run_id UUID REFERENCES generation_runs(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_project ON messages(project_id, created_at ASC)`,
  `CREATE TABLE IF NOT EXISTS shares (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    version_id UUID NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shares_project ON shares(project_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS app_data (
    namespace TEXT NOT NULL,
    key TEXT NOT NULL,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (namespace, key)
  )`,
  `CREATE TABLE IF NOT EXISTS rate_limit_buckets (
    scope TEXT NOT NULL,
    subject_hash TEXT NOT NULL,
    window_start TIMESTAMPTZ NOT NULL,
    window_seconds INT NOT NULL,
    used INT NOT NULL DEFAULT 0,
    PRIMARY KEY (scope, subject_hash, window_start, window_seconds)
  )`,
];

declare global {
  // eslint-disable-next-line no-var
  var __atomsDbPromise: Promise<AppDb> | undefined;
}

async function createDbInstance(): Promise<AppDb> {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  if (!databaseUrl) {
    const allowEmbeddedPglite = process.env.ALLOW_EMBEDDED_PGLITE === "true";
    if (process.env.NODE_ENV === "production" && !allowEmbeddedPglite) {
      throw new Error(
        "DATABASE_URL is required in production unless ALLOW_EMBEDDED_PGLITE=true is explicitly set for single-node deployment."
      );
    }

    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle: drizzlePglite } = await import("drizzle-orm/pglite");
    const dataDir = path.join(process.cwd(), ".data", "pglite");
    fs.mkdirSync(dataDir, { recursive: true });
    const client = new PGlite(dataDir);
    await client.waitReady;
    const db = drizzlePglite(client, { schema }) as unknown as AppDb;
    for (const stmt of BOOTSTRAP_STATEMENTS) {
      await db.execute(sql.raw(stmt));
    }
    return db;
  }

  const pgClient = postgres(databaseUrl, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 15,
    prepare: false,
  });
  const db = drizzlePostgres(pgClient, { schema });
  for (const stmt of BOOTSTRAP_STATEMENTS) {
    await db.execute(sql.raw(stmt));
  }
  return db;
}

export async function getDb(): Promise<AppDb> {
  if (!globalThis.__atomsDbPromise) {
    globalThis.__atomsDbPromise = createDbInstance().catch((err) => {
      globalThis.__atomsDbPromise = undefined;
      throw err;
    });
  }
  return globalThis.__atomsDbPromise;
}

export { schema };
