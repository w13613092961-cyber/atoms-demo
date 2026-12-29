import { NextRequest } from "next/server";
import { getOrCreateSession, jsonNoStore } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sessionCtx = await getOrCreateSession(req);
  return jsonNoStore({ ok: true, isNew: sessionCtx.isNew }, undefined, sessionCtx);
}

export async function POST(req: NextRequest) {
  const sessionCtx = await getOrCreateSession(req);
  return jsonNoStore({ ok: true, isNew: sessionCtx.isNew }, undefined, sessionCtx);
}
