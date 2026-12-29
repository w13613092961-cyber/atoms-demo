import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

export const MAX_VALUE_BYTES = 16 * 1024; // 16 KB UTF-8
export const MAX_KEYS_PER_NAMESPACE = 50;
export const KEY_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export function isValidDataKey(key: string): boolean {
  return KEY_REGEX.test(key);
}

export class AppDataError extends Error {
  constructor(
    public readonly code: "INVALID_KEY" | "VALUE_TOO_LARGE" | "QUOTA_EXCEEDED" | "INVALID_VALUE",
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export async function getAppDataKey(namespace: string, key: string): Promise<unknown | null> {
  if (!isValidDataKey(key)) {
    throw new AppDataError("INVALID_KEY", 400, "数据 key 格式非法（仅允许 1-64 位字母、数字、下划线或短横线）。");
  }
  const db = await getDb();
  const [row] = await db
    .select({ value: schema.appData.value })
    .from(schema.appData)
    .where(and(eq(schema.appData.namespace, namespace), eq(schema.appData.key, key)))
    .limit(1);

  return row ? row.value : null;
}

export async function setAppDataKey(
  namespace: string,
  key: string,
  value: unknown
): Promise<void> {
  if (!isValidDataKey(key)) {
    throw new AppDataError("INVALID_KEY", 400, "数据 key 格式非法（仅允许 1-64 位字母、数字、下划线或短横线）。");
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new AppDataError("INVALID_VALUE", 400, "数据值必须可序列化为 JSON。");
  }
  if (serialized === undefined) {
    throw new AppDataError("INVALID_VALUE", 400, "数据值不能为空或 undefined。");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_VALUE_BYTES) {
    throw new AppDataError(
      "VALUE_TOO_LARGE",
      400,
      `单条数据体积超过 ${MAX_VALUE_BYTES / 1024}KB UTF-8 上限。`
    );
  }

  const db = await getDb();

  await db.transaction(async (tx) => {
    // Serialize new-key quota enforcement per namespace using PostgreSQL transaction advisory lock.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${namespace}))`);

    const existing = await tx
      .select({ key: schema.appData.key })
      .from(schema.appData)
      .where(and(eq(schema.appData.namespace, namespace), eq(schema.appData.key, key)))
      .limit(1);

    if (existing.length > 0) {
      await tx
        .update(schema.appData)
        .set({ value: value as Record<string, unknown>, updatedAt: new Date() })
        .where(and(eq(schema.appData.namespace, namespace), eq(schema.appData.key, key)));
      return;
    }

    const countRes = await tx.execute(sql`
      SELECT COUNT(*)::int AS cnt FROM app_data WHERE namespace = ${namespace}
    `);
    const rows = Array.isArray(countRes)
      ? (countRes as unknown as Array<{ cnt: number }>)
      : ((countRes as unknown as { rows?: Array<{ cnt: number }> }).rows ?? []);
    const currentCount = Number(rows[0]?.cnt ?? 0);

    if (currentCount >= MAX_KEYS_PER_NAMESPACE) {
      throw new AppDataError(
        "QUOTA_EXCEEDED",
        400,
        `当前应用数据空间已达到 ${MAX_KEYS_PER_NAMESPACE} 个 key 的上限。`
      );
    }

    await tx.insert(schema.appData).values({
      namespace,
      key,
      value: value as Record<string, unknown>,
      updatedAt: new Date(),
    });
  });
}

export async function removeAppDataKey(namespace: string, key: string): Promise<void> {
  if (!isValidDataKey(key)) {
    throw new AppDataError("INVALID_KEY", 400, "数据 key 格式非法。");
  }
  const db = await getDb();
  await db
    .delete(schema.appData)
    .where(and(eq(schema.appData.namespace, namespace), eq(schema.appData.key, key)));
}

export async function resetAppDataNamespace(namespace: string): Promise<void> {
  const db = await getDb();
  await db.delete(schema.appData).where(eq(schema.appData.namespace, namespace));
}

export async function seedAppData(
  namespace: string,
  records: Record<string, unknown>
): Promise<void> {
  for (const [key, value] of Object.entries(records)) {
    await setAppDataKey(namespace, key, value);
  }
}
