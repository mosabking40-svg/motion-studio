import React, { useState } from "react";
import { Archive, AlertTriangle, RefreshCw, Settings, X } from "lucide-react";
import { ApprovalHeroCard } from "../components/ApprovalHeroCard";
import { ManualTopicModal } from "../components/ManualTopicModal";
import { TelemetryStrip } from "../components/TelemetryStrip";
import { ThoughtLine } from "../components/ui/ThoughtLine";
import type { StudioThoughtTraceView } from "../lib/studioThoughtTrace";
import type {
  AtharBlueprint,
  AtharPillarTag,
  DashboardTelemetry,
  EditorialPitch,
} from "../types/atharStudio";

interface DecisionRoomPageProps {
  telemetry: DashboardTelemetry | null;
  pendingPitch: EditorialPitch | null;
  loading: boolean;
  error: string | null;
  submittingAction: "approve" | "reject" | "hunt" | "manual" | null;
  actionNotice: string | null;
  actionError: string | null;
  thoughtTrace?: StudioThoughtTraceView | null;
  onDismissThoughtTrace?: () => void;
  onNavigateArchive?: () => void;
  onNavigateEngine?: () => void;
  onDismissNotice: () => void;
  onDismissError: () => void;
  onRefresh: () => Promise<void>;
  onApprovePitch: (pitch: EditorialPitch) => Promise<void>;
  onRejectPitch: (pitch: EditorialPitch, note: string) => Promise<void>;
  onRequestNewPitch: (blueprint?: AtharBlueprint) => Promise<void>;
  onDispatchManualTopic: (payload: {
    topic: string;
    blueprint: AtharBlueprint;
    pillar_tag?: AtharPillarTag;
  }) => Promise<void>;
}

export const DecisionRoomPage: React.FC<DecisionRoomPageProps> = ({
  telemetry,
  pendingPitch,
  loading,
  error,
  submittingAction,
  actionNotice,
  actionError,
  thoughtTrace,
  onDismissThoughtTrace,
  onNavigateArchive,
  onNavigateEngine,
  onDismissNotice,
  onDismissError,
  onRefresh,
  onApprovePitch,
  onRejectPitch,
  onRequestNewPitch,
  onDispatchManualTopic,
}) => {
  const [manualOpen, setManualOpen] = useState(false);

  return (
    <div className="space-y-6">
      {/* Compact Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl sm:text-2xl font-bold text-[#F3F0E8] tracking-tight">
          غرفة القرار
        </h1>

        <button
          type="button"
          disabled={loading}
          onClick={() => void onRefresh()}
          className="h-9 px-3.5 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#C9A86A] ${loading ? "animate-spin" : ""}`} />
          <span>تحديث القراءة</span>
        </button>
      </div>

      {/* 4-Card Dot-Matrix Telemetry Strip */}
      <TelemetryStrip telemetry={telemetry} loading={loading} />

      {/* Live AI-style Step-by-Step Studio Production ThoughtLine */}
      {thoughtTrace?.visible ? (
        <ThoughtLine
          working={thoughtTrace.working}
          workingLabel={thoughtTrace.workingLabel}
          doneLabel={thoughtTrace.doneLabel}
          steps={thoughtTrace.steps}
          activeStepIndex={thoughtTrace.activeStepIndex}
          startedAt={thoughtTrace.startedAt}
          elapsedSeconds={thoughtTrace.elapsedSeconds}
          statusTone={thoughtTrace.statusTone}
          subtitle={thoughtTrace.subtitle}
          defaultExpanded
          footerAction={
            !thoughtTrace.working ? (
              thoughtTrace.statusTone === "error" ? (
                <>
                  <div className="flex items-center gap-2 text-xs text-[#FFE4DF]">
                    <AlertTriangle className="w-4 h-4 text-[#E04F33] shrink-0" />
                    <span>
                      {thoughtTrace.errorMessage || "تعذر إكمال تشغيل المحرك السحابي."}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {onNavigateEngine ? (
                      <button
                        type="button"
                        onClick={onNavigateEngine}
                        className="h-9 px-3.5 rounded-xl athar-btn-hardware text-xs font-bold text-[#E04F33] border-[#E04F33]/40 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Settings className="w-3.5 h-3.5" />
                        <span>غرفة المحرك</span>
                      </button>
                    ) : null}
                    {onDismissThoughtTrace ? (
                      <button
                        type="button"
                        onClick={onDismissThoughtTrace}
                        aria-label="إغلاق مسار التنفيذ"
                        className="h-9 w-9 rounded-xl athar-btn-hardware inline-flex items-center justify-center text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <span className="text-xs text-[#8E939C]">
                    {thoughtTrace.completedEpisode
                      ? "تم رفع الفيديو وحفظه بنجاح في الأرشيف."
                      : "انتهى التنفيذ السحابي بنجاح."}
                  </span>
                  <div className="flex items-center gap-2">
                    {onNavigateArchive ? (
                      <button
                        type="button"
                        onClick={onNavigateArchive}
                        className="h-9 px-4 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>عرض وتحميل في أرشيف أثر</span>
                      </button>
                    ) : null}
                    {onDismissThoughtTrace ? (
                      <button
                        type="button"
                        onClick={onDismissThoughtTrace}
                        aria-label="إغلاق مسار التنفيذ"
                        className="h-9 w-9 rounded-xl athar-btn-hardware inline-flex items-center justify-center text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                  </div>
                </>
              )
            ) : null
          }
        />
      ) : null}

      {/* Action Feedback Banners */}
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

      {/* Main Approval Hero Dossier */}
      <ApprovalHeroCard
        pitch={pendingPitch}
        loading={loading}
        error={error}
        submittingAction={submittingAction === "manual" ? "hunt" : submittingAction}
        onRetryLoad={() => void onRefresh()}
        onApprove={onApprovePitch}
        onReject={onRejectPitch}
        onRequestNewPitch={onRequestNewPitch}
        onOpenManualTopic={() => setManualOpen(true)}
      />

      {/* Manual Topic Dispatch Modal */}
      <ManualTopicModal
        open={manualOpen}
        submitting={submittingAction === "manual"}
        onClose={() => setManualOpen(false)}
        onSubmit={onDispatchManualTopic}
      />
    </div>
  );
};
