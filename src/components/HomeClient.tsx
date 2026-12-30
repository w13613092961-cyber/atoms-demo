"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { loadLocalRuntimeBundle } from "@/lib/runtime/sandbox";
import {
  ArrowRight,
  FolderKanban,
  GitFork,
  Info,
  Pencil,
  Sparkles,
  Trash2,
  Check,
  X,
  Users,
  Zap,
  Swords,
} from "lucide-react";

type GenerationMode = "team" | "engineer" | "race";

interface ProjectSummary {
  id: string;
  title: string;
  currentVersionId: string | null;
  forkedFromType: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RecommendedPromptItem {
  id: string;
  label: string;
  tag: string;
  prompt: string;
}

interface ShowcaseSummary {
  templateId: string;
  title: string;
  subtitle: string;
  badge: string;
}

export function HomeClient() {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<GenerationMode>("team");
  const [creating, setCreating] = useState(false);
  const [forkingId, setForkingId] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [recommendedPrompts, setRecommendedPrompts] = useState<RecommendedPromptItem[]>([]);
  const [showcases, setShowcases] = useState<ShowcaseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  async function fetchHomeData() {
    try {
      const res = await fetch("/api/projects", { cache: "no-store" });
      if (!res.ok) throw new Error("加载项目列表失败");
      const data = (await res.json()) as {
        projects: ProjectSummary[];
        recommendedPrompts: RecommendedPromptItem[];
        showcases: ShowcaseSummary[];
      };
      setProjects(data.projects ?? []);
      setRecommendedPrompts(data.recommendedPrompts ?? []);
      setShowcases(data.showcases ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchHomeData();
    // Pre-warm sandbox runtime assets in the background so workspace/showcase previews boot instantly.
    const t = setTimeout(() => {
      void loadLocalRuntimeBundle().catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, []);

  async function handleStartPrompt(rawPrompt?: string, overrideMode?: GenerationMode) {
    const text = (rawPrompt ?? prompt).trim();
    if (!text || creating) return;

    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: text.slice(0, 24) }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errData.message || "创建项目失败");
      }
      const data = (await res.json()) as { project: { id: string } };
      sessionStorage.setItem(
        `atoms_initial_prompt_${data.project.id}`,
        JSON.stringify({ prompt: text, mode: overrideMode ?? mode })
      );
      router.push(`/project/${data.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建项目失败");
      setCreating(false);
    }
  }

  async function handleForkShowcase(templateId: string) {
    if (forkingId) return;
    setForkingId(templateId);
    setError(null);
    try {
      const res = await fetch(`/api/showcase/${templateId}/fork`, {
        method: "POST",
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errData.message || "Fork 精选案例失败");
      }
      const data = (await res.json()) as { project: { id: string } };
      router.push(`/project/${data.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fork 失败");
      setForkingId(null);
    }
  }

  async function handleRename(id: string) {
    const trimmed = editingTitle.trim();
    if (!trimmed) return;
    try {
      const res = await fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: trimmed }),
      });
      if (!res.ok) throw new Error("重命名失败");
      setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, title: trimmed } : p)));
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "重命名失败");
    }
  }

  async function handleDelete(id: string, title: string) {
    if (!window.confirm(`确定删除项目「${title}」？其关联对话、版本、分享链接和业务数据都将一并清除。`)) {
      return;
    }
    try {
      const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("删除失败");
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-white to-slate-50">
      <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-xs">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-slate-900">Atoms Demo</span>
              <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                Multi-Agent App Studio
              </span>
            </div>
          </div>
          <div className="text-xs text-slate-500">Team / Race 模式 · 可视化点选 · 云端数据面板</div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-20 pt-12">
        {/* Hero Prompt Box */}
        <section className="mx-auto max-w-3xl text-center">
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            你想创造什么网页应用？
          </h1>
          <p className="mt-3 text-sm text-slate-600 sm:text-base">
            与 AI 虚拟软件团队（Emma 产品 / Bob 架构 / Alex 工程）协作，生成具备
            <strong className="font-semibold text-indigo-600">真实交互与云端数据持久化</strong>
            的应用；支持点选元素微调与 Race Mode 双方案 PK。
          </p>

          <div className="mt-7 rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-lg shadow-slate-200/60 focus-within:border-indigo-400 focus-within:ring-4 focus-within:ring-indigo-100">
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleStartPrompt();
                }
              }}
              maxLength={3000}
              placeholder="例如：帮我创建一个每日习惯打卡应用，支持添加习惯、完成今日打卡、查看完成率，刷新页面后保留数据..."
              className="w-full resize-none border-0 bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
              {/* Mode Selector */}
              <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setMode("team")}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    mode === "team" ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600 hover:text-slate-900"
                  }`}
                  title="Emma 先拆解计划，再由 Alex 编写代码"
                >
                  <Users className="h-3.5 w-3.5" />
                  Team Mode
                </button>
                <button
                  type="button"
                  onClick={() => setMode("engineer")}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    mode === "engineer" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
                  }`}
                  title="跳过规划，直连 Alex 极速生成"
                >
                  <Zap className="h-3.5 w-3.5" />
                  Engineer 极速
                </button>
                <button
                  type="button"
                  onClick={() => setMode("race")}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    mode === "race"
                      ? "bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                  title="同时并行生成两套不同风格方案左右分屏 PK，择优采用"
                >
                  <Swords className="h-3.5 w-3.5" />
                  Race 双方案 PK
                </button>
              </div>

              <button
                type="button"
                disabled={!prompt.trim() || creating}
                onClick={() => void handleStartPrompt()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {creating ? "正在创建工作台..." : mode === "race" ? "启动双方案 PK" : "生成应用"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {error && (
            <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-left text-xs text-rose-700">
              {error}
            </div>
          )}

          {/* Verified Recommended Prompts */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <span className="text-xs font-medium text-slate-500">试试这些精选需求：</span>
            {recommendedPrompts.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={creating}
                onClick={() => {
                  setPrompt(item.prompt);
                  void handleStartPrompt(item.prompt);
                }}
                className="group inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700"
              >
                <span>{item.label}</span>
                <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 group-hover:bg-indigo-100 group-hover:text-indigo-700">
                  {item.tag}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Showcase Gallery */}
        <section className="mt-14">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900">精选应用 Showcase（零等待体验）</h2>
              <p className="text-xs text-slate-500">
                预置真实可运行示例，与 AI 生成应用共享同一隔离运行时；可秒开操作或一键 Fork 二次改造
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {showcases.map((item) => (
              <div
                key={item.templateId}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs transition hover:border-indigo-200 hover:shadow-md"
              >
                <div>
                  <span className="inline-block rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-medium text-violet-700">
                    {item.badge}
                  </span>
                  <h3 className="mt-3 text-base font-bold text-slate-900">{item.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{item.subtitle}</p>
                </div>
                <div className="mt-5 flex items-center gap-2">
                  <Link
                    href={`/showcase/${item.templateId}`}
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs font-semibold text-slate-800 transition hover:bg-slate-100"
                  >
                    在线体验
                  </Link>
                  <button
                    type="button"
                    disabled={forkingId === item.templateId}
                    onClick={() => void handleForkShowcase(item.templateId)}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                  >
                    <GitFork className="h-3.5 w-3.5" />
                    {forkingId === item.templateId ? "Fork 中..." : "Fork 并改造"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* My Projects */}
        <section className="mt-14">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderKanban className="h-5 w-5 text-indigo-600" />
              <h2 className="text-lg font-bold text-slate-900">我的最近项目</h2>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
              <Info className="h-3.5 w-3.5 shrink-0" />
              <span>项目保存在当前浏览器的匿名私有工作空间中，清除 Cookie 或更换设备后无法找回未分享项目。</span>
            </div>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
              正在加载您的工作空间...
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center text-sm text-slate-500">
              还没有创建过项目。在上方输入想法，或直接 Fork 一个精选案例开始体验吧！
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-indigo-200"
                >
                  <div>
                    {editingId === p.id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void handleRename(p.id);
                            if (e.key === "Escape") setEditingId(null);
                          }}
                          maxLength={80}
                          autoFocus
                          className="w-full rounded-lg border border-indigo-400 px-2 py-1 text-sm font-semibold focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRename(p.id)}
                          className="rounded-md bg-indigo-600 p-1.5 text-white hover:bg-indigo-700"
                          aria-label="确认重命名"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-md bg-slate-100 p-1.5 text-slate-600 hover:bg-slate-200"
                          aria-label="取消重命名"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <Link
                        href={`/project/${p.id}`}
                        className="block truncate text-sm font-bold text-slate-900 hover:text-indigo-600"
                      >
                        {p.title}
                      </Link>
                    )}
                    <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-400">
                      <span>{p.currentVersionId ? "已生成可运行版本" : "空白草稿"}</span>
                      <span>·</span>
                      <span>
                        {new Date(p.updatedAt).toLocaleString("zh-CN", {
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                    <Link
                      href={`/project/${p.id}`}
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                    >
                      打开工作台 →
                    </Link>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(p.id);
                          setEditingTitle(p.title);
                        }}
                        className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title="重命名项目"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(p.id, p.title)}
                        className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="删除项目"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
