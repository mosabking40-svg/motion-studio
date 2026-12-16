import React, { useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { ApprovalHeroCard } from "../components/ApprovalHeroCard";
import { EpisodeTiltedResultCard } from "../components/ui/EpisodeTiltedResultCard";
import { LightRays } from "../components/ui/LightRays";
import { PromptBar, type PromptComposerMode } from "../components/ui/PromptBar";
import { ThoughtLine } from "../components/ui/ThoughtLine";
import type { StudioThoughtTraceView } from "../lib/studioThoughtTrace";
import type {
  AtharBlueprint,
  AtharPillarTag,
  EditorialPitch,
} from "../types/atharStudio";

interface DecisionRoomPageProps {
  pendingPitch: EditorialPitch | null;
  loading: boolean;
  error: string | null;
  submittingAction: "approve" | "reject" | "hunt" | "manual" | null;
  actionNotice: string | null;
  actionError: string | null;
  thoughtTrace?: StudioThoughtTraceView | null;
  onDismissThoughtTrace?: () => void;
  onStopProduction?: () => void;
  onDismissNotice: () => void;
  onDismissError: () => void;
  onRefresh: () => Promise<void>;
  onApprovePitch: (pitch: EditorialPitch) => Promise<void>;
  onRejectPitch: (pitch: EditorialPitch, note: string) => Promise<void>;
  onRequestNewPitch: (
    blueprint?: AtharBlueprint,
    pillarTag?: AtharPillarTag,
    optionalTopic?: string,
  ) => Promise<void>;
  onDispatchManualTopic: (payload: {
    topic: string;
    blueprint: AtharBlueprint;
    pillar_tag?: AtharPillarTag;
  }) => Promise<void>;
}

export const DecisionRoomPage: React.FC<DecisionRoomPageProps> = ({
  pendingPitch,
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
  onRequestNewPitch,
  onDispatchManualTopic,
}) => {
  const [composerMode, setComposerMode] = useState<PromptComposerMode>("manual");
  const [blueprint, setBlueprint] = useState<AtharBlueprint>("athar_tiktok_ar");
  const [pillar, setPillar] = useState<AtharPillarTag | "auto">("auto");
  const [effortIndex, setEffortIndex] = useState<number>(3);

  const handlePromptSubmit = async (payload: {
    mode: PromptComposerMode;
    topic: string;
    blueprint: AtharBlueprint;
    pillar_tag?: AtharPillarTag;
  }) => {
    if (payload.mode === "auto") {
      await onRequestNewPitch(
        payload.blueprint,
        payload.pillar_tag,
        payload.topic || undefined,
      );
      return;
    }
    await onDispatchManualTopic({
      topic: payload.topic,
      blueprint: payload.blueprint,
      pillar_tag: payload.pillar_tag,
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

        {/* Hero Command Composer with Manual / Auto Mode Switcher */}
        <PromptBar
          mode={composerMode}
          onModeChange={setComposerMode}
          blueprint={blueprint}
          onBlueprintChange={setBlueprint}
          pillar={pillar}
          onPillarChange={setPillar}
          effortIndex={effortIndex}
          onEffortChange={setEffortIndex}
          busy={Boolean(submittingAction || thoughtTrace?.working)}
          onStop={onStopProduction}
          onSubmit={handlePromptSubmit}
        />

        {/* Minimal Real-Time Pipeline-Synced React Bits ThoughtLine */}
        {thoughtTrace?.visible ? (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <ThoughtLine
                  working={thoughtTrace.working}
                  workingLabel={thoughtTrace.workingLabel}
                  doneLabel={thoughtTrace.doneLabel}
                  steps={thoughtTrace.steps}
                  status={thoughtTrace.status}
                  statusTone={thoughtTrace.statusTone}
                  startedAt={thoughtTrace.startedAt}
                  elapsedSeconds={thoughtTrace.elapsedSeconds}
                  subtitle={thoughtTrace.subtitle}
                  errorMessage={thoughtTrace.errorMessage}
                  collapsible
                  defaultOpen
                  collapseOnSettle={false}
                />
              </div>

              {!thoughtTrace.working && onDismissThoughtTrace ? (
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
            {!thoughtTrace.working && thoughtTrace.completedEpisode ? (
              <EpisodeTiltedResultCard
                episode={thoughtTrace.completedEpisode}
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
