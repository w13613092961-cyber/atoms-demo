"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Database,
  ExternalLink,
  History,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCcw,
  Send,
  Share2,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { PreviewHost, type RuntimeErrorPayload } from "@/components/PreviewHost";
import { CodeViewer } from "@/components/CodeViewer";
import { consumePostSse } from "@/lib/sse-client";

interface ProjectDetail {
  id: string;
  title: string;
  currentVersionId: string | null;
}

interface VersionFull {
  id: string;
  versionNum: number;
  summary: string;
  storageKeys: string[];
  sourceCode: string;
  sourceCss: string;
  createdAt: string;
}

interface VersionSummary {
  id: string;
  versionNum: number;
  summary: string;
  storageKeys: string[];
  createdAt: string;
}

interface ChatMessage {
  id: string;
  role: string;
  agentName: string | null;
  content: string;
  metadata?: {
    versionNum?: number;
    plan?: { title?: string; tasks?: string[] } | null;
  } | null;
  createdAt: string;
}

interface ActiveShare {
  id: string;
  slug: string;
  versionId: string;
  createdAt: string;
}

interface PreflightCandidate {
  runId: string;
  attemptCount: number;
  candidateRevision: number;
  candidateHash: string;
  code: string;
  css: string;
}

interface ProgressState {
  active: boolean;
  runId: string | null;
  stageLabel: string;
  planTasks: string[];
  streamChars: number;
  repairing: boolean;
}

const REPAIRABLE_CLIENT_CODES = new Set([
  "COMPILE_ERROR",
  "EVAL_ERROR",
  "INIT_RUNTIME_ERROR",
]);

const ITERATION_SUGGESTIONS = [
  "增加统计概览卡片，并用原生 SVG 绘制一个数据图表",
  "将整体界面升级为精致的深色模式，同时保留所有已有数据",
  "增加搜索与分类筛选功能，优化移动端排版体验",
];

export function WorkspaceClient({ projectId }: { projectId: string }) {
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [currentVersion, setCurrentVersion] = useState<VersionFull | null>(null);
  const [versions, setVersions] = useState<VersionSummary[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeShare, setActiveShare] = useState<ActiveShare | null>(null);

  const [rightTab, setRightTab] = useState<"preview" | "code">("preview");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [liveReloadNonce, setLiveReloadNonce] = useState(0);

  const [input, setInput] = useState("");
  const [lastPrompt, setLastPrompt] = useState("");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [progress, setProgress] = useState<ProgressState>({
    active: false,
    runId: null,
    stageLabel: "",
    planTasks: [],
    streamChars: 0,
    repairing: false,
  });

  const [preflight, setPreflight] = useState<PreflightCandidate | null>(null);
  const [showVersionsMenu, setShowVersionsMenu] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const initialTriggeredRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const loadProject = useCallback(async () => {
    try {
      const res = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setNotFoundErr(err.message || "项目不存在或无访问权限。");
        setLoading(false);
        return;
      }
      const data = (await res.json()) as {
        project: ProjectDetail;
        currentVersion: VersionFull | null;
        versions: VersionSummary[];
        messages: ChatMessage[];
        activeShare: ActiveShare | null;
      };
      setProject(data.project);
      setCurrentVersion(data.currentVersion);
      setVersions(data.versions ?? []);
      setMessages(data.messages ?? []);
      setActiveShare(data.activeShare ?? null);
      setNotFoundErr(null);
    } catch {
      setNotFoundErr("加载项目失败，请稍后刷新重试。");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, progress.active, progress.planTasks.length]);

  const resetProgress = useCallback(() => {
    activeRunIdRef.current = null;
    abortRef.current = null;
    setProgress({
      active: false,
      runId: null,
      stageLabel: "",
      planTasks: [],
      streamChars: 0,
      repairing: false,
    });
  }, []);

  const handleGenerate = useCallback(
    async (promptText?: string) => {
      const text = (promptText ?? input).trim();
      if (!text || progress.active) return;

      setInput("");
      setLastPrompt(text);
      setErrorBanner(null);
      setPreflight(null);

      // Optimistically show user message in chat stream
      const optimisticId = `local_${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        {
          id: optimisticId,
          role: "user",
          agentName: null,
          content: text,
          createdAt: new Date().toISOString(),
        },
      ]);

      const ac = new AbortController();
      abortRef.current = ac;

      setProgress({
        active: true,
        runId: null,
        stageLabel: "正在连接智能体工作流...",
        planTasks: [],
        streamChars: 0,
        repairing: false,
      });

      try {
        const result = await consumePostSse({
          url: `/api/projects/${projectId}/generate`,
          body: { prompt: text },
          signal: ac.signal,
          onEvent: (evt) => {
            if (evt.type === "run.started") {
              const rid = String(evt.runId ?? "");
              activeRunIdRef.current = rid;
              setProgress((p) => ({ ...p, runId: rid, stageLabel: "任务已启动，正在理解需求..." }));
            } else if (evt.type === "plan.started") {
              setProgress((p) => ({ ...p, stageLabel: "Planner 正在拆解应用任务计划..." }));
            } else if (evt.type === "plan.created") {
              const tasks = Array.isArray(evt.tasks) ? evt.tasks.map(String) : [];
              setProgress((p) => ({
                ...p,
                planTasks: tasks,
                stageLabel: `已制定 ${tasks.length} 项开发任务，准备编写代码...`,
              }));
            } else if (evt.type === "generation.started") {
              setProgress((p) => ({ ...p, stageLabel: "Builder 正在编写应用代码..." }));
            } else if (evt.type === "generation.delta") {
              const chars = Number(evt.chars ?? 0);
              setProgress((p) => ({ ...p, streamChars: chars }));
            } else if (evt.type === "validation.started") {
              setProgress((p) => ({ ...p, stageLabel: "正在执行服务端契约与语法检查..." }));
            } else if (evt.type === "repair.started") {
              setProgress((p) => ({
                ...p,
                repairing: true,
                stageLabel: "检测到编译问题，Fixer 正在尝试自动修复（1/1）...",
              }));
            } else if (evt.type === "candidate.ready") {
              const artifact = evt.artifact as { code: string; css: string };
              setProgress((p) => ({ ...p, stageLabel: "正在隔离沙箱中预检并验证应用挂载..." }));
              setPreflight({
                runId: String(evt.runId ?? ""),
                attemptCount: Number(evt.attemptCount ?? 0),
                candidateRevision: Number(evt.candidateRevision ?? 1),
                candidateHash: String(evt.candidateHash ?? ""),
                code: artifact.code,
                css: artifact.css ?? "",
              });
            } else if (evt.type === "generation.failed") {
              setErrorBanner(String(evt.message ?? "生成失败，已保留上一成功版本。"));
              resetProgress();
            } else if (evt.type === "generation.cancelled") {
              showToast("已取消本次生成，上一版本保持不变");
              resetProgress();
            }
          },
        });

        if (!result.ok) {
          const msg = String(result.errorPayload?.message ?? `请求失败 (HTTP ${result.status})`);
          setErrorBanner(msg);
          setInput(text); // Preserve user prompt on immediate rejection
          setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
          resetProgress();
        }
      } catch (err) {
        if (ac.signal.aborted) {
          resetProgress();
        } else {
          setErrorBanner(err instanceof Error ? err.message : "网络连接中断，已保留上一成功版本。");
          resetProgress();
        }
      }
    },
    [input, progress.active, projectId, resetProgress, showToast]
  );

  // Auto-trigger initial prompt created from Home page
  useEffect(() => {
    if (loading || !project || initialTriggeredRef.current) return;
    const key = `atoms_initial_prompt_${projectId}`;
    const stored = sessionStorage.getItem(key);
    if (stored) {
      initialTriggeredRef.current = true;
      sessionStorage.removeItem(key);
      void handleGenerate(stored);
    }
  }, [loading, project, projectId, handleGenerate]);

  async function handleCancel() {
    const rid = activeRunIdRef.current || progress.runId || preflight?.runId;
    abortRef.current?.abort();
    setPreflight(null);
    resetProgress();
    if (rid) {
      try {
        await fetch(`/api/projects/${projectId}/runs/${rid}/cancel`, { method: "POST" });
      } catch {
        // ignore network errors on cancel
      }
    }
    showToast("已停止生成，保留上一成功版本");
  }

  const handlePreflightReady = useCallback(
    async (info: { candidateRevision: number; candidateHash: string }) => {
      if (!preflight) return;
      if (
        info.candidateRevision !== preflight.candidateRevision ||
        info.candidateHash !== preflight.candidateHash
      ) {
        return;
      }

      setProgress((p) => ({ ...p, stageLabel: "预检通过，正在原子提交新版本..." }));
      try {
        const res = await fetch(
          `/api/projects/${projectId}/runs/${preflight.runId}/commit`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              candidateRevision: preflight.candidateRevision,
              candidateHash: preflight.candidateHash,
            }),
          }
        );

        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { message?: string };
          setErrorBanner(err.message || "提交版本失败，已保留上一版本。");
          setPreflight(null);
          resetProgress();
          return;
        }

        // Commit succeeded: discard preflight overlay & remount clean live iframe with committed version.
        setPreflight(null);
        resetProgress();
        await loadProject();
        setLiveReloadNonce((n) => n + 1);
        setRightTab("preview");
        showToast("新版本已验证并上线");
      } catch {
        setErrorBanner("提交新版本时网络异常，请刷新确认。");
        setPreflight(null);
        resetProgress();
      }
    },
    [preflight, projectId, loadProject, resetProgress, showToast]
  );

  const handlePreflightError = useCallback(
    async (err: RuntimeErrorPayload) => {
      if (!preflight) return;
      if (
        err.candidateRevision !== preflight.candidateRevision ||
        err.candidateHash !== preflight.candidateHash
      ) {
        return;
      }

      const currentCandidate = preflight;
      // Clear failed preflight iframe immediately before repair or fail
      setPreflight(null);

      // Bounded 1x Auto-Fix only for repairable compile/eval/init errors when attemptCount === 0
      if (
        currentCandidate.attemptCount === 0 &&
        REPAIRABLE_CLIENT_CODES.has(err.errorCode)
      ) {
        const ac = new AbortController();
        abortRef.current = ac;
        setProgress((p) => ({
          ...p,
          active: true,
          repairing: true,
          stageLabel: "沙箱预检发现错误，Fixer 正在自动修复（最多 1 次）...",
        }));

        try {
          const repairRes = await consumePostSse({
            url: `/api/projects/${projectId}/runs/${currentCandidate.runId}/repair`,
            body: {
              candidateRevision: currentCandidate.candidateRevision,
              candidateHash: currentCandidate.candidateHash,
              errorCode: err.errorCode,
              errorMessage: err.message,
            },
            signal: ac.signal,
            onEvent: (evt) => {
              if (evt.type === "generation.delta") {
                setProgress((p) => ({ ...p, streamChars: Number(evt.chars ?? 0) }));
              } else if (evt.type === "validation.started") {
                setProgress((p) => ({ ...p, stageLabel: "正在校验修复后的代码..." }));
              } else if (evt.type === "candidate.ready") {
                const artifact = evt.artifact as { code: string; css: string };
                setProgress((p) => ({ ...p, stageLabel: "正在重新预检修复后的版本..." }));
                setPreflight({
                  runId: String(evt.runId ?? currentCandidate.runId),
                  attemptCount: Number(evt.attemptCount ?? 1),
                  candidateRevision: Number(evt.candidateRevision ?? currentCandidate.candidateRevision + 1),
                  candidateHash: String(evt.candidateHash ?? ""),
                  code: artifact.code,
                  css: artifact.css ?? "",
                });
              } else if (evt.type === "generation.failed") {
                setErrorBanner(String(evt.message ?? "自动修复失败，已保留上一成功版本。"));
                resetProgress();
              } else if (evt.type === "generation.cancelled") {
                resetProgress();
              }
            },
          });

          if (!repairRes.ok) {
            setErrorBanner(
              String(repairRes.errorPayload?.message ?? "自动修复未能启动，已保留上一成功版本。")
            );
            await fetch(`/api/projects/${projectId}/runs/${currentCandidate.runId}/fail`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                candidateRevision: currentCandidate.candidateRevision,
                candidateHash: currentCandidate.candidateHash,
                errorCode: err.errorCode,
                errorMessage: err.message,
              }),
            }).catch(() => {});
            resetProgress();
          }
          return;
        } catch {
          resetProgress();
          return;
        }
      }

      // Non-repairable or repair budget already exhausted: explicitly mark run failed to release lock.
      await fetch(`/api/projects/${projectId}/runs/${currentCandidate.runId}/fail`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateRevision: currentCandidate.candidateRevision,
          candidateHash: currentCandidate.candidateHash,
          errorCode: err.errorCode,
          errorMessage: err.message,
        }),
      }).catch(() => {});

      setErrorBanner(`预检未通过（${err.errorCode}）：${err.message}。已保留上一可运行版本。`);
      resetProgress();
    },
    [preflight, projectId, resetProgress]
  );

  async function handleRestoreVersion(versionId: string, versionNum: number) {
    setShowVersionsMenu(false);
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/versions/${versionId}/restore`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorBanner(err.message || "回滚版本失败");
        return;
      }
      await loadProject();
      setLiveReloadNonce((n) => n + 1);
      showToast(`已切换到 v${versionNum}（业务数据保持不变）`);
    } catch {
      setErrorBanner("回滚版本时发生网络异常");
    }
  }

  async function handleResetAppData() {
    if (!window.confirm("确定清空当前应用保存的全部业务数据？此操作不可撤销（不会影响代码版本）。")) {
      return;
    }
    try {
      const res = await fetch(`/api/projects/${projectId}/data`, { method: "DELETE" });
      if (!res.ok) throw new Error("重置数据失败");
      setLiveReloadNonce((n) => n + 1);
      showToast("已清空当前应用业务数据");
    } catch {
      setErrorBanner("重置应用数据失败");
    }
  }

  async function handleCreateShare() {
    setShareBusy(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/share`, { method: "POST" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorBanner(err.message || "生成分享链接失败");
        return;
      }
      const data = (await res.json()) as { share: ActiveShare };
      setActiveShare(data.share);
      showToast("已生成固定版本公开分享链接");
    } finally {
      setShareBusy(false);
    }
  }

  async function handleRevokeShare() {
    if (!activeShare) return;
    if (!window.confirm("确定撤销此分享链接？撤销后访客将无法继续访问或读写数据。")) {
      return;
    }
    setShareBusy(true);
    try {
      const res = await fetch(`/api/shares/${activeShare.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("撤销失败");
      setActiveShare(null);
      showToast("分享链接已撤销失效");
    } catch {
      setErrorBanner("撤销分享链接失败");
    } finally {
      setShareBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
        正在加载工作台...
      </div>
    );
  }

  if (notFoundErr || !project) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-center">
        <AlertCircle className="h-10 w-10 text-rose-500" />
        <div className="text-base font-bold text-slate-900">{notFoundErr || "项目不存在"}</div>
        <Link
          href="/"
          className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
        >
          返回首页
        </Link>
      </div>
    );
  }

  const shareUrl =
    activeShare && typeof window !== "undefined"
      ? `${window.location.origin}/share/${activeShare.slug}`
      : activeShare
      ? `/share/${activeShare.slug}`
      : "";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50">
      {/* Top Toolbar */}
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            首页
          </Link>
          <span className="text-slate-300">/</span>
          <h1 className="truncate text-sm font-bold text-slate-900">{project.title}</h1>
          {currentVersion && (
            <span className="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
              v{currentVersion.versionNum}
            </span>
          )}
        </div>

        {/* Center Preview / Code Switcher */}
        <div className="hidden items-center gap-1 rounded-lg bg-slate-100 p-1 sm:flex">
          <button
            type="button"
            onClick={() => setRightTab("preview")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
              rightTab === "preview" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            预览
          </button>
          <button
            type="button"
            onClick={() => setRightTab("code")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
              rightTab === "code" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            源码
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          {rightTab === "preview" && (
            <div className="hidden items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 md:flex">
              <button
                type="button"
                onClick={() => setViewport("desktop")}
                className={`rounded-md p-1.5 ${
                  viewport === "desktop" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
                }`}
                title="桌面视口"
              >
                <Monitor className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport("mobile")}
                className={`rounded-md p-1.5 ${
                  viewport === "mobile" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
                }`}
                title="移动端视口"
              >
                <Smartphone className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Version History Dropdown */}
          <div className="relative">
            <button
              type="button"
              disabled={versions.length === 0}
              onClick={() => setShowVersionsMenu((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <History className="h-3.5 w-3.5" />
              版本 ({versions.length})
            </button>
            {showVersionsMenu && (
              <div className="absolute right-0 top-10 z-30 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                <div className="mb-1.5 flex items-center justify-between px-2 py-1 text-xs font-semibold text-slate-500">
                  <span>历史成功版本（回滚不删业务数据）</span>
                  <button type="button" onClick={() => setShowVersionsMenu(false)}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="max-h-64 space-y-1 overflow-auto">
                  {versions.map((v) => {
                    const isCurrent = v.id === currentVersion?.id;
                    return (
                      <div
                        key={v.id}
                        className={`flex items-start justify-between gap-2 rounded-lg p-2 text-xs ${
                          isCurrent ? "bg-indigo-50/80" : "hover:bg-slate-50"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            v{v.versionNum} {isCurrent && <span className="text-indigo-600">(当前)</span>}
                          </div>
                          <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">{v.summary}</div>
                        </div>
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => void handleRestoreVersion(v.id, v.versionNum)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            回滚
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleResetAppData()}
            disabled={!currentVersion}
            className="hidden items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40 md:inline-flex"
            title="重置当前应用业务数据"
          >
            <Database className="h-3.5 w-3.5" />
            重置数据
          </button>

          <button
            type="button"
            disabled={!currentVersion}
            onClick={() => setShowShareModal(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            <Share2 className="h-3.5 w-3.5" />
            分享
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left: Agent Chat & Real Progress */}
        <section className="flex h-[45%] w-full flex-col border-b border-slate-200 bg-white lg:h-full lg:w-[39%] lg:min-w-[360px] lg:border-b-0 lg:border-r">
          <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
            {messages.length === 0 && !progress.active && (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-xs leading-relaxed text-slate-500">
                在下方输入你想创建的应用需求，AI 智能体将为你拆解计划、编写代码并实时运行在右侧预览区。
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
              >
                {m.role === "user" ? (
                  <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-indigo-600 px-3.5 py-2.5 text-xs leading-relaxed text-white shadow-2xs">
                    {m.content}
                  </div>
                ) : (
                  <div className="w-full rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs text-slate-800">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-700">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        Atoms Builder
                      </span>
                      {m.metadata?.versionNum && (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          已提交 v{m.metadata.versionNum}
                        </span>
                      )}
                    </div>

                    {m.metadata?.plan?.tasks && m.metadata.plan.tasks.length > 0 && (
                      <div className="mb-2.5 rounded-lg bg-white p-2.5 text-[11px] text-slate-600">
                        <div className="mb-1 font-semibold text-slate-700">任务计划</div>
                        <ul className="space-y-1">
                          {m.metadata.plan.tasks.map((t, idx) => (
                            <li key={idx} className="flex items-start gap-1.5">
                              <span className="text-emerald-600">✓</span>
                              <span>{t}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <p className="leading-relaxed text-slate-700">{m.content}</p>
                  </div>
                )}
              </div>
            ))}

            {/* Real Event-Driven Agent Progress Card */}
            {progress.active && (
              <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-indigo-900">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                    <span>{progress.stageLabel}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCancel()}
                    className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    取消
                  </button>
                </div>

                {progress.planTasks.length > 0 && (
                  <ul className="mt-2.5 space-y-1 rounded-lg bg-white/90 p-2.5 text-[11px] text-slate-700">
                    {progress.planTasks.map((task, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <span className="font-semibold text-indigo-600">{idx + 1}.</span>
                        <span>{task}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {progress.streamChars > 0 && (
                  <div className="mt-2 text-[11px] text-indigo-700/80">
                    已实时生成 {progress.streamChars.toLocaleString()} 字符（验证通过后才会原子提交，失败不覆盖旧版本）
                  </div>
                )}
              </div>
            )}

            {errorBanner && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                    <span className="leading-relaxed">{errorBanner}</span>
                  </div>
                  <button type="button" onClick={() => setErrorBanner(null)}>
                    <X className="h-3.5 w-3.5 text-rose-400" />
                  </button>
                </div>
                {lastPrompt && !progress.active && (
                  <button
                    type="button"
                    onClick={() => void handleGenerate(lastPrompt)}
                    className="mt-2 inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                  >
                    <RefreshCw className="h-3 w-3" />
                    重试上一条指令
                  </button>
                )}
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Iteration Suggestions & Composer */}
          <div className="border-t border-slate-200 bg-slate-50/70 p-3">
            {currentVersion && !progress.active && (
              <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1">
                {ITERATION_SUGGESTIONS.map((s, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setInput(s)}
                    className="shrink-0 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                  >
                    + {s.slice(0, 18)}...
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-white p-2 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100">
              <textarea
                rows={2}
                value={input}
                disabled={progress.active}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handleGenerate();
                  }
                }}
                maxLength={3000}
                placeholder={
                  currentVersion
                    ? "输入修改需求，例如：增加近 7 天图表、改成深色模式（保留已有数据）..."
                    : "描述你想创建的应用..."
                }
                className="w-full resize-none border-0 bg-transparent px-1 py-0.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
              />
              <button
                type="button"
                disabled={!input.trim() || progress.active}
                onClick={() => void handleGenerate()}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
                title="发送 (⌘/Ctrl + Enter)"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* Right: Live Preview / Read-Only Code Viewer */}
        <section className="relative flex min-h-0 flex-1 flex-col bg-slate-100">
          {rightTab === "code" && currentVersion ? (
            <CodeViewer
              title={project.title}
              sourceCode={currentVersion.sourceCode}
              sourceCss={currentVersion.sourceCss}
            />
          ) : currentVersion ? (
            <PreviewHost
              dataBaseUrl={`/api/projects/${project.id}/data`}
              sourceCode={currentVersion.sourceCode}
              sourceCss={currentVersion.sourceCss}
              mode="live"
              viewport={viewport}
              reloadNonce={liveReloadNonce}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-slate-400">
              <Sparkles className="h-10 w-10 text-indigo-300" />
              <div className="text-sm font-medium text-slate-600">
                {progress.active ? "正在构建您的应用，预检通过后将在此展示..." : "等待应用生成"}
              </div>
              <div className="max-w-sm text-xs text-slate-400">
                所有应用运行在零外部 CDN 的安全隔离沙箱内，并通过受控云端存储持久保存业务数据。
              </div>
            </div>
          )}

          {/* Hidden Preflight Sandbox (verifies candidate using memory Overlay without touching real DB or live preview) */}
          {preflight && (
            <PreviewHost
              key={`preflight_${preflight.runId}_${preflight.candidateRevision}`}
              dataBaseUrl={`/api/projects/${project.id}/data`}
              sourceCode={preflight.code}
              sourceCss={preflight.css}
              mode="preflight"
              candidateRevision={preflight.candidateRevision}
              candidateHash={preflight.candidateHash}
              hidden
              onReady={(info) => void handlePreflightReady(info)}
              onError={(err) => void handlePreflightError(err)}
            />
          )}
        </section>
      </div>

      {/* Share Modal */}
      {showShareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">固定版本公开分享</h3>
              <button type="button" onClick={() => setShowShareModal(false)}>
                <X className="h-4 w-4 text-slate-400 hover:text-slate-700" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              分享链接锁定当前已成功版本，不会暴露您的历史对话或私有业务数据；每位访客均在独立隔离空间体验应用。
            </p>

            {activeShare ? (
              <div className="mt-4 space-y-3">
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                  <input
                    readOnly
                    value={shareUrl}
                    className="w-full bg-transparent text-xs text-slate-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(shareUrl);
                      setCopiedShare(true);
                      setTimeout(() => setCopiedShare(false), 1800);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    {copiedShare ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedShare ? "已复制" : "复制"}
                  </button>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                  >
                    新窗口打开体验
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <button
                    type="button"
                    disabled={shareBusy}
                    onClick={() => void handleRevokeShare()}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    撤销分享
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4">
                <button
                  type="button"
                  disabled={shareBusy}
                  onClick={() => void handleCreateShare()}
                  className="w-full rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {shareBusy ? "正在生成链接..." : `为当前 v${currentVersion?.versionNum ?? 1} 生成公开分享链接`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
