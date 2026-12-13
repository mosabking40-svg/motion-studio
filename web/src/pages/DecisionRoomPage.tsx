import React, { useState } from "react";
import { RefreshCw } from "lucide-react";
import { ApprovalHeroCard } from "../components/ApprovalHeroCard";
import { ManualTopicModal } from "../components/ManualTopicModal";
import { TelemetryStrip } from "../components/TelemetryStrip";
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
        <div className="space-y-1">
          <h1 className="text-xl sm:text-2xl font-bold text-[#F3F0E8] tracking-tight">
            غرفة القرار التنفيذي
          </h1>
          <p className="text-xs sm:text-sm text-[#8E939C]">
            مراجعة الفكرة الفائزة من محكمة «5 إلى 1» والاعتماد الفوري خلال 30 ثانية.
          </p>
        </div>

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
