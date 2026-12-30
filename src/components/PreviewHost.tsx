"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import {
  buildTrustedBootstrapSrcdoc,
  loadLocalRuntimeBundle,
  type RuntimeAuditReport,
} from "@/lib/runtime/sandbox";

export type { RuntimeAuditReport };

const DELETED_SENTINEL = Symbol("ATOMS_OVERLAY_DELETED");

export interface SelectedElementInfo {
  tagName: string;
  text?: string;
  className?: string;
  id?: string;
}

export interface RuntimeErrorPayload {
  errorCode: string;
  phase: string;
  message: string;
  candidateRevision: number;
  candidateHash: string;
}

export interface PreviewHostProps {
  /** Base resource-scoped data endpoint, e.g. `/api/projects/${id}/data` */
  dataBaseUrl: string;
  sourceCode: string;
  sourceCss: string;
  mode: "live" | "preflight";
  candidateRevision?: number;
  candidateHash?: string;
  viewport?: "desktop" | "mobile";
  reloadNonce?: number;
  hidden?: boolean;
  selectMode?: boolean;
  onElementSelected?: (el: SelectedElementInfo) => void;
  onAudit?: (report: RuntimeAuditReport) => void;
  onReady?: (info: { candidateRevision: number; candidateHash: string }) => void;
  onError?: (err: RuntimeErrorPayload) => void;
  onShareRevoked?: () => void;
}

function mapPhaseToErrorCode(phase: string): string {
  if (phase === "compile") return "COMPILE_ERROR";
  if (phase === "eval") return "EVAL_ERROR";
  if (phase === "init") return "INIT_RUNTIME_ERROR";
  return "RUNTIME_ERROR";
}

export function PreviewHost({
  dataBaseUrl,
  sourceCode,
  sourceCss,
  mode,
  candidateRevision = 0,
  candidateHash = "",
  viewport = "desktop",
  reloadNonce = 0,
  hidden = false,
  selectMode = false,
  onElementSelected,
  onAudit,
  onReady,
  onError,
  onShareRevoked,
}: PreviewHostProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const portRef = useRef<MessagePort | null>(null);
  const [sandboxFrame, setSandboxFrame] = useState<{ instanceId: string; html: string } | null>(
    null
  );
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadingText, setLoadingText] = useState<string>("正在加载隔离沙箱运行时...");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localReload, setLocalReload] = useState(0);

  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);
  const onShareRevokedRef = useRef(onShareRevoked);
  const onElementSelectedRef = useRef(onElementSelected);
  const onAuditRef = useRef(onAudit);
  const selectModeRef = useRef(selectMode);
  onReadyRef.current = onReady;
  onErrorRef.current = onError;
  onShareRevokedRef.current = onShareRevoked;
  onElementSelectedRef.current = onElementSelected;
  onAuditRef.current = onAudit;
  selectModeRef.current = selectMode;

  useEffect(() => {
    if (portRef.current && status === "ready") {
      try {
        portRef.current.postMessage({ type: "SET_SELECT_MODE", enabled: selectMode });
      } catch {
        // port closed
      }
    }
  }, [selectMode, status]);

  useEffect(() => {
    let cancelled = false;
    let activePort: MessagePort | null = null;
    let initTimer: ReturnType<typeof setTimeout> | null = null;
    let readyReported = false;
    const instanceId = `inst_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    const overlay = new Map<string, unknown>();

    setStatus("loading");
    setLoadingText("正在加载隔离沙箱运行时...");
    setErrorMsg(null);
    setSandboxFrame(null);

    async function handleDbMessage(
      port: MessagePort,
      msg: { type: string; requestId: string; key: string; value?: unknown }
    ) {
      const reply = (ok: boolean, value?: unknown, error?: string) => {
        try {
          port.postMessage({ type: "DB_RES", requestId: msg.requestId, ok, value, error });
        } catch {
          // Port closed
        }
      };

      const encodedKey = encodeURIComponent(msg.key);
      const url = `${dataBaseUrl}/${encodedKey}`;

      try {
        if (mode === "preflight") {
          if (msg.type === "DB_GET") {
            if (overlay.has(msg.key)) {
              const v = overlay.get(msg.key);
              reply(true, v === DELETED_SENTINEL ? null : v);
              return;
            }
            const res = await fetch(url, { cache: "no-store" });
            if (!res.ok) {
              reply(true, null);
              return;
            }
            const data = (await res.json()) as { value?: unknown };
            reply(true, data.value ?? null);
            return;
          }
          if (msg.type === "DB_SET") {
            overlay.set(msg.key, msg.value);
            reply(true, true);
            return;
          }
          if (msg.type === "DB_REMOVE") {
            overlay.set(msg.key, DELETED_SENTINEL);
            reply(true, true);
            return;
          }
        }

        if (msg.type === "DB_GET") {
          const res = await fetch(url, { cache: "no-store" });
          if (res.status === 410) {
            onShareRevokedRef.current?.();
            reply(false, undefined, "分享链接已被作者撤销");
            return;
          }
          if (!res.ok) {
            const errBody = (await res.json().catch(() => ({}))) as { message?: string };
            reply(false, undefined, errBody.message || `读取失败 (${res.status})`);
            return;
          }
          const data = (await res.json()) as { value?: unknown };
          reply(true, data.value ?? null);
          return;
        }

        if (msg.type === "DB_SET") {
          const res = await fetch(url, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ value: msg.value }),
          });
          if (res.status === 410) {
            onShareRevokedRef.current?.();
            reply(false, undefined, "分享链接已被作者撤销");
            return;
          }
          if (!res.ok) {
            const errBody = (await res.json().catch(() => ({}))) as { message?: string };
            reply(false, undefined, errBody.message || `保存失败 (${res.status})`);
            return;
          }
          reply(true, true);
          return;
        }

        if (msg.type === "DB_REMOVE") {
          const res = await fetch(url, { method: "DELETE" });
          if (res.status === 410) {
            onShareRevokedRef.current?.();
            reply(false, undefined, "分享链接已被作者撤销");
            return;
          }
          if (!res.ok) {
            const errBody = (await res.json().catch(() => ({}))) as { message?: string };
            reply(false, undefined, errBody.message || `删除失败 (${res.status})`);
            return;
          }
          reply(true, true);
        }
      } catch (err) {
        reply(false, undefined, err instanceof Error ? err.message : "网络请求异常");
      }
    }

    function onWindowMessage(ev: MessageEvent) {
      if (cancelled) return;
      const iframe = iframeRef.current;
      if (!iframe || ev.source !== iframe.contentWindow) return;
      const msg = ev.data as { type?: string; instanceId?: string } | null;
      if (!msg || msg.type !== "BOOTSTRAP_READY" || msg.instanceId !== instanceId) return;

      window.removeEventListener("message", onWindowMessage);

      const channel = new MessageChannel();
      activePort = channel.port1;
      portRef.current = activePort;
      activePort.onmessage = (portEv: MessageEvent) => {
        if (cancelled) return;
        const pmsg = portEv.data as Record<string, unknown> | null;
        if (!pmsg || typeof pmsg.type !== "string") return;

        if (pmsg.type === "PORT_READY" && pmsg.instanceId === instanceId) {
          activePort?.postMessage({
            type: "LOAD_CANDIDATE",
            instanceId,
            candidateRevision,
            candidateHash,
            code: sourceCode,
            css: sourceCss,
          });
          return;
        }

        if (pmsg.type === "RUNTIME_READY" && pmsg.instanceId === instanceId) {
          if (readyReported) return;
          readyReported = true;
          if (initTimer) {
            clearTimeout(initTimer);
            initTimer = null;
          }
          setStatus("ready");
          if (selectModeRef.current) {
            activePort?.postMessage({ type: "SET_SELECT_MODE", enabled: true });
          }
          onReadyRef.current?.({
            candidateRevision: Number(pmsg.candidateRevision ?? candidateRevision),
            candidateHash: String(pmsg.candidateHash ?? candidateHash),
          });
          return;
        }

        if (pmsg.type === "ELEMENT_SELECTED" && pmsg.instanceId === instanceId) {
          const el = pmsg.element as SelectedElementInfo | undefined;
          if (el && el.tagName) {
            onElementSelectedRef.current?.(el);
          }
          return;
        }

        if (pmsg.type === "RUNTIME_AUDIT" && pmsg.instanceId === instanceId) {
          const audit = pmsg.audit as RuntimeAuditReport | undefined;
          if (audit && typeof audit.score === "number") {
            onAuditRef.current?.(audit);
          }
          return;
        }

        if (pmsg.type === "RUNTIME_ERROR" && pmsg.instanceId === instanceId) {
          const phase = String(pmsg.phase ?? "runtime");
          const message = String(pmsg.message ?? "应用运行异常");
          const isInitFailure =
            !readyReported || phase === "compile" || phase === "eval" || phase === "init";
          if (isInitFailure) {
            if (initTimer) {
              clearTimeout(initTimer);
              initTimer = null;
            }
            setStatus("error");
            setErrorMsg(message);
            onErrorRef.current?.({
              errorCode: mapPhaseToErrorCode(phase),
              phase,
              message,
              candidateRevision: Number(pmsg.candidateRevision ?? candidateRevision),
              candidateHash: String(pmsg.candidateHash ?? candidateHash),
            });
          }
          return;
        }

        if (
          (pmsg.type === "DB_GET" || pmsg.type === "DB_SET" || pmsg.type === "DB_REMOVE") &&
          activePort
        ) {
          void handleDbMessage(activePort, {
            type: pmsg.type,
            requestId: String(pmsg.requestId ?? ""),
            key: String(pmsg.key ?? ""),
            value: pmsg.value,
          });
        }
      };
      activePort.start();

      iframe.contentWindow?.postMessage(
        { type: "INIT_PORT", instanceId, mode },
        "*",
        [channel.port2]
      );
    }

    window.addEventListener("message", onWindowMessage);

    loadLocalRuntimeBundle()
      .then((bundle) => {
        if (cancelled) return;
        setLoadingText("正在编译并启动应用...");
        const html = buildTrustedBootstrapSrcdoc(bundle, instanceId);
        setSandboxFrame({ instanceId, html });

        // Start execution/handshake timeout ONLY after runtime assets are loaded and iframe is mounted.
        initTimer = setTimeout(() => {
          if (cancelled || readyReported) return;
          setStatus("error");
          const timeoutMsg = "应用沙箱初始化超时（12 秒），请尝试重新加载或重新生成。";
          setErrorMsg(timeoutMsg);
          activePort?.close();
          activePort = null;
          portRef.current = null;
          onErrorRef.current?.({
            errorCode: "RUNTIME_TIMEOUT",
            phase: "timeout",
            message: timeoutMsg,
            candidateRevision,
            candidateHash,
          });
        }, 12_000);
      })
      .catch((err) => {
        if (cancelled) return;
        if (initTimer) {
          clearTimeout(initTimer);
          initTimer = null;
        }
        const msg = err instanceof Error ? err.message : "加载本地运行时资产失败";
        setStatus("error");
        setErrorMsg(msg);
        onErrorRef.current?.({
          errorCode: "RUNTIME_ASSET_ERROR",
          phase: "asset",
          message: msg,
          candidateRevision,
          candidateHash,
        });
      });

    return () => {
      cancelled = true;
      window.removeEventListener("message", onWindowMessage);
      if (initTimer) clearTimeout(initTimer);
      if (activePort) {
        activePort.close();
        activePort = null;
      }
      portRef.current = null;
      overlay.clear();
    };
  }, [
    dataBaseUrl,
    sourceCode,
    sourceCss,
    mode,
    candidateRevision,
    candidateHash,
    reloadNonce,
    localReload,
  ]);

  if (hidden) {
    return sandboxFrame ? (
      <iframe
        key={sandboxFrame.instanceId}
        ref={iframeRef}
        title="Preflight Sandbox"
        sandbox="allow-scripts allow-forms"
        srcDoc={sandboxFrame.html}
        className="pointer-events-none fixed -left-[9999px] top-0 h-[720px] w-[1024px] opacity-0"
      />
    ) : null;
  }

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-slate-100/80 p-3">
      <div
        className={`relative h-full overflow-hidden rounded-xl border bg-white shadow-sm transition-all duration-200 ${
          selectMode ? "border-indigo-500 ring-2 ring-indigo-300/70" : "border-slate-200"
        } ${viewport === "mobile" ? "w-[390px] max-w-full" : "w-full"}`}
      >
        {selectMode && status === "ready" && (
          <div className="pointer-events-none absolute left-1/2 top-2.5 z-20 -translate-x-1/2 rounded-full bg-indigo-600 px-3 py-1 text-[11px] font-semibold text-white shadow-md">
            点选模式已开启 · 点击页面任意元素即可带入对话微调
          </div>
        )}

        {status === "loading" && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-white/90 text-sm text-slate-500">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
            <span>{loadingText}</span>
          </div>
        )}

        {status === "error" && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-rose-50/95 p-6 text-center">
            <AlertTriangle className="h-8 w-8 text-rose-500" />
            <div className="text-sm font-semibold text-rose-900">应用预览启动失败</div>
            <pre className="max-h-40 max-w-lg overflow-auto rounded-lg bg-white p-3 text-left text-xs text-rose-700 shadow-xs">
              {errorMsg}
            </pre>
            <button
              type="button"
              onClick={() => setLocalReload((n) => n + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重新加载预览
            </button>
          </div>
        )}

        {sandboxFrame && (
          <iframe
            key={sandboxFrame.instanceId}
            ref={iframeRef}
            title="Atoms App Preview"
            sandbox="allow-scripts allow-forms"
            srcDoc={sandboxFrame.html}
            className="h-full w-full border-0 bg-white"
          />
        )}
      </div>
    </div>
  );
}
