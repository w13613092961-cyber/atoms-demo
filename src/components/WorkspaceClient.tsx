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
  MousePointerClick,
  RefreshCw,
  RotateCcw,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Swords,
  Trash2,
  Trophy,
  Users,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import {
  PreviewHost,
  type RuntimeAuditReport,
  type RuntimeErrorPayload,
  type SelectedElementInfo,
} from "@/components/PreviewHost";
import { CodeViewer } from "@/components/CodeViewer";
import { DatabaseInspector } from "@/components/DatabaseInspector";
import { consumePostSse } from "@/lib/sse-client";

type GenerationMode = "team" | "engineer" | "race";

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
    suggestions?: string[];
    selectedElement?: SelectedElementInfo | null;
    mode?: string;
    raceChoice?: string | null;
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

interface RaceVariantState {
  key: "A" | "B";
  label: string;
  status: "generating" | "ready" | "failed";
  chars: number;
  hash?: string;
  code?: string;
  css?: string;
  summary?: string;
  error?: string;
}

interface RaceArenaState {
  runId: string;
  candidateRevision: number;
  picking: "A" | "B" | null;
  variants: Record<"A" | "B", RaceVariantState>;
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

const AGENT_BADGES: Record<string, { name: string; color: string }> = {
  emma: { name: "Emma · 产品经理", color: "bg-pink-50 text-pink-700 border-pink-200" },
  bob: { name: "Bob · 架构师", color: "bg-amber-50 text-amber-700 border-amber-200" },
  alex: { name: "Alex · 全栈工程师", color: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  builder: { name: "Alex · 全栈工程师", color: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  fixer: { name: "Fixer · 自愈专家", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
};

export function WorkspaceClient({ projectId }: { projectId: string }) {
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [currentVersion, setCurrentVersion] = useState<VersionFull | null>(null);
  const [versions, setVersions] = useState<VersionSummary[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeShare, setActiveShare] = useState<ActiveShare | null>(null);

  const [rightTab, setRightTab] = useState<"preview" | "data" | "code">("preview");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [liveReloadNonce, setLiveReloadNonce] = useState(0);

  const [mode, setMode] = useState<GenerationMode>("team");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedElement, setSelectedElement] = useState<SelectedElementInfo | null>(null);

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
  const [raceArena, setRaceArena] = useState<RaceArenaState | null>(null);
  const [runtimeAudit, setRuntimeAudit] = useState<RuntimeAuditReport | null>(null);
  const [showAuditMenu, setShowAuditMenu] = useState(false);
  const [showVersionsMenu, setShowVersionsMenu] = useState(false);

  useEffect(() => {
    setRuntimeAudit(null);
    setShowAuditMenu(false);
  }, [currentVersion?.id, liveReloadNonce]);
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
    }, 3000);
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
    async (promptText?: string, overrideMode?: GenerationMode) => {
      const text = (promptText ?? input).trim();
      const runMode = overrideMode ?? mode;
      if (!text || progress.active || raceArena) return;

      const attachedElement = selectedElement;
      setInput("");
      setSelectedElement(null);
      setSelectMode(false);
      setLastPrompt(text);
      setErrorBanner(null);
      setPreflight(null);

      const optimisticId = `local_${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        {
          id: optimisticId,
          role: "user",
          agentName: null,
          content: text,
          metadata: { selectedElement: attachedElement, mode: runMode },
          createdAt: new Date().toISOString(),
        },
      ]);

      const ac = new AbortController();
      abortRef.current = ac;

      setProgress({
        active: true,
        runId: null,
        stageLabel:
          runMode === "race"
            ? "正在启动 Race Mode 双方案并行赛马..."
            : "正在连接 Atoms 多智能体工作流...",
        planTasks: [],
        streamChars: 0,
        repairing: false,
      });

      try {
        const result = await consumePostSse({
          url: `/api/projects/${projectId}/generate`,
          body: {
            prompt: text,
            mode: runMode,
            selectedElement: attachedElement,
          },
          signal: ac.signal,
          onEvent: (evt) => {
            if (evt.type === "advisor.started") {
              const ag = String(evt.agent ?? "emma");
              setProgress((p) => ({
                ...p,
                stageLabel: `${ag === "emma" ? "Emma（产品经理）" : "Bob（架构师）"} 正在分析并回复...`,
              }));
            } else if (evt.type === "advisor.completed") {
              resetProgress();
              void loadProject();
            } else if (evt.type === "run.started") {
              const rid = String(evt.runId ?? "");
              activeRunIdRef.current = rid;
              setProgress((p) => ({ ...p, runId: rid, stageLabel: "任务已启动，正在理解需求..." }));
            } else if (evt.type === "race.started") {
              const rid = String(evt.runId ?? activeRunIdRef.current ?? "");
              setRightTab("preview");
              setRaceArena({
                runId: rid,
                candidateRevision: 0,
                picking: null,
                variants: {
                  A: { key: "A", label: "方案 A · 清新极简卡片风", status: "generating", chars: 0 },
                  B: { key: "B", label: "方案 B · 专业深色仪表盘风", status: "generating", chars: 0 },
                },
              });
              setProgress((p) => ({
                ...p,
                stageLabel: "Race Mode：方案 A 与方案 B 正在并行编写代码...",
              }));
            } else if (evt.type === "race.variant_delta") {
              const vKey = evt.variant === "B" ? "B" : "A";
              const chars = Number(evt.chars ?? 0);
              setRaceArena((prev) =>
                prev
                  ? {
                      ...prev,
                      variants: {
                        ...prev.variants,
                        [vKey]: { ...prev.variants[vKey], chars },
                      },
                    }
                  : prev
              );
            } else if (evt.type === "race.variant_ready") {
              const vKey = evt.variant === "B" ? "B" : "A";
              const artifact = evt.artifact as { code: string; css: string; summary: string };
              setRaceArena((prev) =>
                prev
                  ? {
                      ...prev,
                      variants: {
                        ...prev.variants,
                        [vKey]: {
                          ...prev.variants[vKey],
                          label: String(evt.label ?? prev.variants[vKey].label),
                          status: "ready",
                          hash: String(evt.hash ?? ""),
                          code: artifact.code,
                          css: artifact.css ?? "",
                          summary: artifact.summary,
                        },
                      },
                    }
                  : prev
              );
            } else if (evt.type === "race.variant_failed") {
              const vKey = evt.variant === "B" ? "B" : "A";
              setRaceArena((prev) =>
                prev
                  ? {
                      ...prev,
                      variants: {
                        ...prev.variants,
                        [vKey]: {
                          ...prev.variants[vKey],
                          status: "failed",
                          error: String(evt.message ?? "生成失败"),
                        },
                      },
                    }
                  : prev
              );
            } else if (evt.type === "race.ready") {
              const rev = Number(evt.candidateRevision ?? 1);
              setRaceArena((prev) => (prev ? { ...prev, candidateRevision: rev } : prev));
              resetProgress();
              showToast("双方案已就绪，请在右侧体验对比后选择采用");
            } else if (evt.type === "plan.started") {
              setProgress((p) => ({ ...p, stageLabel: "Emma（产品经理）正在拆解任务计划..." }));
            } else if (evt.type === "plan.created") {
              const tasks = Array.isArray(evt.tasks) ? evt.tasks.map(String) : [];
              setProgress((p) => ({
                ...p,
                planTasks: tasks,
                stageLabel: `Emma 已制定 ${tasks.length} 项任务，交由 Alex 编写代码...`,
              }));
            } else if (evt.type === "generation.started") {
              setProgress((p) => ({ ...p, stageLabel: "Alex（工程师）正在编写应用代码..." }));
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
              setRaceArena(null);
              resetProgress();
            } else if (evt.type === "generation.cancelled") {
              setRaceArena(null);
              showToast("已取消本次生成，上一版本保持不变");
              resetProgress();
            }
          },
        });

        if (!result.ok) {
          const msg = String(result.errorPayload?.message ?? `请求失败 (HTTP ${result.status})`);
          setErrorBanner(msg);
          setInput(text);
          setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
          setRaceArena(null);
          resetProgress();
        }
      } catch (err) {
        if (ac.signal.aborted) {
          resetProgress();
        } else {
          setErrorBanner(err instanceof Error ? err.message : "网络连接中断，已保留上一成功版本。");
          setRaceArena(null);
          resetProgress();
        }
      }
    },
    [input, mode, progress.active, raceArena, selectedElement, projectId, resetProgress, loadProject, showToast]
  );

  // Auto-trigger initial prompt created from Home page
  useEffect(() => {
    if (loading || !project || initialTriggeredRef.current) return;
    const key = `atoms_initial_prompt_${projectId}`;
    const stored = sessionStorage.getItem(key);
    if (stored) {
      initialTriggeredRef.current = true;
      sessionStorage.removeItem(key);
      try {
        const parsed = JSON.parse(stored) as { prompt?: string; mode?: GenerationMode };
        if (parsed.prompt) {
          if (parsed.mode) setMode(parsed.mode);
          void handleGenerate(parsed.prompt, parsed.mode ?? "team");
          return;
        }
      } catch {
        // plain string fallback
      }
      void handleGenerate(stored, "team");
    }
  }, [loading, project, projectId, handleGenerate]);

  async function handleCancel() {
    const rid = activeRunIdRef.current || progress.runId || preflight?.runId || raceArena?.runId;
    abortRef.current?.abort();
    setPreflight(null);
    setRaceArena(null);
    resetProgress();
    if (rid) {
      try {
        await fetch(`/api/projects/${projectId}/runs/${rid}/cancel`, { method: "POST" });
      } catch {
        // ignore
      }
    }
    showToast("已取消生成，保留上一成功版本");
  }

  async function handlePickRaceWinner(choice: "A" | "B") {
    if (!raceArena || raceArena.picking) return;
    const chosen = raceArena.variants[choice];
    if (chosen.status !== "ready" || !chosen.hash || !raceArena.candidateRevision) return;

    setRaceArena((prev) => (prev ? { ...prev, picking: choice } : prev));
    try {
      const res = await fetch(`/api/projects/${projectId}/runs/${raceArena.runId}/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateRevision: raceArena.candidateRevision,
          candidateHash: chosen.hash,
          raceChoice: choice,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorBanner(err.message || "提交胜出方案失败");
        setRaceArena((prev) => (prev ? { ...prev, picking: null } : prev));
        return;
      }
      setRaceArena(null);
      await loadProject();
      setLiveReloadNonce((n) => n + 1);
      setRightTab("preview");
      showToast(`已采用 ${chosen.label} 并提交为正式版本`);
    } catch {
      setErrorBanner("提交方案时发生网络异常");
      setRaceArena((prev) => (prev ? { ...prev, picking: null } : prev));
    }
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
      setPreflight(null);

      if (currentCandidate.attemptCount === 0 && REPAIRABLE_CLIENT_CODES.has(err.errorCode)) {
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
                  candidateRevision: Number(
                    evt.candidateRevision ?? currentCandidate.candidateRevision + 1
                  ),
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

  async function handleUpdateShare() {
    if (!activeShare) return;
    setShareBusy(true);
    try {
      const res = await fetch(`/api/shares/${activeShare.id}`, { method: "PATCH" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorBanner(err.message || "更新分享版本失败");
        return;
      }
      const data = (await res.json()) as { share: ActiveShare };
      setActiveShare(data.share);
      showToast(`已将线上分享页更新至 v${currentVersion?.versionNum ?? ""}`);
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

  const shareNeedsUpdate = Boolean(
    activeShare && currentVersion && activeShare.versionId !== currentVersion.id
  );
  const sharedVersionNum = activeShare
    ? versions.find((v) => v.id === activeShare.versionId)?.versionNum
    : undefined;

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

        {/* Center Preview / Database / Code Switcher */}
        <div className="hidden items-center gap-1 rounded-lg bg-slate-100 p-1 sm:flex">
          <button
            type="button"
            onClick={() => setRightTab("preview")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
              rightTab === "preview"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            预览
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectMode(false);
              setRightTab("data");
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
              rightTab === "data"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            数据
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectMode(false);
              setRightTab("code");
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
              rightTab === "code"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            源码
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          {rightTab === "preview" && currentVersion && !raceArena && (
            <>
              {/* Runtime Auto-Audit Badge & One-Click Fix Popover */}
              {runtimeAudit && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAuditMenu((v) => !v);
                      setShowVersionsMenu(false);
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                      runtimeAudit.issues.length === 0
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                    }`}
                    title="沙箱运行时自动体检报告（支持一键交由 Alex 修复）"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>
                      体检 {runtimeAudit.score}
                      {runtimeAudit.issues.length > 0 ? ` · ${runtimeAudit.issues.length}项待修` : ""}
                    </span>
                  </button>

                  {showAuditMenu && (
                    <div className="absolute right-0 top-10 z-30 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
                      <div className="mb-2 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-bold text-slate-900">
                            沙箱运行时自动体检 · {runtimeAudit.score} / 100
                          </div>
                          <div className="text-[11px] text-slate-500">
                            视口 {runtimeAudit.viewportWidth}px · 渲染 {runtimeAudit.bootMs}ms（切换桌面/移动端自动复检）
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowAuditMenu(false)}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        {runtimeAudit.checks.map((chk) => (
                          <div
                            key={chk.id}
                            className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800">{chk.label}</div>
                              <div className="text-slate-500">{chk.detail}</div>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                chk.status === "pass"
                                  ? "bg-emerald-100 text-emerald-700"
                                  : chk.status === "warn"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-rose-100 text-rose-700"
                              }`}
                            >
                              {chk.status === "pass" ? "通过" : chk.status === "warn" ? "预警" : "异常"}
                            </span>
                          </div>
                        ))}
                      </div>

                      {runtimeAudit.issues.length > 0 ? (
                        <button
                          type="button"
                          disabled={progress.active || Boolean(raceArena)}
                          onClick={() => {
                            const fixPrompt = `请根据沙箱自动体检结果修复以下问题，同时完整保留现有业务数据结构：\n${runtimeAudit.issues
                              .map((it, idx) => `${idx + 1}. ${it}`)
                              .join("\n")}`;
                            setShowAuditMenu(false);
                            void handleGenerate(fixPrompt, "engineer");
                          }}
                          className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                        >
                          <Wrench className="h-3.5 w-3.5" />
                          一键交由 Alex 自动修复
                        </button>
                      ) : (
                        <div className="mt-2.5 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-center text-[11px] font-medium text-emerald-700">
                          全部 5 项运行时健康指标通过，可直接交互或发布分享
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => setSelectMode((s) => !s)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  selectMode
                    ? "border-indigo-600 bg-indigo-600 text-white shadow-xs"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
                title="点击预览中的任意元素带入对话微调"
              >
                <MousePointerClick className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{selectMode ? "取消点选" : "点选元素"}</span>
              </button>

              <div className="hidden items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 lg:flex">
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
            </>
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
                            v{v.versionNum}{" "}
                            {isCurrent && <span className="text-indigo-600">(当前)</span>}
                          </div>
                          <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">
                            {v.summary}
                          </div>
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
            disabled={!currentVersion}
            onClick={() => setShowShareModal(true)}
            className="relative inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            <Share2 className="h-3.5 w-3.5" />
            {activeShare ? "发布管理" : "发布分享"}
            {shareNeedsUpdate && (
              <span className="h-2 w-2 rounded-full bg-amber-400" title="有新版本可更新到线上分享页" />
            )}
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left: Multi-Agent Chat & Real Progress */}
        <section className="flex h-[44%] w-full flex-col border-b border-slate-200 bg-white lg:h-full lg:w-[37%] lg:min-w-[350px] lg:border-b-0 lg:border-r">
          <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
            {messages.length === 0 && !progress.active && (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-xs leading-relaxed text-slate-500">
                支持 <strong>Team Mode</strong>（Emma 规划 + Alex 编码）、<strong>Engineer 极速</strong>、
                <strong>Race 双方案 PK</strong>，以及直接 <code>@Emma</code> / <code>@Bob</code> 进行产品与架构探讨。
              </div>
            )}

            {messages.map((m) => {
              const badge =
                AGENT_BADGES[(m.agentName || "alex").toLowerCase()] ?? AGENT_BADGES.alex;
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
                >
                  {m.role === "user" ? (
                    <div className="max-w-[90%] space-y-1">
                      {m.metadata?.selectedElement && (
                        <div className="ml-auto inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                          <MousePointerClick className="h-3 w-3" />
                          选中元素：&lt;{m.metadata.selectedElement.tagName}&gt;{" "}
                          {m.metadata.selectedElement.text}
                        </div>
                      )}
                      <div className="rounded-2xl rounded-tr-sm bg-indigo-600 px-3.5 py-2.5 text-xs leading-relaxed text-white shadow-2xs">
                        {m.content}
                      </div>
                    </div>
                  ) : (
                    <div className="w-full rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs text-slate-800">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.color}`}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          {badge.name}
                        </span>
                        {m.metadata?.versionNum && (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            已提交 v{m.metadata.versionNum}
                          </span>
                        )}
                      </div>

                      {m.metadata?.plan?.tasks && m.metadata.plan.tasks.length > 0 && (
                        <div className="mb-2.5 rounded-lg border border-pink-100 bg-white p-2.5 text-[11px] text-slate-600">
                          <div className="mb-1 font-semibold text-pink-700">Emma 的任务拆解</div>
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

                      <p className="whitespace-pre-wrap leading-relaxed text-slate-700">
                        {m.content}
                      </p>

                      {m.metadata?.suggestions && m.metadata.suggestions.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-200/70 pt-2">
                          {m.metadata.suggestions.map((sug, idx) => (
                            <button
                              key={idx}
                              type="button"
                              disabled={progress.active || Boolean(raceArena)}
                              onClick={() => void handleGenerate(`@Alex ${sug}`, "engineer")}
                              className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-left text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-40"
                            >
                              交由 @Alex 执行：{sug}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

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
                    已实时生成 {progress.streamChars.toLocaleString()} 字符（验证通过后原子提交，失败不覆盖旧版本）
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

          {/* Agent Controls, Selected Element Chip & Composer */}
          <div className="border-t border-slate-200 bg-slate-50/80 p-3">
            {/* Selected Element Chip */}
            {selectedElement && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[11px] text-indigo-900">
                <div className="flex min-w-0 items-center gap-1.5">
                  <MousePointerClick className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                  <span className="truncate">
                    已选中元素：<strong>&lt;{selectedElement.tagName}&gt;</strong>{" "}
                    {selectedElement.text ? `「${selectedElement.text}」` : ""}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedElement(null)}
                  className="rounded p-0.5 text-indigo-500 hover:bg-indigo-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* Mode & @Agent Quick Bar */}
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
              <div className="inline-flex items-center gap-0.5 rounded-lg bg-slate-200/70 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setMode("team")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                    mode === "team" ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600"
                  }`}
                >
                  <Users className="h-3 w-3" />
                  Team
                </button>
                <button
                  type="button"
                  onClick={() => setMode("engineer")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                    mode === "engineer" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  极速
                </button>
                <button
                  type="button"
                  onClick={() => setMode("race")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                    mode === "race" ? "bg-violet-600 text-white shadow-2xs" : "text-slate-600"
                  }`}
                >
                  <Swords className="h-3 w-3" />
                  Race PK
                </button>
              </div>

              <div className="flex items-center gap-1 text-[11px]">
                {(
                  [
                    ["@Emma", "产品建议"],
                    ["@Bob", "架构评审"],
                    ["@Alex", "直接改码"],
                  ] as const
                ).map(([tag, hint]) => (
                  <button
                    key={tag}
                    type="button"
                    disabled={progress.active || Boolean(raceArena)}
                    onClick={() =>
                      setInput((prev) => (prev.startsWith(tag) ? prev : `${tag} ${prev}`))
                    }
                    className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-40"
                    title={hint}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-white p-2 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100">
              <textarea
                rows={2}
                value={input}
                disabled={progress.active || Boolean(raceArena)}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handleGenerate();
                  }
                }}
                maxLength={3000}
                placeholder={
                  raceArena
                    ? "请先在右侧 Race Arena 选择采用方案 A/B 或取消赛马..."
                    : selectedElement
                    ? `描述如何修改选中的 <${selectedElement.tagName}> 元素...`
                    : currentVersion
                    ? "输入修改需求，或输入 @Emma / @Bob 咨询建议..."
                    : "描述你想创建的应用..."
                }
                className="w-full resize-none border-0 bg-transparent px-1 py-0.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
              />
              <button
                type="button"
                disabled={!input.trim() || progress.active || Boolean(raceArena)}
                onClick={() => void handleGenerate()}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
                title="发送 (⌘/Ctrl + Enter)"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* Right: Race Arena | Live Preview | Database Inspector | Read-Only Code Viewer */}
        <section className="relative flex min-h-0 flex-1 flex-col bg-slate-100">
          {/* Keep Race Arena mounted across tab switches so sandboxes do not reload */}
          {raceArena && (
            <div className={rightTab === "preview" ? "flex h-full flex-col" : "hidden"}>
              <div className="flex items-center justify-between border-b border-violet-200 bg-violet-50 px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-violet-900">
                  <Swords className="h-4 w-4 text-violet-600" />
                  <span>Race Mode 双方案并行赛马 · 直接点击两边应用体验后择优采用</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCancel()}
                  className="rounded-lg border border-violet-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700"
                >
                  取消赛马
                </button>
              </div>

              <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 xl:grid-cols-2">
                {(["A", "B"] as const).map((vKey) => {
                  const v = raceArena.variants[vKey];
                  const canPick =
                    v.status === "ready" && raceArena.candidateRevision > 0 && !raceArena.picking;
                  return (
                    <div
                      key={vKey}
                      className="flex min-h-[320px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
                    >
                      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-slate-900">{v.label}</div>
                          <div className="truncate text-[11px] text-slate-500">
                            {v.status === "generating"
                              ? `正在并行生成 (${v.chars.toLocaleString()} 字符)...`
                              : v.status === "ready"
                              ? v.summary || "已就绪，可直接交互体验"
                              : `生成失败：${v.error}`}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!canPick}
                          onClick={() => void handlePickRaceWinner(vKey)}
                          className="ml-2 inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trophy className="h-3.5 w-3.5" />
                          {raceArena.picking === vKey ? "提交中..." : `采用方案 ${vKey}`}
                        </button>
                      </div>

                      <div className="relative min-h-0 flex-1">
                        {v.status === "generating" && (
                          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-500">
                            <Loader2 className="h-5 w-5 animate-spin text-violet-600" />
                            <span>正在构建 {v.label}...</span>
                          </div>
                        )}
                        {v.status === "failed" && (
                          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-rose-600">
                            <AlertCircle className="h-6 w-6" />
                            <span>{v.error}</span>
                          </div>
                        )}
                        {v.status === "ready" && v.code && (
                          <PreviewHost
                            key={`race_${raceArena.runId}_${vKey}_${v.hash}`}
                            dataBaseUrl={`/api/projects/${project.id}/data`}
                            sourceCode={v.code}
                            sourceCss={v.css ?? ""}
                            mode="preflight"
                            candidateRevision={raceArena.candidateRevision}
                            candidateHash={v.hash}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {raceArena && rightTab !== "preview" && (
            <div className="flex shrink-0 items-center justify-between border-b border-violet-200 bg-violet-50 px-4 py-2 text-xs text-violet-900">
              <span>
                当前正在查看已提交版本数据/源码；Race 双方案仍在后台保持就绪，可随时切回选择采用。
              </span>
              <button
                type="button"
                onClick={() => setRightTab("preview")}
                className="ml-3 shrink-0 rounded-md bg-violet-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-violet-700"
              >
                返回 Race 对比
              </button>
            </div>
          )}

          {rightTab === "data" ? (
            <div className="min-h-0 flex-1">
              <DatabaseInspector
                projectId={project.id}
                onDataMutated={() => setLiveReloadNonce((n) => n + 1)}
              />
            </div>
          ) : rightTab === "code" ? (
            currentVersion ? (
              <div className="min-h-0 flex-1">
                <CodeViewer
                  title={project.title}
                  sourceCode={currentVersion.sourceCode}
                  sourceCss={currentVersion.sourceCss}
                />
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-xs text-slate-500">
                <span>尚未提交正式版本源码，请先等待生成完成或在 Race 对比中选择采用方案。</span>
              </div>
            )
          ) : !raceArena ? (
            currentVersion ? (
              <PreviewHost
                dataBaseUrl={`/api/projects/${project.id}/data`}
                sourceCode={currentVersion.sourceCode}
                sourceCss={currentVersion.sourceCss}
                mode="live"
                viewport={viewport}
                reloadNonce={liveReloadNonce}
                selectMode={selectMode}
                onAudit={(report) => setRuntimeAudit(report)}
                onElementSelected={(el) => {
                  setSelectedElement(el);
                  setSelectMode(false);
                  showToast(`已选中 <${el.tagName}> 元素，请输入修改需求`);
                }}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-slate-400">
                <Sparkles className="h-10 w-10 text-indigo-300" />
                <div className="text-sm font-medium text-slate-600">
                  {progress.active ? "正在构建您的应用，预检通过后将在此展示..." : "等待应用生成"}
                </div>
                <div className="max-w-sm text-xs text-slate-400">
                  所有应用运行在零外部 CDN 的安全隔离沙箱内，并在「数据」面板实时可见持久化记录。
                </div>
              </div>
            )
          ) : null}

          {/* Hidden Preflight Sandbox for standard single-variant verification */}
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

      {/* Share & Publish Update Modal */}
      {showShareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">固定版本公开分享与发布管理</h3>
              <button type="button" onClick={() => setShowShareModal(false)}>
                <X className="h-4 w-4 text-slate-400 hover:text-slate-700" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              分享链接锁定在发布时的稳定版本，不会暴露您的历史对话或私有业务数据；访客拥有彼此隔离的独立数据空间。
            </p>

            {activeShare ? (
              <div className="mt-4 space-y-3">
                {shareNeedsUpdate && currentVersion && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <span>
                      线上为 <strong>v{sharedVersionNum ?? "?"}</strong>，工作台已更新至{" "}
                      <strong>v{currentVersion.versionNum}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={shareBusy}
                      onClick={() => void handleUpdateShare()}
                      className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      {shareBusy ? "更新中..." : `更新线上至 v${currentVersion.versionNum}`}
                    </button>
                  </div>
                )}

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
                    {copiedShare ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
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
                  {shareBusy
                    ? "正在生成链接..."
                    : `为当前 v${currentVersion?.versionNum ?? 1} 生成公开分享链接`}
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
