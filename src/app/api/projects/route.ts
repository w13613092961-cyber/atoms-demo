import { desc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { assertSameOrigin, getOrCreateSession, jsonNoStore } from "@/lib/auth/session";
import { RECOMMENDED_PROMPTS, SHOWCASE_TEMPLATES } from "@/lib/showcase/registry";

export const dynamic = "force-dynamic";

const CreateProjectSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
});

export async function GET(req: NextRequest) {
  const sessionCtx = await getOrCreateSession(req);
  const db = await getDb();

  const rows = await db
    .select({
      id: schema.projects.id,
      title: schema.projects.title,
      currentVersionId: schema.projects.currentVersionId,
      forkedFromType: schema.projects.forkedFromType,
      createdAt: schema.projects.createdAt,
      updatedAt: schema.projects.updatedAt,
    })
    .from(schema.projects)
    .where(eq(schema.projects.ownerSessionId, sessionCtx.sessionId))
    .orderBy(desc(schema.projects.updatedAt))
    .limit(50);

  return jsonNoStore(
    {
      projects: rows,
      recommendedPrompts: RECOMMENDED_PROMPTS,
      showcases: SHOWCASE_TEMPLATES.map((s) => ({
        templateId: s.templateId,
        title: s.title,
        subtitle: s.subtitle,
        badge: s.badge,
      })),
    },
    undefined,
    sessionCtx
  );
}

export async function POST(req: NextRequest) {
  const csrfErr = assertSameOrigin(req);
  if (csrfErr) return csrfErr;

  const sessionCtx = await getOrCreateSession(req);

  let body: unknown = {};
  try {
    const text = await req.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return jsonNoStore({ error: "INVALID_JSON", message: "请求体不是有效 JSON。" }, { status: 400 }, sessionCtx);
  }

  const parsed = CreateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore({ error: "INVALID_INPUT", message: "项目名称长度需在 1-80 字符内。" }, { status: 400 }, sessionCtx);
  }

  const db = await getDb();
  const [created] = await db
    .insert(schema.projects)
    .values({
      ownerSessionId: sessionCtx.sessionId,
      title: parsed.data.title || "未命名应用",
    })
    .returning();

  return jsonNoStore({ project: created }, { status: 201 }, sessionCtx);
}
