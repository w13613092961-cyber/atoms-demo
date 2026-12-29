"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Database, RefreshCw, Trash2, KeyRound, Loader2 } from "lucide-react";

interface DbRecord {
  key: string;
  value: unknown;
  sizeBytes: number;
  itemCount: number;
  updatedAt: string;
}

interface DatabaseInspectorProps {
  projectId: string;
  onDataMutated?: () => void;
}

export function DatabaseInspector({ projectId, onDataMutated }: DatabaseInspectorProps) {
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<DbRecord[]>([]);
  const [limit, setLimit] = useState(50);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/data`, { cache: "no-store" });
      if (!res.ok) throw new Error("读取数据库记录失败");
      const data = (await res.json()) as {
        limit: number;
        records: DbRecord[];
      };
      setLimit(data.limit ?? 50);
      setRecords(data.records ?? []);
      setSelectedKey((prev) => {
        if (prev && data.records.some((r) => r.key === prev)) return prev;
        return data.records[0]?.key ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleDeleteKey(key: string) {
    if (!window.confirm(`确定删除键「${key}」对应的业务数据？`)) return;
    const res = await fetch(`/api/projects/${projectId}/data/${encodeURIComponent(key)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      await loadData();
      onDataMutated?.();
    }
  }

  async function handleResetAll() {
    if (!window.confirm("确定清空该项目全部 atomsDB 持久化业务数据？")) return;
    const res = await fetch(`/api/projects/${projectId}/data`, { method: "DELETE" });
    if (res.ok) {
      await loadData();
      onDataMutated?.();
    }
  }

  const activeRecord = records.find((r) => r.key === selectedKey) ?? null;

  return (
    <div className="flex h-full flex-col bg-slate-50">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-indigo-600" />
          <span className="text-xs font-bold text-slate-900">Atoms Cloud Database（atomsDB 实时存储）</span>
          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
            {records.length} / {limit} Keys
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新
          </button>
          {records.length > 0 && (
            <button
              type="button"
              onClick={() => void handleResetAll()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空全部
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="m-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      {loading && records.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-500" />
          正在查询持久化数据...
        </div>
      ) : records.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <Database className="h-9 w-9 text-slate-300" />
          <div className="text-sm font-semibold text-slate-600">当前应用尚未写入业务数据</div>
          <p className="max-w-sm text-xs text-slate-400">
            切换到「预览」Tab 在生成的应用中新增或操作数据后，这里会实时展示后端数据库落盘的 JSON 记录。
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* Key list sidebar */}
          <div className="w-56 shrink-0 space-y-1 overflow-y-auto border-r border-slate-200 bg-white p-2.5">
            {records.map((rec) => {
              const active = rec.key === activeRecord?.key;
              return (
                <button
                  key={rec.key}
                  type="button"
                  onClick={() => setSelectedKey(rec.key)}
                  className={`flex w-full flex-col rounded-lg px-2.5 py-2 text-left transition ${
                    active ? "bg-indigo-50 text-indigo-900" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <KeyRound className="h-3 w-3 shrink-0 text-indigo-500" />
                    <span className="truncate">{rec.key}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                    <span>{rec.itemCount} 项</span>
                    <span>{(rec.sizeBytes / 1024).toFixed(2)} KB</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Record JSON Detail */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-950 text-slate-100">
            {activeRecord && (
              <>
                <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2 text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono font-semibold text-indigo-300">{activeRecord.key}</span>
                    <span className="text-[11px] text-slate-400">
                      更新于 {new Date(activeRecord.updatedAt).toLocaleString("zh-CN")}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteKey(activeRecord.key)}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-800/70 bg-rose-950/60 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-900/60"
                  >
                    <Trash2 className="h-3 w-3" />
                    删除此 Key
                  </button>
                </div>
                <div className="flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed text-emerald-300">
                  <pre className="whitespace-pre-wrap break-words">
                    {JSON.stringify(activeRecord.value, null, 2)}
                  </pre>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
