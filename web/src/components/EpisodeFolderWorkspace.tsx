import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  Dna,
  FileText,
  Folder,
  Image as ImageIcon,
  Megaphone,
  PlayCircle,
} from "lucide-react";
import {
  deriveBookFolderInfo,
  formatDossierBadge,
  getPerformanceBadge,
  resolveFileNumber,
  resolveJuryDecision,
  resolveProductionMode,
} from "../lib/factory";
import { CompletedOutputCard } from "./CompletedOutputCard";
import { ForensicAnalyticsTab } from "./ForensicAnalyticsTab";
import { JuryDecisionBadge } from "./JuryDecisionBadge";
import { MediaSwapStudio } from "./MediaSwapStudio";
import { ProgressTracker } from "./ProgressTracker";
import { PublishKitPanel } from "./PublishKitPanel";
import { ScriptEditor } from "./ScriptEditor";
import type {
  ChannelPlaybook,
  ClonedWinnerIdea,
  Episode,
  ExploitMode,
  ScriptJson,
} from "../types";

export type EpisodeWorkspaceTab =
  | "dna_script"
  | "media_swap"
  | "video_render"
  | "publish_kit"
  | "analytics";

interface EpisodeFolderWorkspaceProps {
  episode: Episode;
  allEpisodes: Episode[];
  playbook: ChannelPlaybook | null;
  channelHandle?: string;
  actionsUrl: string;
  busy: boolean;
  extractingShorts: boolean;
  cloningWinner: boolean;
  childShorts: Episode[];
  onBackToLibrary: () => void;
  onRefresh: () => Promise<void>;
  onSaveDraft: (patch: {
    title: string;
    cover_headline: string;
    caption: string;
    pinned_comment: string;
    script_json: ScriptJson;
  }) => Promise<void>;
  onApproveAndRender: (patch: {
    title: string;
    cover_headline: string;
    caption: string;
    pinned_comment: string;
    script_json: ScriptJson;
  }) => Promise<void>;
  onSaveMediaSelections: (nextScript: ScriptJson) => Promise<void>;
  onRenderWithMedia: (nextScript: ScriptJson) => Promise<void>;
  onRetryRender: () => Promise<void>;
  onExtractShorts: () => Promise<void>;
  onSelectEpisode: (episodeId: string) => void;
  onTriggerForensicWorkflow: (
    mode: "analyze_analytics" | "run_forensic" | "clone_winner",
    ep: Episode,
    extraParam?: string,
  ) => Promise<void>;
  onCloneWinnerEdge: (ep: Episode) => Promise<ClonedWinnerIdea[] | null>;
  onStartIdeaProduction: (idea: ClonedWinnerIdea) => Promise<void>;
  onExploitWinner?: (ep: Episode, mode: ExploitMode) => Promise<void>;
  exploitingMode?: ExploitMode | null;
}

const TABS: Array<{ id: EpisodeWorkspaceTab; label: string; icon: React.ReactNode }> = [
  { id: "dna_script", label: "السكربت والبصمة (DNA)", icon: <FileText className="w-4 h-4" /> },
  { id: "media_swap", label: "الصور والأغلفة (معاينة وتبديل)", icon: <ImageIcon className="w-4 h-4" /> },
  { id: "video_render", label: "الفيديو والتنزيل", icon: <PlayCircle className="w-4 h-4" /> },
  { id: "publish_kit", label: "عدّة النشر", icon: <Megaphone className="w-4 h-4" /> },
  { id: "analytics", label: "التحليلات والتشخيص الذكي", icon: <BarChart3 className="w-4 h-4" /> },
];

export const EpisodeFolderWorkspace: React.FC<EpisodeFolderWorkspaceProps> = ({
  episode,
  allEpisodes,
  playbook,
  channelHandle,
  actionsUrl,
  busy,
  extractingShorts,
  cloningWinner,
  childShorts,
  onBackToLibrary,
  onRefresh,
  onSaveDraft,
  onApproveAndRender,
  onSaveMediaSelections,
  onRenderWithMedia,
  onRetryRender,
  onExtractShorts,
  onSelectEpisode,
  onTriggerForensicWorkflow,
  onCloneWinnerEdge,
  onStartIdeaProduction,
  onExploitWinner,
  exploitingMode = null,
}) => {
  const defaultTab: EpisodeWorkspaceTab =
    episode.status === "completed"
      ? "video_render"
      : episode.status === "script_ready"
        ? "dna_script"
        : "video_render";

  const [activeTab, setActiveTab] = useState<EpisodeWorkspaceTab>(defaultTab);

  useEffect(() => {
    setActiveTab(
      episode.status === "completed"
        ? "video_render"
        : episode.status === "script_ready"
          ? "dna_script"
          : "video_render",
    );
  }, [episode.id, episode.status]);

  const { bookSlug, folderTitle } = deriveBookFolderInfo(episode);
  const perf = getPerformanceBadge(episode);
  const dna = episode.episode_dna || episode.script_json?.episode_dna;
  const dossierTag = formatDossierBadge(resolveFileNumber(episode));
  const prodMode = resolveProductionMode(episode);
  const isSeamlessLoop = Boolean(
    prodMode === "loop_shock_15s" || episode.seamless_loop || episode.script_json?.seamless_loop,
  );
  const cliffRef = episode.cliffhanger_ref_file ?? episode.script_json?.cliffhanger_ref_file ?? null;
  const jury = resolveJuryDecision(episode);

  return (
    <div className="space-y-5">
      {/* Folder Breadcrumb + Header */}
      <div className="bg-[#141311] border border-[#C99A2E]/35 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#A3A3A3]">
            <button
              type="button"
              onClick={onBackToLibrary}
              className="px-2.5 py-1 rounded-lg bg-[#0A0A0A] border border-white/15 hover:border-[#C99A2E] text-[#C99A2E] font-bold flex items-center gap-1 cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>مجلدات المصنع</span>
            </button>
            <span>/</span>
            <span className="flex items-center gap-1 text-[#F3EFE6]/90 font-semibold">
              <Folder className="w-3.5 h-3.5 text-[#C99A2E]" />
              {folderTitle}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dossierTag ? (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#B91C1C]/25 text-[#F3EFE6] border border-[#B91C1C]/60">
                {dossierTag}
              </span>
            ) : null}
            {isSeamlessLoop ? (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#C99A2E]/20 text-[#C99A2E] border border-[#C99A2E]/50">
                {prodMode === "loop_shock_15s" ? "صدمة 15ث ∞" : "حلقة لانهائية ∞"}
              </span>
            ) : null}
            {cliffRef ? (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/5 text-[#F3EFE6]/90 border border-white/15">
                امتداد لـ {formatDossierBadge(cliffRef)}
              </span>
            ) : null}
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${perf.cls}`}>
              {perf.label}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F3EFE6]">
            {episode.title || episode.user_prompt}
          </h2>
          <code dir="ltr" className="text-[11px] text-[#A3A3A3]">
            episodes/{bookSlug}/{episode.id}/
          </code>
        </div>

        {/* 5-Tab Clean Folder Workspace Navigation */}
        <div className="flex gap-2 overflow-x-auto pt-1 pb-1">
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer ${
                  active
                    ? "bg-[#C99A2E] text-[#0A0A0A] border-[#C99A2E] shadow-md"
                    : "bg-[#0A0A0A] text-[#F3EFE6]/80 border-white/10 hover:border-[#C99A2E]/45"
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {jury ? (
          <JuryDecisionBadge
            jury={jury}
            onManualOverride={() => setActiveTab("dna_script")}
          />
        ) : null}
      </div>

      {/* Tab 1: Script & Episode DNA */}
      {activeTab === "dna_script" ? (
        <div className="space-y-5">
          {dna ? (
            <div className="bg-[#141311] border border-[#C99A2E]/30 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="text-sm font-bold text-[#C99A2E] flex items-center gap-2">
                <Dna className="w-4 h-4" />
                <span>البصمة الجينية للحلقة (Episode DNA)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-[#0A0A0A] border border-white/10 space-y-1">
                  <div className="text-[#A3A3A3]">نمط الخطاف (Hook Pattern)</div>
                  <div className="font-bold text-[#F3EFE6]">{dna.hook_pattern}</div>
                </div>
                <div className="p-3 rounded-xl bg-[#0A0A0A] border border-white/10 space-y-1">
                  <div className="text-[#A3A3A3]">الزاوية النفسية</div>
                  <div className="font-bold text-[#F3EFE6]">{dna.psychological_angle || dna.topic_summary}</div>
                </div>
                <div className="p-3 rounded-xl bg-[#0A0A0A] border border-white/10 space-y-1">
                  <div className="text-[#A3A3A3]">نهاية الجدل والكلمات</div>
                  <div className="font-bold text-[#F3EFE6]">
                    {dna.ending_question_type} • {dna.word_count} كلمة
                    {dna.actual_duration_sec ? ` • ${dna.actual_duration_sec}ث` : ""}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {episode.script_json?.scenes?.length ? (
            <ScriptEditor
              episode={episode}
              busy={busy}
              extractingShorts={extractingShorts}
              childShorts={childShorts}
              onSaveDraft={onSaveDraft}
              onApproveAndRender={onApproveAndRender}
              onExtractShorts={() => void onExtractShorts()}
              onSelectEpisode={onSelectEpisode}
            />
          ) : (
            <div className="p-6 rounded-2xl bg-[#141311] border border-white/10 text-sm text-[#A3A3A3] text-center">
              جاري تجهيز السكربت... يمكنك متابعة التقدم من تبويب «الفيديو والتنزيل».
            </div>
          )}
        </div>
      ) : null}

      {/* Tab 2: Pre-Render Media Preview & 1-Click Swap */}
      {activeTab === "media_swap" ? (
        <MediaSwapStudio
          episode={episode}
          busy={busy}
          onSaveMediaSelections={onSaveMediaSelections}
          onApproveAndRender={
            episode.script_json?.scenes?.length ? onRenderWithMedia : undefined
          }
        />
      ) : null}

      {/* Tab 3: Video & Downloads / Render Progress */}
      {activeTab === "video_render" ? (
        episode.status === "completed" ? (
          <CompletedOutputCard
            episode={episode}
            busy={busy}
            extractingShorts={extractingShorts}
            childShorts={childShorts}
            onEditScript={() => setActiveTab("dna_script")}
            onReRender={() => void onRetryRender()}
            onExtractShorts={() => void onExtractShorts()}
            onSelectEpisode={onSelectEpisode}
          />
        ) : episode.status === "script_ready" ? (
          <div className="bg-[#141311] border border-[#C99A2E]/35 rounded-2xl p-6 text-center space-y-4">
            <h3 className="font-display text-xl font-bold text-[#F3EFE6]">
              السـكربت والصور جاهزة قبل الرندر
            </h3>
            <p className="text-sm text-[#A3A3A3] max-w-md mx-auto">
              راجع النصوص من تبويب «السكربت والبصمة» وتأكد من صور المشاهد وغلاف الكتاب في «الصور والأغلفة» ثم ابدأ الرندر السحابي.
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => setActiveTab("media_swap")}
                className="h-11 px-4 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/50 text-[#C99A2E] font-bold text-sm cursor-pointer"
              >
                معاينة وتبديل الصور أولاً
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onRetryRender()}
                className="h-11 px-5 rounded-xl bg-[#C99A2E] text-[#0A0A0A] font-extrabold text-sm cursor-pointer disabled:opacity-50"
              >
                بدء الرندر السحابي الآن
              </button>
            </div>
          </div>
        ) : (
          <ProgressTracker
            episode={episode}
            actionsUrl={actionsUrl}
            onRefresh={() => void onRefresh()}
            onRetryRender={() => void onRetryRender()}
            onEditScript={() => setActiveTab("dna_script")}
          />
        )
      ) : null}

      {/* Tab 4: Publish Kit */}
      {activeTab === "publish_kit" ? (
        <div className="bg-[#141311] border border-[#C99A2E]/35 rounded-2xl p-4 sm:p-6">
          <PublishKitPanel episode={episode} channelHandle={channelHandle} />
        </div>
      ) : null}

      {/* Tab 5: Analytics & Forensic Diagnosis */}
      {activeTab === "analytics" ? (
        <ForensicAnalyticsTab
          episode={episode}
          allEpisodes={allEpisodes}
          playbook={playbook}
          cloningWinner={cloningWinner}
          exploitingMode={exploitingMode}
          onRefreshEpisodes={onRefresh}
          onTriggerWorkflowFallback={onTriggerForensicWorkflow}
          onCloneWinnerEdge={onCloneWinnerEdge}
          onStartIdeaProduction={onStartIdeaProduction}
          onExploitWinner={onExploitWinner}
        />
      ) : null}
    </div>
  );
};
