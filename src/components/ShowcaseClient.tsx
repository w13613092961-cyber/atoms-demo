"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Database, GitFork, Loader2, Monitor, Smartphone } from "lucide-react";
import { PreviewHost } from "@/components/PreviewHost";

interface ShowcaseData {
  templateId: string;
  title: string;
  subtitle: string;
  badge: string;
  sourceCode: string;
  sourceCss: string;
}

export function ShowcaseClient({ templateId }: { templateId: string }) {
  const router = useRouter();
  const [showcase, setShowcase] = useState<ShowcaseData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forking, setForking] = useState(false);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    fetch(`/api/showcase/${templateId}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("精选案例不存在");
        const data = (await res.json()) as { showcase: ShowcaseData };
        setShowcase(data.showcase);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "加载失败"))
      .finally(() => setLoading(false));
  }, [templateId]);

  async function handleFork() {
    if (forking) return;
    setForking(true);
    try {
      const res = await fetch(`/api/showcase/${templateId}/fork`, { method: "POST" });
      if (!res.ok) throw new Error("Fork 失败");
      const data = (await res.json()) as { project: { id: string } };
      router.push(`/project/${data.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fork 失败");
      setForking(false);
    }
  }

  async function handleResetDemo() {
    if (!window.confirm("确定清空你在该示例中的体验数据并恢复初始状态？")) return;
    await fetch(`/api/showcase/${templateId}/data`, { method: "DELETE" });
    setReloadNonce((n) => n + 1);
  }

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
        正在加载精选案例...
      </div>
    );
  }

  if (error || !showcase) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-slate-50">
        <div className="text-sm font-semibold text-rose-700">{error || "精选案例不存在"}</div>
        <Link href="/" className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white">
          返回首页
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-slate-50">
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4">
        <div className="flex items-center gap-2.5">
          <Link
            href="/"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            首页
          </Link>
          <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-700">
            {showcase.badge}
          </span>
          <h1 className="text-sm font-bold text-slate-900">{showcase.title}</h1>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 sm:flex">
            <button
              type="button"
              onClick={() => setViewport("desktop")}
              className={`rounded-md p-1.5 ${viewport === "desktop" ? "bg-white shadow-2xs" : "text-slate-500"}`}
            >
              <Monitor className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewport("mobile")}
              className={`rounded-md p-1.5 ${viewport === "mobile" ? "bg-white shadow-2xs" : "text-slate-500"}`}
            >
              <Smartphone className="h-3.5 w-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => void handleResetDemo()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Database className="h-3.5 w-3.5" />
            重置体验数据
          </button>
          <button
            type="button"
            disabled={forking}
            onClick={() => void handleFork()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <GitFork className="h-3.5 w-3.5" />
            {forking ? "Fork 中..." : "Fork 并继续改造"}
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1">
        <PreviewHost
          dataBaseUrl={`/api/showcase/${showcase.templateId}/data`}
          sourceCode={showcase.sourceCode}
          sourceCss={showcase.sourceCss}
          mode="live"
          viewport={viewport}
          reloadNonce={reloadNonce}
        />
      </div>
    </div>
  );
}
