import type { Episode, ScriptJson } from "../types";

export type AtharBlueprint =
  | "athar_tiktok_ar"
  | "athar_youtube_ar"
  | "documentary_longform_en";

export type AtharPillarTag =
  | "brain_habits"
  | "decision_biases"
  | "rare_cases"
  | "money_psychology";

export type PitchStatus = "pending_approval" | "approved" | "rejected";
export type ApprovalMode = "manual" | "auto";
export type AtharTabId = "decision" | "neural" | "archive" | "engine";

export interface PipelineControlFlags {
  ENABLE_SCRIPT_CRITIC: boolean;
  ENABLE_CODE_GUARD: boolean;
  ENABLE_VISUAL_CRITIC: boolean;
  APPROVAL_MODE: ApprovalMode;
}

export interface RejectedAlternativePitch {
  angle_id?: string;
  title: string;
  story_source?: string;
  angle?: string;
  hook_3s?: string;
  outro_question?: string;
  thumbnail_concept?: string | null;
  story_realism?: number;
  counterintuitive_shock?: number;
  hook_3s_strength?: number;
  court_score?: number;
  elimination_reason?: string;
}

export interface EditorialPitch {
  id: string;
  blueprint: AtharBlueprint;
  pillar_tag: AtharPillarTag;
  title: string;
  thumbnail_concept: string | null;
  story_source: string;
  angle: string;
  hook_3s: string;
  outro_question: string | null;
  court_score: number;
  court_reasoning: string;
  rejected_alternatives: RejectedAlternativePitch[];
  status: PitchStatus;
  rejection_note: string | null;
  created_at: string;
}

export interface EditorialBlacklistItem {
  id: string;
  term: string;
  category: string;
  active: boolean;
  notes: string | null;
  created_at: string;
}

export interface ScriptCriticReportData {
  status?: string;
  passed?: boolean;
  score?: number;
  issues?: string[];
  skipped?: boolean;
  retries_used?: number;
  word_count?: number;
  llm_used?: boolean;
  llm_fallback_reason?: string | null;
}

export interface CodeGuardReportData {
  status?: string;
  passed?: boolean;
  score?: number;
  violations_found?: string[];
  skipped?: boolean;
  applied_repairs_count?: number;
}

export interface VisualCriticReportData {
  status?: string;
  passed?: boolean;
  score?: number;
  defects?: string[];
  skipped?: boolean;
  vision_fallback_used?: boolean;
  fallback_reason?: string | null;
  retries_used?: number;
  keyframes?: Array<Record<string, unknown>>;
}

export interface CriticAppliedRepair {
  stage?: string;
  rule?: string;
  detail?: string;
  scene_id?: string;
  [key: string]: unknown;
}

export interface CriticCouncilReportRow {
  id: string;
  episode_number: number | null;
  pitch_id: string | null;
  blueprint: AtharBlueprint | string;
  overall_passed: boolean;
  retries_used: number;
  script_critic_report: ScriptCriticReportData;
  code_guard_report: CodeGuardReportData;
  visual_critic_report: VisualCriticReportData;
  applied_repairs: CriticAppliedRepair[];
  contact_sheet_url: string | null;
  vision_fallback_used: boolean;
  created_at: string;
}

export interface AtharEpisode extends Episode {
  contact_sheet_url?: string | null;
  critic_report?: CriticCouncilReportRow | null;
}

export type CriticTierState = "passed" | "failed" | "skipped" | "unknown";

export interface GitHubWorkflowJobStepSummary {
  name: string;
  status: string;
  conclusion: string | null;
  number?: number;
}

export interface GitHubWorkflowJobSummary {
  name: string;
  status: string;
  conclusion: string | null;
  steps?: GitHubWorkflowJobStepSummary[];
}

export interface GitHubWorkflowRunSummary {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string | null;
  created_at: string | null;
  updated_at?: string | null;
  jobs?: GitHubWorkflowJobSummary[];
}

export interface DashboardTelemetry {
  editorial_brain: {
    status: "THINKING" | "READY";
    pending_count: number;
    recent_scores: number[];
  };
  critic_council: {
    first_pass_rate_pct: number | null;
    total_reports: number;
    first_pass_count: number;
    triad: {
      script_critic: CriticTierState;
      code_guard: CriticTierState;
      visual_critic: CriticTierState;
    };
    latest_report_at: string | null;
  };
  production_queue: {
    state: "LIVE" | "IDLE";
    active_count: number;
    github_runs_active: number;
    db_jobs_active: number;
    runs: GitHubWorkflowRunSummary[];
    latest_runs?: GitHubWorkflowRunSummary[];
  };
  archive: {
    completed_count: number;
    total_episodes: number;
    next_episode_number_preview: number;
  };
}

export interface EditorialDashboardPayload {
  ok: boolean;
  pending_pitch: EditorialPitch | null;
  telemetry: DashboardTelemetry;
  episodes: AtharEpisode[];
  critic_reports: CriticCouncilReportRow[];
  pipeline_flags: PipelineControlFlags;
  channel_handle: string;
  warnings?: string[];
  error?: string;
}

export interface InfrastructureServiceHealth {
  status: "connected" | "error" | "unconfigured";
  ok: boolean;
  http_status?: number;
  latency_ms: number | null;
  repo?: string;
  detail: string;
}

export interface EditorialHealthResponse {
  ok: boolean;
  checked_at: string;
  supabase: InfrastructureServiceHealth;
  github_actions: InfrastructureServiceHealth;
  error?: string;
}

export type StudioIncidentSeverity = "critical" | "warning";
export type StudioIncidentSource =
  | "GitHub Actions"
  | "Supabase"
  | "API"
  | "توليد الفيديو";

export interface StudioIncident {
  id: string;
  severity: StudioIncidentSeverity;
  source: StudioIncidentSource;
  messageAr: string;
  technicalDetails: string;
  timestamp: string;
  actionUrl?: string;
  read: boolean;
  fingerprint?: string;
  historical?: boolean;
}

export interface DiagnosticWorkflowRunSummary {
  id: number;
  run_number: number | null;
  status: "queued" | "in_progress" | "completed" | string;
  conclusion: "success" | "failure" | "cancelled" | string | null;
  created_at: string | null;
  updated_at: string | null;
  html_url: string | null;
  display_title: string;
}

export interface EditorialDiagnosticsResponse {
  ok: boolean;
  checked_at: string;
  env_audit: {
    supabase_url_present: boolean;
    supabase_key_present: boolean;
    github_token_present: boolean;
    github_repo: string;
  };
  supabase: InfrastructureServiceHealth;
  github_actions: InfrastructureServiceHealth;
  latest_run?: DiagnosticWorkflowRunSummary | null;
  recent_runs: DiagnosticWorkflowRunSummary[];
  incidents: Array<Omit<StudioIncident, "read">>;
  warnings?: string[];
  error?: string;
}

export const PILLAR_LABELS_AR: Record<AtharPillarTag, string> = {
  brain_habits: "عادات الدماغ والتركيز",
  decision_biases: "انحيازات القرار الخفية",
  rare_cases: "حالات وقصص نادرة",
  money_psychology: "سيكولوجية المال",
};

export const BLUEPRINT_LABELS_AR: Record<AtharBlueprint, string> = {
  athar_tiktok_ar: "تيك توك أثر 9:16",
  athar_youtube_ar: "يوتيوب أثر 16:9",
  documentary_longform_en: "وثائقي إنجليزي 16:9",
};

/**
 * Package 4B Typed Integration Contract — LiveNeuralPipelineCanvas
 * Drop-in mount inside NeuralNetworkPage (`الشبكة العصبية`).
 */
export interface LiveNeuralPipelineCanvasProps {
  telemetry: DashboardTelemetry | null;
  pendingPitch: EditorialPitch | null;
  latestCriticReport: CriticCouncilReportRow | null;
  recentEpisodes: AtharEpisode[];
  pipelineFlags: PipelineControlFlags;
  activeRuns: GitHubWorkflowRunSummary[];
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onSelectEpisode: (episodeId: string) => void;
  onTriggerHunt: (blueprint?: AtharBlueprint) => Promise<void>;
}

/**
 * Package 4B Typed Integration Contract — LiveAssemblyRoom
 * Drop-in mount inside AssemblyRoomPage (`/assembly/:episodeId`).
 */
export interface LiveAssemblyRoomProps {
  episodeId: string;
  episode: AtharEpisode | null;
  criticReport: CriticCouncilReportRow | null;
  contactSheetUrl: string | null;
  scriptJson: ScriptJson | null;
  pipelineFlags: PipelineControlFlags;
  loading: boolean;
  error: string | null;
  onBackToArchive: () => void;
  onRefresh: () => Promise<void>;
  onOpenLegacyWorkspace?: (episode: AtharEpisode) => void;
}
