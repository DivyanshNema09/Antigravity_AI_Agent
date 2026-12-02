import { Calendar, ExternalLink, MapPin, Award, Users } from "lucide-react";
import type { OpportunityItem, OpportunityType } from "@/lib/types";

const TYPE_BADGE_STYLES: Record<OpportunityType, string> = {
  Internship:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
  Hackathon:
    "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800",
  Competition:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
  Scholarship:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  Fellowship:
    "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
  "Open Source":
    "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
};

export function daysUntil(deadlineIso: string | null): number | null {
  if (!deadlineIso) return null;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const target = new Date(`${deadlineIso}T00:00:00Z`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function getScoreCircleStyle(score: number): string {
  if (score >= 8) {
    return "bg-emerald-100 text-emerald-800 ring-emerald-500/30 dark:bg-emerald-950/80 dark:text-emerald-300 dark:ring-emerald-500/40";
  }
  if (score >= 5) {
    return "bg-amber-100 text-amber-800 ring-amber-500/30 dark:bg-amber-950/80 dark:text-amber-300 dark:ring-amber-500/40";
  }
  return "bg-slate-100 text-slate-600 ring-slate-400/30 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-600/40";
}

export function OpportunityCard({ item }: { item: OpportunityItem }) {
  const days = daysUntil(item.deadline_iso);
  const isClosingSoon = days !== null && days >= 0 && days <= 7;
  const noDeadline = !item.deadline_iso;

  return (
    <article className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition-shadow hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
      <div>
        {/* Top row: Type badge + Fit score circle */}
        <div className="mb-3 flex items-start justify-between gap-3">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${TYPE_BADGE_STYLES[item.type]}`}
          >
            {item.type}
          </span>

          <div
            title={`Fit score: ${item.fit_score}/10`}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ring-2 ${getScoreCircleStyle(
              item.fit_score
            )}`}
          >
            {item.fit_score}
          </div>
        </div>

        {/* Title & Organization */}
        <h3 className="text-base font-semibold leading-snug text-slate-900 dark:text-white">
          {item.title}
        </h3>
        <p className="mt-1 text-sm font-medium text-slate-600 dark:text-slate-300">
          {item.organization}
        </p>

        {/* Meta details */}
        <div className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>
              {item.mode}
              {item.location ? ` · ${item.location}` : ""}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Calendar
              className={`h-3.5 w-3.5 shrink-0 ${
                isClosingSoon
                  ? "text-red-500"
                  : noDeadline
                    ? "text-slate-400"
                    : "text-slate-400"
              }`}
            />
            {noDeadline ? (
              <span className="text-slate-500 dark:text-slate-400">
                Deadline not listed
              </span>
            ) : isClosingSoon ? (
              <span className="font-semibold text-red-600 dark:text-red-400">
                {item.deadline_text} ({days === 0 ? "Today" : `${days}d left`})
              </span>
            ) : (
              <span className="text-slate-700 dark:text-slate-300">
                {item.deadline_text}
              </span>
            )}
          </div>

          {item.stipend_or_prize && (
            <div className="flex items-center gap-1.5">
              <Award className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {item.stipend_or_prize}
              </span>
            </div>
          )}

          <div className="flex items-start gap-1.5">
            <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="line-clamp-2">{item.eligibility}</span>
          </div>
        </div>

        {/* Why it fits */}
        <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs italic leading-relaxed text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
          &ldquo;{item.why_it_fits}&rdquo;
        </p>

        {/* Matched keyword chips */}
        {item.keyword_matches.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.keyword_matches.slice(0, 5).map((kw) => (
              <span
                key={kw}
                className="rounded-md bg-indigo-50/80 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300"
              >
                {kw}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Footer: Source + Apply/View */}
      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
        <span className="truncate text-xs text-slate-500 dark:text-slate-400">
          via {item.source_name}
        </span>

        <a
          href={item.link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600"
        >
          Apply / View
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </article>
  );
}
