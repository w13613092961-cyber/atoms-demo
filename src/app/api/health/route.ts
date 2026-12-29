import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { jsonNoStore } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    await db.execute(sql`SELECT 1`);
    return jsonNoStore({
      ok: true,
      db: process.env.DATABASE_URL ? "postgres" : "pglite-dev",
      llmConfigured: Boolean(process.env.LLM_API_KEY?.trim()),
      runtimeVersion: "1.0",
    });
  } catch (err) {
    return jsonNoStore(
      {
        ok: false,
        error: "HEALTH_CHECK_FAILED",
        message: err instanceof Error ? err.message : "Database unavailable",
      },
      { status: 500 }
    );
  }
}
