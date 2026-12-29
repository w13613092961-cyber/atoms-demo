export interface SseEvent {
  type: string;
  [key: string]: unknown;
}

/**
 * Consumes a POST Server-Sent Events stream using fetch + ReadableStream + TextDecoder({ stream: true }).
 * Handles multi-event chunks, split events across chunks, and multi-byte UTF-8 boundaries safely.
 */
export async function consumePostSse(params: {
  url: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  onEvent: (event: SseEvent) => void;
}): Promise<{ ok: boolean; status: number; errorPayload?: Record<string, unknown> }> {
  const res = await fetch(params.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params.body),
    signal: params.signal,
  });

  if (!res.ok) {
    let errorPayload: Record<string, unknown> = {};
    try {
      errorPayload = (await res.json()) as Record<string, unknown>;
    } catch {
      errorPayload = { message: `请求失败 (HTTP ${res.status})` };
    }
    return { ok: false, status: res.status, errorPayload };
  }

  if (!res.body) {
    return { ok: false, status: 500, errorPayload: { message: "服务端未返回流式响应体。" } };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const flushFrames = () => {
    const normalized = buffer.replace(/\r\n/g, "\n");
    const parts = normalized.split("\n\n");
    buffer = parts.pop() ?? "";

    for (const frame of parts) {
      const dataLines: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      if (dataLines.length === 0) continue;
      const rawJson = dataLines.join("\n");
      try {
        const parsed = JSON.parse(rawJson) as SseEvent;
        if (parsed && typeof parsed.type === "string") {
          params.onEvent(parsed);
        }
      } catch {
        // Ignore malformed non-JSON frame
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      flushFrames();
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      buffer += "\n\n";
      flushFrames();
    }
  } finally {
    reader.releaseLock();
  }

  return { ok: true, status: res.status };
}
