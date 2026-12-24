import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, RefreshCw, X } from "lucide-react";
import { ApprovalHeroCard } from "../components/ApprovalHeroCard";
import { DraftVerdictCard } from "../components/DraftVerdictCard";
import { EpisodeTiltedResultCard } from "../components/ui/EpisodeTiltedResultCard";
import { LightRays } from "../components/ui/LightRays";
import { PromptBar, type PromptComposerMode } from "../components/ui/PromptBar";
import { ThoughtLine } from "../components/ui/ThoughtLine";
import {
  addDismissedRunIds,
  clearStuckPipelineRuns,
  type StudioThoughtTraceView,
} from "../lib/studioThoughtTrace";
import type { SceneOverridePayload } from "../types";
import type {
  AtharBlueprint,
  AtharEpisode,
  AtharPillarTag,
  EditorialPitch,
} from "../types/atharStudio";

interface DecisionRoomPageProps {
  pendingPitch: EditorialPitch | null;
  awaitingDraft?: AtharEpisode | null;
  loading: boolean;
  error: string | null;
  submittingAction: "approve" | "reject" | "hunt" | "manual" | null;
  actionNotice: string | null;
  actionError: string | null;
  thoughtTrace?: StudioThoughtTraceView | null;
  onDismissThoughtTrace?: () => void;
  onStopProduction?: () => void | Promise<void>;
  onDismissNotice: () => void;
  onDismissError: () => void;
  onRefresh: () => Promise<void>;
  onApprovePitch: (pitch: EditorialPitch) => Promise<void>;
  onRejectPitch: (pitch: EditorialPitch, note: string) => Promise<void>;
  onApproveDraftRender?: (
    draft: AtharEpisode,
    tweaks: {
      title_override?: string;
      cover_url_override?: string;
      scene_overrides?: SceneOverridePayload[];
    },
  ) => Promise<void>;
  onSaveDraftSceneOverride?: (
    draft: AtharEpisode,
    override: SceneOverridePayload,
  ) => Promise<void>;
  onKillAndRegenerate?: (draft: AtharEpisode) => Promise<void>;
  onRequestNewPitch: (
    blueprint?: AtharBlueprint,
    pillarTag?: AtharPillarTag,
    optionalTopic?: string,
    fastTest45s?: boolean,
  ) => Promise<void>;
  onDispatchManualTopic: (payload: {
    topic: string;
    blueprint: AtharBlueprint;
    pillar_tag?: AtharPillarTag;
    fast_test_45s?: boolean;
  }) => Promise<void>;
}

export const DecisionRoomPage: React.FC<DecisionRoomPageProps> = ({
  pendingPitch,
  awaitingDraft = null,
  loading,
  error,
  submittingAction,
  actionNotice,
  actionError,
  thoughtTrace,
  onDismissThoughtTrace,
  onStopProduction,
  onDismissNotice,
  onDismissError,
  onRefresh,
  onApprovePitch,
  onRejectPitch,
  onApproveDraftRender,
  onSaveDraftSceneOverride,
  onKillAndRegenerate,
  onRequestNewPitch,
  onDispatchManualTopic,
}) => {
  const [composerMode, setComposerMode] = useState<PromptComposerMode>("manual");
  const [blueprint, setBlueprint] = useState<AtharBlueprint>("athar_youtube_ar");
  const [pillar, setPillar] = useState<AtharPillarTag | "auto">("auto");
  const [effortIndex, setEffortIndex] = useState<number>(3);
  const [fastTest45s, setFastTest45s] = useState<boolean>(false);
  const [forceUnlocked, setForceUnlocked] = useState(false);
  const [clearingStuck, setClearingStuck] = useState(false);
  const lastWorkingStartedAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (submittingAction) {
      setForceUnlocked(false);
      return;
    }
    if (
      thoughtTrace?.working &&
      thoughtTrace.startedAt &&
      thoughtTrace.startedAt !== lastWorkingStartedAtRef.current
    ) {
      lastWorkingStartedAtRef.current = thoughtTrace.startedAt;
      setForceUnlocked(false);
    }
  }, [submittingAction, thoughtTrace?.working, thoughtTrace?.startedAt]);

  const busy = !forceUnlocked && Boolean(submittingAction || thoughtTrace?.working);
  const visibleThoughtTrace =
    forceUnlocked && !submittingAction ? null : thoughtTrace;

  const handleStopAndClear = async () => {
    lastWorkingStartedAtRef.current = thoughtTrace?.startedAt ?? lastWorkingStartedAtRef.current;
    setForceUnlocked(true);
    addDismissedRunIds([thoughtTrace?.completedEpisode?.id]);
    setClearingStuck(true);
    try {
      if (onStopProduction) {
        await onStopProduction();
      } else {
        await clearStuckPipelineRuns();
        await onRefresh();
      }
    } finally {
      setClearingStuck(false);
    }
  };

  const handlePromptSubmit = async (payload: {
    mode: PromptComposerMode;
    topic: string;
    blueprint: AtharBlueprint;
    pillar_tag?: AtharPillarTag;
    fast_test_45s?: boolean;
  }) => {
    if (payload.mode === "auto") {
      await onRequestNewPitch(
        payload.blueprint,
        payload.pillar_tag,
        payload.topic || undefined,
        payload.fast_test_45s,
      );
      return;
    }
    await onDispatchManualTopic({
      topic: payload.topic,
      blueprint: payload.blueprint,
      pillar_tag: payload.pillar_tag,
      fast_test_45s: payload.fast_test_45s,
    });
  };

  return (
    <div className="relative space-y-6">
      {/* Ambient WebGL2 Warm Gold LightRays Backdrop (zero blue, pointer-events: none) */}
      <div
        aria-hidden="true"
        className="fixed inset-x-0 top-0 h-[540px] pointer-events-none z-0 overflow-hidden"
      >
        <LightRays
          raysOrigin="top-center"
          raysColor="#C9A86A"
          atmosphere={0}
          opacity={0.36}
          glow={0.55}
          haze={0.25}
          lightSpread={0.55}
          rayLength={2.8}
          raysSpeed={0.7}
          followMouse
          mouseInfluence={0.1}
        />
      </div>

      <div className="relative z-10 pointer-events-auto space-y-6">
        {/* Compact Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl sm:text-2xl font-bold text-[#F3F0E8] tracking-tight">
            غرفة القرار
          </h1>

          <div className="flex items-center gap-2">
            {busy ? (
              <button
                type="button"
                onClick={() => void handleStopAndClear()}
                className="h-9 px-3 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-1.5 text-[#E04F33] cursor-pointer"
                title="إيقاف وتصفير أي تشغيل عالق في الخلفية"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${clearingStuck ? "animate-spin" : ""}`} />
                <span>تصفير العالق</span>
              </button>
            ) : null}

            <button
              type="button"
              aria-busy={loading}
              onClick={() => void onRefresh()}
              className="h-9 px-3.5 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#C9A86A] ${loading ? "animate-spin" : ""}`} />
              <span>تحديث</span>
            </button>
          </div>
        </div>

        {/* Hero Command Composer with Manual / Auto Mode Switcher (controls always clickable) */}
        <PromptBar
          mode={composerMode}
          onModeChange={setComposerMode}
          blueprint={blueprint}
          onBlueprintChange={setBlueprint}
          pillar={pillar}
          onPillarChange={setPillar}
          effortIndex={effortIndex}
          onEffortChange={setEffortIndex}
          fastTest45s={fastTest45s}
          onFastTest45sChange={setFastTest45s}
          busy={busy}
          onStop={handleStopAndClear}
          onSubmit={handlePromptSubmit}
        />

        {/* Minimal Real-Time Pipeline-Synced React Bits ThoughtLine */}
        {visibleThoughtTrace?.visible ? (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <ThoughtLine
                  working={visibleThoughtTrace.working}
                  workingLabel={visibleThoughtTrace.workingLabel}
                  doneLabel={visibleThoughtTrace.doneLabel}
                  steps={visibleThoughtTrace.steps}
                  status={visibleThoughtTrace.status}
                  statusTone={visibleThoughtTrace.statusTone}
                  startedAt={visibleThoughtTrace.startedAt}
                  elapsedSeconds={visibleThoughtTrace.elapsedSeconds}
                  subtitle={visibleThoughtTrace.subtitle}
                  errorMessage={visibleThoughtTrace.errorMessage}
                  collapsible
                  defaultOpen
                  collapseOnSettle={false}
                />
              </div>

              {!visibleThoughtTrace.working && onDismissThoughtTrace ? (
                <button
                  type="button"
                  onClick={onDismissThoughtTrace}
                  aria-label="إغلاق مسار التنفيذ"
                  className="h-8 w-8 rounded-lg athar-btn-hardware inline-flex items-center justify-center text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </div>

            {/* Completed Output Video Revealed Directly Inside 3D TiltedCard */}
            {!visibleThoughtTrace.working && visibleThoughtTrace.completedEpisode ? (
              <EpisodeTiltedResultCard
                episode={visibleThoughtTrace.completedEpisode}
                badgeText="النتيجة المكتملة"
              />
            ) : null}
          </div>
        ) : null}

        {/* Action Notices */}
        {actionNotice ? (
          <div className="athar-hardware-card p-4 border-[#C9A86A]/45 flex items-center justify-between gap-3">
            <span className="text-xs sm:text-sm font-medium text-[#F3F0E8]">
              {actionNotice}
            </span>
            <button
              type="button"
              onClick={onDismissNotice}
              className="text-xs text-[#C9A86A] hover:underline cursor-pointer shrink-0"
            >
              إخفاء
            </button>
          </div>
        ) : null}

        {actionError ? (
          <div className="athar-hardware-card p-4 border-[#E04F33]/50 flex items-center justify-between gap-3">
            <span className="text-xs sm:text-sm font-medium text-[#FFE4DF]">
              {actionError}
            </span>
            <button
              type="button"
              onClick={onDismissError}
              className="text-xs text-[#E04F33] hover:underline cursor-pointer shrink-0"
            >
              إخفاء
            </button>
          </div>
        ) : null}

        {/* 2-Click Draft Verdict Card (`awaiting_approval` from stage="draft") */}
        {awaitingDraft && onApproveDraftRender && onKillAndRegenerate ? (
          <DraftVerdictCard
            draft={awaitingDraft}
            busy={Boolean(submittingAction)}
            onApproveRender={onApproveDraftRender}
            onSaveSceneOverride={onSaveDraftSceneOverride}
            onKillAndRegenerate={onKillAndRegenerate}
          />
        ) : null}

        {/* Editorial Approval Gate Card when a pending pitch awaits review */}
        {pendingPitch || error ? (
          <ApprovalHeroCard
            pitch={pendingPitch}
            loading={loading}
            error={error}
            submittingAction={submittingAction === "manual" ? "hunt" : submittingAction}
            onRetryLoad={() => void onRefresh()}
            onApprove={onApprovePitch}
            onReject={onRejectPitch}
            onRequestNewPitch={(bp) => onRequestNewPitch(bp || blueprint)}
            onOpenManualTopic={() => setComposerMode("manual")}
          />
        ) : null}
      </div>
    </div>
  );
};
