"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Globe } from "lucide-react";
import type { SourceStatus, SourceStatusState } from "@/lib/types";

const DOT_COLOR: Record<SourceStatusState, string> = {
  ok: "bg-emerald-500",
  thin: "bg-amber-500",
  failed: "bg-red-500",
  unused: "bg-slate-300 dark:bg-slate-600",
};

const STATUS_LABEL: Record<SourceStatusState, string> = {
  ok: "OK",
  thin: "Thin text",
  failed: "Failed",
  unused: "Not used",
};

export function SourcesPanel({ sources }: { sources: SourceStatus[] }) {
  const [open, setOpen] = useState(false);

  const okCount = sources.filter((s) => s.status === "ok").length;
  const activeCount = sources.filter((s) => s.status !== "unused").length;

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-5 py-3.5 text-left"
      >
        <div className="flex items-center gap-2.5">
          <Globe className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <span className="text-sm font-semibold text-slate-900 dark:text-white">
            Sources ({sources.length})
          </span>
          {activeCount > 0 && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {okCount}/{activeCount} active sources returned rich content
            </span>
          )}
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-slate-500" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-500" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {sources.map((src) => (
              <a
                key={src.url}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs transition-colors hover:border-indigo-200 hover:bg-indigo-50/40 dark:border-slate-800 dark:bg-slate-800/40 dark:hover:border-indigo-800"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT_COLOR[src.status]}`}
                    title={STATUS_LABEL[src.status]}
                  />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {src.name}
                    </div>
                    <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {src.category} · {STATUS_LABEL[src.status]}
                    </div>
                  </div>
                </div>

                <span className="ml-2 shrink-0 rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 shadow-xs dark:bg-slate-900 dark:text-slate-300">
                  {src.opportunitiesFound} found
                </span>
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
