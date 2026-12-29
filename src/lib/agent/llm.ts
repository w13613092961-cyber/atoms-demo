import OpenAI from "openai";
import { consumeGlobalLlmCall } from "@/lib/rate-limit";
import { sanitizeErrorMessage } from "@/lib/runtime/contract";

export class LlmServiceError extends Error {
  constructor(
    public readonly code: "LLM_UNAVAILABLE" | "RATE_LIMITED" | "LLM_TIMEOUT" | "SCHEMA_INVALID",
    message: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
  }
}

function getClientAndConfig() {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!apiKey) {
    throw new LlmServiceError(
      "LLM_UNAVAILABLE",
      "服务端尚未配置 LLM_API_KEY，请先在环境变量中配置 OpenAI 兼容模型密钥。"
    );
  }
  const baseURL = (process.env.LLM_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = process.env.LLM_MODEL?.trim() || "gpt-4.1";
  const plannerModel = process.env.LLM_PLANNER_MODEL?.trim() || model;
  const wireApi = (process.env.LLM_WIRE_API?.trim() || "chat").toLowerCase();

  const client = new OpenAI({
    apiKey,
    baseURL,
    maxRetries: 0, // Strictly 0 so SDK never bypasses global LLM call quota
    timeout: 90_000,
  });

  return { client, apiKey, baseURL, model, plannerModel, wireApi };
}

export function extractJsonFromText(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new LlmServiceError("SCHEMA_INVALID", "模型返回内容为空，未输出有效 JSON。");
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch?.[1]) {
      try {
        return JSON.parse(fenceMatch[1].trim());
      } catch {
        // fall through
      }
    }
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      } catch {
        // fall through
      }
    }
    throw new LlmServiceError(
      "SCHEMA_INVALID",
      "模型输出的 JSON 不完整或格式有误（可能是输出长度截断），请点击重试。"
    );
  }
}

async function callResponsesApiStream(params: {
  baseURL: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  signal?: AbortSignal;
  onDelta?: (totalChars: number) => void;
}): Promise<string> {
  const res = await fetch(`${params.baseURL}/responses`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      model: params.model,
      instructions: params.systemPrompt,
      input: params.userPrompt,
      max_output_tokens: params.maxTokens,
      stream: true,
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ${text.slice(0, 400)}`);
  }
  if (!res.body) {
    throw new Error("Responses API 未返回流式响应体");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let fullText = "";
  let lastReported = 0;

  try {
    while (true) {
      if (params.signal?.aborted) throw new Error("ABORTED");
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.replace(/\r\n/g, "\n").split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const dataLines = frame
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart());
        if (dataLines.length === 0) continue;
        const raw = dataLines.join("\n");
        if (raw === "[DONE]") continue;
        try {
          const evt = JSON.parse(raw) as { type?: string; delta?: string; response?: { output_text?: string } };
          if (evt.type === "response.output_text.delta" && typeof evt.delta === "string") {
            fullText += evt.delta;
            if (params.onDelta && fullText.length - lastReported >= 60) {
              lastReported = fullText.length;
              params.onDelta(fullText.length);
            }
          } else if (
            evt.type === "response.completed" &&
            !fullText &&
            typeof evt.response?.output_text === "string"
          ) {
            fullText = evt.response.output_text;
          }
        } catch {
          // ignore non-json SSE line
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (params.onDelta && fullText.length > lastReported) {
    params.onDelta(fullText.length);
  }
  return fullText;
}

export async function callLlmStream(params: {
  role: "planner" | "builder" | "fixer";
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  signal?: AbortSignal;
  onDelta?: (totalChars: number) => void;
}): Promise<string> {
  // Atomically pre-reserve global outbound LLM call budget BEFORE calling provider.
  const budget = await consumeGlobalLlmCall();
  if (!budget.allowed) {
    throw new LlmServiceError(
      "RATE_LIMITED",
      "今日全站 AI 模型调用额度已用尽，请稍后再试；您仍可继续使用已有应用与精选案例。",
      budget.retryAfterSeconds
    );
  }

  const { client, apiKey, baseURL, model, plannerModel, wireApi } = getClientAndConfig();
  const targetModel = params.role === "planner" ? plannerModel : model;

  try {
    if (wireApi === "responses") {
      return await callResponsesApiStream({
        baseURL,
        apiKey,
        model: targetModel,
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
        maxTokens: params.maxTokens,
        signal: params.signal,
        onDelta: params.onDelta,
      });
    }

    const stream = await client.chat.completions.create(
      {
        model: targetModel,
        stream: true,
        temperature: params.role === "planner" ? 0.2 : 0.3,
        max_tokens: params.maxTokens,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: params.systemPrompt },
          { role: "user", content: params.userPrompt },
        ],
      },
      { signal: params.signal }
    );

    let fullText = "";
    let progressChars = 0;
    let lastReported = 0;

    for await (const chunk of stream) {
      if (params.signal?.aborted) {
        throw new Error("ABORTED");
      }
      const deltaObj = chunk.choices[0]?.delta as
        | { content?: string | null; reasoning_content?: string | null }
        | undefined;
      const contentDelta = deltaObj?.content ?? "";
      const reasoningDelta = deltaObj?.reasoning_content ?? "";
      if (contentDelta) {
        fullText += contentDelta;
      }
      if (contentDelta || reasoningDelta) {
        progressChars += contentDelta.length + reasoningDelta.length;
        if (params.onDelta && progressChars - lastReported >= 60) {
          lastReported = progressChars;
          params.onDelta(progressChars);
        }
      }
    }

    if (params.onDelta && progressChars > lastReported) {
      params.onDelta(progressChars);
    }

    return fullText;
  } catch (err) {
    if (params.signal?.aborted || (err instanceof Error && err.message === "ABORTED")) {
      throw err;
    }
    const msg = sanitizeErrorMessage(err);
    if (/timeout|timed out|ETIMEDOUT/i.test(msg)) {
      throw new LlmServiceError("LLM_TIMEOUT", `模型响应超时：${msg}`);
    }
    throw new LlmServiceError("LLM_UNAVAILABLE", `模型调用失败：${msg}`);
  }
}
