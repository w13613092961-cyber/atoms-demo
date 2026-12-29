"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Database, GitFork, Loader2, Sparkles } from "lucide-react";
import { PreviewHost } from "@/components/PreviewHost";

interface PublicShareData {
  slug: string;
  title: string;
  versionNum: number;
  sourceCode: string;
  sourceCss: string;
  runtimeVersion: string;
}

export function ShareClient({ slug }: { slug: string }) {
  const router = useRouter();
  const [share, setShare] = useState<PublicShareData | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState<{ status: number; message: string } | null>(null);
  const [forking, setForking] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    fetch(`/api/public/shares/${slug}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { message?: string };
          setErrorState({
            status: res.status,
            message: err.message || (res.status === 410 ? "该分享链接已被作者撤销。" : "分享链接不存在。"),
          });
          return;
        }
        const data = (await res.json()) as { share: PublicShareData };
        setShare(data.share);
      })
      .catch(() => setErrorState({ status: 500, message: "加载分享应用失败。" }))
      .finally(() => setLoading(false));
  }, [slug]);

  async function handleFork() {
    if (forking) return;
    setForking(true);
    try {
      const res = await fetch(`/api/public/shares/${slug}/fork`, { method: "POST" });
      if (res.status === 410) {
        setErrorState({ status: 410, message: "该分享链接已被作者撤销，无法 Fork。" });
        return;
      }
      if (!res.ok) throw new Error("Fork 失败");
      const data = (await res.json()) as { project: { id: string } };
      router.push(`/project/${data.project.id}`);
    } catch {
      setForking(false);
    }
  }

  async function handleResetVisitorData() {
    if (!window.confirm("确定清空你在此分享页的个人体验数据？（不会影响原作者或其他访客）")) {
      return;
    }
    const res = await fetch(`/api/public/shares/${slug}/data`, { method: "DELETE" });
    if (res.status === 410) {
      setErrorState({ status: 410, message: "该分享链接已被作者撤销。" });
      return;
    }
    setReloadNonce((n) => n + 1);
  }

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
        正在加载分享应用...
      </div>
    );
  }

  if (errorState || !share) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-slate-50 p-6 text-center">
        <AlertTriangle className="h-10 w-10 text-amber-500" />
        <h1 className="text-base font-bold text-slate-900">
          {errorState?.status === 410 ? "分享链接已撤销" : "无法访问分享页"}
        </h1>
        <p className="max-w-md text-xs text-slate-600">{errorState?.message}</p>
        <Link
          href="/"
          className="mt-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
        >
          前往 Atoms Demo 首页
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-slate-50">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4">
        <div className="flex items-center gap-2">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600">
            <Sparkles className="h-3.5 w-3.5" />
            Atoms Demo
          </Link>
          <span className="text-slate-300">/</span>
          <span className="text-sm font-bold text-slate-900">{share.title}</span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
            固定版本 v{share.versionNum} · 访客独立数据空间
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleResetVisitorData()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Database className="h-3.5 w-3.5" />
            重置我的数据
          </button>
          <button
            type="button"
            disabled={forking}
            onClick={() => void handleFork()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <GitFork className="h-3.5 w-3.5" />
            {forking ? "Fork 中..." : "Fork 到我的工作台"}
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1">
        <PreviewHost
          dataBaseUrl={`/api/public/shares/${share.slug}/data`}
          sourceCode={share.sourceCode}
          sourceCss={share.sourceCss}
          mode="live"
          reloadNonce={reloadNonce}
          onShareRevoked={() =>
            setErrorState({ status: 410, message: "该分享链接已被作者撤销，后续访问与数据操作已禁用。" })
          }
        />
      </div>
    </div>
  );
}
