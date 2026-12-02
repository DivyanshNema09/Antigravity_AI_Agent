"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Moon,
  Radar,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";
import {
  SOURCE_CATEGORIES,
  TRUSTED_SOURCES,
  type SourceCategory,
} from "@/config/sources";
import { OpportunityCard, daysUntil } from "@/components/OpportunityCard";
import { SourcesPanel } from "@/components/SourcesPanel";
import type {
  OpportunityItem,
  OpportunityType,
  RadarEvent,
  RadarStage,
  SourceStatus,
  UnderstoodProfile,
} from "@/lib/types";

interface ExamplePreset {
  label: string;
  lookingFor: string;
  profile: string;
  categories: SourceCategory[];
}

const EXAMPLE_PRESETS: ExamplePreset[] = [
  {
    label: "Paid AI/ML internship, 3rd year B.Tech",
    lookingFor: "Paid AI/ML or data science internship, remote or Bangalore",
    profile:
      "B.Tech CSE, 3rd year, Pune. Skills: Python, PyTorch, NLP, scikit-learn, FastAPI. Looking for summer/remote internships.",
    categories: ["Internships"],
  },
  {
    label: "Hackathons for beginners in web dev",
    lookingFor: "Beginner-friendly online or India hackathons in web development",
    profile:
      "B.Tech IT, 2nd year, Delhi NCR. Skills: React, Next.js, TypeScript, Tailwind CSS, Node.js.",
    categories: ["Hackathons"],
  },
  {
    label: "Scholarships for engineering students",
    lookingFor: "Currently open scholarships and fellowships for engineering undergraduates in India",
    profile:
      "B.E. Electronics, 2nd year, Chennai. Good academic record, interested in merit-cum-means scholarships.",
    categories: ["Scholarships", "Fellowships"],
  },
];

const PIPELINE_STEPS: Array<{ key: RadarStage; label: string }> = [
  { key: "understanding", label: "Understanding you" },
  { key: "searching", label: "Searching trusted sites" },
  { key: "reading", label: "Reading pages" },
  { key: "matching", label: "Matching" },
  { key: "done", label: "Done" },
];

const STAGE_ORDER: Record<RadarStage, number> = {
  understanding: 0,
  searching: 1,
  reading: 2,
  matching: 3,
  done: 4,
  error: -1,
};

const OPPORTUNITY_TYPES: OpportunityType[] = [
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

function initialSources(): SourceStatus[] {
  return TRUSTED_SOURCES.map((s) => ({
    ...s,
    status: "unused",
    chars: 0,
    opportunitiesFound: 0,
  }));
}

interface PagePill {
  url: string;
  label: string;
  status: "fetching" | "ok" | "thin" | "failed";
  chars?: number;
}

export default function HomePage() {
  const [darkMode, setDarkMode] = useState(false);

  const [lookingFor, setLookingFor] = useState("");
  const [profile, setProfile] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<SourceCategory[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [stage, setStage] = useState<RadarStage | null>(null);
  const [stageMessage, setStageMessage] = useState("");
  const [understood, setUnderstood] = useState<UnderstoodProfile | null>(null);
  const [pagePills, setPagePills] = useState<PagePill[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [droppedExpiredCount, setDroppedExpiredCount] = useState(0);
  const [sources, setSources] = useState<SourceStatus[]>(initialSources);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Result filters
  const [typeFilter, setTypeFilter] = useState<OpportunityType | "All">("All");
  const [closingSoonOnly, setClosingSoonOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"fit" | "deadline">("fit");

  useEffect(() => {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    setDarkMode(prefersDark);
    document.documentElement.classList.toggle("dark", prefersDark);
  }, []);

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      return next;
    });
  };

  const toggleCategory = (cat: SourceCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const applyPreset = (preset: ExamplePreset) => {
    setLookingFor(preset.lookingFor);
    setProfile(preset.profile);
    setSelectedCategories(preset.categories);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookingFor.trim() || isLoading) return;

    setIsLoading(true);
    setHasSearched(true);
    setErrorMessage(null);
    setStage("understanding");
    setStageMessage("Starting Opportunity Radar...");
    setUnderstood(null);
    setPagePills([]);
    setOpportunities([]);
    setDroppedExpiredCount(0);
    setSources(initialSources());
    setTypeFilter("All");
    setClosingSoonOnly(false);

    try {
      const res = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lookingFor,
          profile,
          categories: selectedCategories,
        }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        setErrorMessage(
          errData.error || "Something went wrong. Please try again."
        );
        setStage("error");
        setIsLoading(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data:")) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;

          try {
            const event = JSON.parse(jsonStr) as RadarEvent;
            if (event.type === "stage") {
              setStage(event.stage);
              setStageMessage(event.message);
            } else if (event.type === "understood") {
              setUnderstood(event.data);
            } else if (event.type === "page_reading") {
              setPagePills((prev) => {
                const idx = prev.findIndex((p) => p.url === event.url);
                const nextPill: PagePill = {
                  url: event.url,
                  label: event.label,
                  status: event.status,
                  chars: event.chars,
                };
                if (idx === -1) return [...prev, nextPill];
                const copy = [...prev];
                copy[idx] = nextPill;
                return copy;
              });
            } else if (event.type === "sources") {
              setSources(event.sources);
            } else if (event.type === "result") {
              setOpportunities(event.opportunities);
              setDroppedExpiredCount(event.droppedExpiredCount);
              setSources(event.sources);
            } else if (event.type === "error") {
              setErrorMessage(event.message);
              setStage("error");
            }
          } catch {
            // Ignore malformed SSE chunk
          }
        }
      }
    } catch {
      setErrorMessage("Couldn't reach the server. Please check your connection.");
      setStage("error");
    } finally {
      setIsLoading(false);
    }
  };

  const filteredOpportunities = useMemo(() => {
    let list = [...opportunities];

    if (typeFilter !== "All") {
      list = list.filter((item) => item.type === typeFilter);
    }

    if (closingSoonOnly) {
      list = list.filter((item) => {
        const d = daysUntil(item.deadline_iso);
        return d !== null && d >= 0 && d <= 14;
      });
    }

    if (sortBy === "deadline") {
      list.sort((a, b) => {
        if (a.deadline_iso && b.deadline_iso) {
          return a.deadline_iso.localeCompare(b.deadline_iso);
        }
        if (a.deadline_iso) return -1;
        if (b.deadline_iso) return 1;
        return b.fit_score - a.fit_score;
      });
    } else {
      list.sort((a, b) => {
        if (b.fit_score !== a.fit_score) return b.fit_score - a.fit_score;
        if (a.deadline_iso && b.deadline_iso) {
          return a.deadline_iso.localeCompare(b.deadline_iso);
        }
        return 0;
      });
    }

    return list;
  }, [opportunities, typeFilter, closingSoonOnly, sortBy]);

  const currentStageIdx = stage ? STAGE_ORDER[stage] : -1;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="border-b border-slate-200/70 bg-white/80 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-900/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <Radar className="h-5 w-5" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              Opportunity Radar
            </span>
          </div>

          <button
            type="button"
            onClick={toggleDarkMode}
            aria-label="Toggle dark mode"
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6 sm:py-10">
        {/* Hero + Search Form */}
        <section className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8">
          <div className="mx-auto max-w-3xl text-center">
            <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-4xl">
              Opportunity Radar
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 sm:text-base">
              Live opportunities from 20 trusted sources, matched to you
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mx-auto mt-7 max-w-3xl space-y-5">
            <div>
              <label
                htmlFor="lookingFor"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                What are you looking for?
              </label>
              <input
                id="lookingFor"
                type="text"
                required
                value={lookingFor}
                onChange={(e) => setLookingFor(e.target.value)}
                placeholder="e.g. paid ML internship, remote, or AI hackathons"
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-500"
              />
            </div>

            <div>
              <label
                htmlFor="profile"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                About you{" "}
                <span className="font-normal text-slate-500 dark:text-slate-400">
                  (course, year, college/city, skills, interests)
                </span>
              </label>
              <textarea
                id="profile"
                rows={3}
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
                placeholder="e.g. B.Tech CSE 3rd year, Pune. Skills: Python, PyTorch, React. Interested in AI/ML internships and hackathons."
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-500"
              />
            </div>

            {/* Category Chips */}
            <div>
              <span className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Categories
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    selectedCategories.length === 0
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  All (AI chooses)
                </button>
                {SOURCE_CATEGORIES.map((cat) => {
                  const active = selectedCategories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "bg-indigo-600 text-white shadow-xs"
                          : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Example Presets */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                Try an example:
              </span>
              {EXAMPLE_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="rounded-lg border border-indigo-200/80 bg-indigo-50/60 px-2.5 py-1 text-xs font-medium text-indigo-700 transition-colors hover:bg-indigo-100/80 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/70"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={isLoading || !lookingFor.trim()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3.5 text-base font-semibold text-white shadow-sm transition-all hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-500 dark:hover:bg-indigo-600"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Scanning live opportunities...
                </>
              ) : (
                <>
                  <Search className="h-5 w-5" />
                  Find opportunities
                </>
              )}
            </button>
          </form>
        </section>

        {/* Error Alert */}
        {errorMessage && (
          <div className="flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="h-5 w-5 shrink-0 text-red-500" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Live Progress Tracker */}
        {stage && stage !== "error" && (
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                {PIPELINE_STEPS.map((step, index) => {
                  const stepOrder = STAGE_ORDER[step.key];
                  const isDone =
                    stage === "done" || currentStageIdx > stepOrder;
                  const isActive =
                    stage !== "done" && currentStageIdx === stepOrder;

                  return (
                    <div key={step.key} className="flex items-center gap-2">
                      <div
                        className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                          isDone
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : isActive
                              ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/30 dark:bg-indigo-950/60 dark:text-indigo-300"
                              : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                      >
                        {isDone ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                        ) : isActive ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                        ) : (
                          <span className="h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                        )}
                        {step.label}
                      </div>
                      {index < PIPELINE_STEPS.length - 1 && (
                        <span className="hidden text-slate-300 dark:text-slate-700 sm:inline">
                          →
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {stageMessage && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {stageMessage}
                </span>
              )}
            </div>

            {/* Extracted Keyword Chips */}
            {understood && understood.keywords.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-3.5 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  What AI understood:
                </span>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {understood.keywords.map((kw) => (
                    <span
                      key={kw}
                      className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                    >
                      {kw}
                    </span>
                  ))}
                  {understood.level && (
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      Level: {understood.level}
                    </span>
                  )}
                  {understood.location_preference && (
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      Location: {understood.location_preference}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Page Reading Pills */}
            {pagePills.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-3.5 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Pages read ({pagePills.length}):
                </span>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {pagePills.map((pill) => {
                    const pillStyle =
                      pill.status === "ok"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900"
                        : pill.status === "thin"
                          ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900"
                          : pill.status === "failed"
                            ? "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900"
                            : "bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";

                    return (
                      <span
                        key={pill.url}
                        title={pill.url}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${pillStyle}`}
                      >
                        {pill.status === "fetching" && (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        )}
                        {pill.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Results & Filters */}
        {hasSearched && !isLoading && !errorMessage && (
          <section className="space-y-4">
            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900 md:flex-row md:items-center">
              {/* Type Filter Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTypeFilter("All")}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    typeFilter === "All"
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  All ({opportunities.length})
                </button>
                {OPPORTUNITY_TYPES.map((t) => {
                  const count = opportunities.filter((o) => o.type === t).length;
                  if (count === 0) return null;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        typeFilter === t
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {t} ({count})
                    </button>
                  );
                })}
              </div>

              {/* Closing soon + Sort */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setClosingSoonOnly((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    closingSoonOnly
                      ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  Closing soon
                </button>

                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Sort:</span>
                  <select
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as "fit" | "deadline")
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <option value="fit">Best match</option>
                    <option value="deadline">Deadline</option>
                  </select>
                </div>
              </div>
            </div>

            {droppedExpiredCount > 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Filtered out {droppedExpiredCount} expired opportunity item(s).
              </p>
            )}

            {filteredOpportunities.length > 0 ? (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {filteredOpportunities.map((item, idx) => (
                  <OpportunityCard
                    key={`${item.link}-${item.title}-${idx}`}
                    item={item}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900">
                <p className="text-base font-semibold text-slate-800 dark:text-slate-200">
                  No currently open opportunities matched those filters
                </p>
                <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                  Try broadening your keywords, selecting &ldquo;All&rdquo;
                  categories, or turning off the &ldquo;Closing soon&rdquo;
                  filter.
                </p>
              </div>
            )}
          </section>
        )}

        {/* Collapsible Sources Panel */}
        <SourcesPanel sources={sources} />
      </main>
    </div>
  );
}
