import type { SourceCategory } from "@/config/sources";

export type OpportunityType =
  | "Internship"
  | "Hackathon"
  | "Competition"
  | "Scholarship"
  | "Fellowship"
  | "Open Source";

export type OpportunityMode =
  | "Online"
  | "In-person"
  | "Hybrid"
  | "Remote"
  | "Unknown";

export interface UnderstoodProfile {
  categories: SourceCategory[];
  keywords: string[];
  skills: string[];
  level: string;
  location_preference: string;
  search_queries: string[];
}

export interface TriagedUrl {
  url: string;
  reason: string;
}

export interface OpportunityItem {
  title: string;
  organization: string;
  type: OpportunityType;
  mode: OpportunityMode;
  location: string;
  deadline_text: string;
  deadline_iso: string | null;
  eligibility: string;
  stipend_or_prize: string | null;
  link: string;
  evidence: string;
  keyword_matches: string[];
  fit_score: number;
  why_it_fits: string;
  source_name: string;
  source_domain: string;
}

export type SourceStatusState = "ok" | "thin" | "failed" | "unused";

export interface SourceStatus {
  name: string;
  url: string;
  domain: string;
  category: SourceCategory;
  jsHeavy: boolean;
  status: SourceStatusState;
  chars: number;
  opportunitiesFound: number;
}

export type RadarStage =
  | "understanding"
  | "searching"
  | "reading"
  | "matching"
  | "done"
  | "error";

export type RadarEvent =
  | {
      type: "stage";
      stage: RadarStage;
      message: string;
    }
  | {
      type: "understood";
      data: UnderstoodProfile;
    }
  | {
      type: "page_reading";
      url: string;
      label: string;
      status: "fetching" | "ok" | "thin" | "failed";
      chars?: number;
    }
  | {
      type: "sources";
      sources: SourceStatus[];
    }
  | {
      type: "result";
      opportunities: OpportunityItem[];
      droppedExpiredCount: number;
      sources: SourceStatus[];
    }
  | {
      type: "error";
      message: string;
    };
