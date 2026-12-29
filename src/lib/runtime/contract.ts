import crypto from "node:crypto";
import * as Babel from "@babel/standalone";
import { z } from "zod";

export const MAX_PROMPT_CHARS = 3000;
export const MAX_CODE_BYTES = 120 * 1024; // 120 KB
export const MAX_CSS_BYTES = 40 * 1024; // 40 KB
export const MAX_ERROR_CHARS = 1500;

export const PlannerOutputSchema = z.object({
  title: z.string().trim().min(1).max(80),
  tasks: z.array(z.string().trim().min(1).max(160)).min(1).max(6),
});

export type PlannerOutput = z.infer<typeof PlannerOutputSchema>;

export const GeneratedAppArtifactSchema = z.object({
  title: z.string().trim().min(1).max(80),
  summary: z.string().trim().min(1).max(240),
  storageKeys: z
    .array(z.string().trim().regex(/^[a-zA-Z0-9_-]{1,64}$/))
    .max(20)
    .default([]),
  code: z.string().min(20),
  css: z.string().default(""),
});

export type GeneratedAppArtifact = z.infer<typeof GeneratedAppArtifactSchema>;

export function computeCandidateHash(code: string, css: string): string {
  return crypto
    .createHash("sha256")
    .update(`code:${code}\n---css---\n${css}`, "utf8")
    .digest("hex");
}

export function sanitizeErrorMessage(raw: unknown): string {
  const str = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : String(raw ?? "");
  return str
    .replace(/sk-[a-zA-Z0-9_-]{12,}/g, "[REDACTED_KEY]")
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DB_URL]")
    .slice(0, MAX_ERROR_CHARS);
}

const REPAIRABLE_ERROR_CODES = new Set([
  "SCHEMA_INVALID",
  "CONTRACT_VIOLATION",
  "COMPILE_ERROR",
  "EVAL_ERROR",
  "INIT_RUNTIME_ERROR",
]);

export function isRepairableErrorCode(code: string): boolean {
  return REPAIRABLE_ERROR_CODES.has(code);
}

const FORBIDDEN_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brequire\s*\(/, reason: "禁止使用 require()。" },
  { pattern: /\bimport\s*\(/, reason: "禁止使用动态 import()。" },
  { pattern: /\bwindow\s*\.\s*(parent|top|opener)\b/, reason: "禁止访问父窗口对象。" },
  { pattern: /\bdocument\s*\.\s*cookie\b/, reason: "禁止访问 document.cookie。" },
  { pattern: /\b(localStorage|sessionStorage)\b/, reason: "请使用 window.atomsDB 代替 localStorage/sessionStorage。" },
  { pattern: /\bXMLHttpRequest\b/, reason: "禁止直接发起外部网络请求。" },
];

export interface ContractValidationResult {
  ok: boolean;
  errorCode?: "CONTRACT_VIOLATION" | "COMPILE_ERROR";
  errorMessage?: string;
}

/**
 * Validates Runtime v1 contract on the server using Babel's script parser + forbidden API checks.
 * Because sourceType is 'script', any ES module `import` / `export` statement fails parsing deterministically.
 */
export function validateAppContract(code: string, css: string): ContractValidationResult {
  if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) {
    return {
      ok: false,
      errorCode: "CONTRACT_VIOLATION",
      errorMessage: `App.jsx 体积超过 ${MAX_CODE_BYTES / 1024}KB 上限。`,
    };
  }
  if (Buffer.byteLength(css, "utf8") > MAX_CSS_BYTES) {
    return {
      ok: false,
      errorCode: "CONTRACT_VIOLATION",
      errorMessage: `styles.css 体积超过 ${MAX_CSS_BYTES / 1024}KB 上限。`,
    };
  }

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(code)) {
      return {
        ok: false,
        errorCode: "CONTRACT_VIOLATION",
        errorMessage: `违反 Runtime v1 契约：${rule.reason}`,
      };
    }
  }

  if (!/\b(?:function\s+App\b|(?:const|let|var)\s+App\s*=)/.test(code)) {
    return {
      ok: false,
      errorCode: "CONTRACT_VIOLATION",
      errorMessage: "缺少顶层入口组件定义：必须声明 function App() 或 const App = ...。",
    };
  }

  try {
    Babel.transform(code, {
      filename: "App.jsx",
      sourceType: "script",
      presets: [["react", { runtime: "classic" }]],
    });
  } catch (err) {
    return {
      ok: false,
      errorCode: "COMPILE_ERROR",
      errorMessage: sanitizeErrorMessage(err),
    };
  }

  return { ok: true };
}
