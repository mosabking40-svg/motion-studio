import React from "react";
import { Film } from "lucide-react";
import { MicroLedDot } from "./icons/DotMatrixIcons";
import { useStudioDiagnostics } from "../lib/studioDiagnostics";
import type { AtharTabId } from "../types/atharStudio";

interface AtharNavBarProps {
  activeTab: AtharTabId;
  onSelectTab: (tab: AtharTabId) => void;
  onSwitchToTrackB: () => void;
  pendingCount?: number;
  liveQueueCount?: number;
  archiveCount?: number;
  channelHandle?: string;
}

export const AtharNavBar: React.FC<AtharNavBarProps> = ({
  activeTab,
  onSelectTab,
  onSwitchToTrackB,
  pendingCount = 0,
  liveQueueCount = 0,
  archiveCount = 0,
  channelHandle = "@.athar953",
}) => {
  const { unreadErrorCount } = useStudioDiagnostics();

  const tabs: Array<{
    id: AtharTabId;
    label: string;
    badge?: string;
    led?: "thinking" | "warning" | "active";
    ledAriaLabel?: string;
    title?: string;
    ariaLabel?: string;
  }> = [
    {
      id: "decision",
      label: "غرفة القرار",
      badge: pendingCount > 0 ? String(pendingCount) : undefined,
      led: pendingCount > 0 ? "thinking" : undefined,
    },
    {
      id: "neural",
      label: "الشبكة العصبية",
      led: liveQueueCount > 0 ? "warning" : undefined,
    },
    {
      id: "archive",
      label: "أرشيف أثر",
      badge: archiveCount > 0 ? String(archiveCount) : undefined,
    },
    {
      id: "engine",
      label: "غرفة المحرك",
      led: unreadErrorCount > 0 ? "warning" : undefined,
      ledAriaLabel:
        unreadErrorCount > 0
          ? `${unreadErrorCount} تنبيهات غير مقروءة`
          : undefined,
      title:
        unreadErrorCount > 0
          ? `غرفة المحرك — ${unreadErrorCount} تنبيهات أو أعطال غير مقروءة`
          : undefined,
      ariaLabel:
        unreadErrorCount > 0
          ? `غرفة المحرك (${unreadErrorCount} تنبيهات غير مقروءة)`
          : undefined,
    },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0A0B0D]/90 backdrop-blur-xl">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        {/* Brand Identity */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onSelectTab("decision")}
            className="flex items-center gap-2.5 cursor-pointer group"
          >
            <span className="w-8 h-8 rounded-[10px] athar-hardware-card flex items-center justify-center border-[#C9A86A]/35">
              <span className="font-accent text-lg font-bold text-[#C9A86A] leading-none">
                أ
              </span>
            </span>
            <span className="flex flex-col text-start">
              <span className="font-accent text-xl font-bold text-[#F3F0E8] leading-none group-hover:text-[#C9A86A] transition-colors">
                أَثَر
              </span>
              <span className="athar-mono text-[10px] text-[#8E939C] hidden sm:block mt-0.5">
                {channelHandle}
              </span>
            </span>
          </button>

          <span className="hidden md:inline-block h-5 w-px bg-white/[0.08]" />

          <button
            type="button"
            onClick={onSwitchToTrackB}
            className="h-8 px-3 rounded-full athar-btn-hardware text-[11px] font-medium text-[#8E939C] hover:text-[#F3F0E8] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            title="التبديل إلى استوديو Track B الإنجليزي"
          >
            <Film className="w-3.5 h-3.5 text-[#C9A86A]" />
            <span className="hidden lg:inline">Track B • الإنجليزية 16:9</span>
            <span className="lg:hidden">Track B</span>
          </button>
        </div>

        {/* 4-Tab Primary Navigation */}
        <nav
          aria-label="التنقل الرئيسي لاستوديو أثر"
          className="flex items-center gap-1 sm:gap-2 overflow-x-auto h-full no-scrollbar"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                title={tab.title}
                aria-label={tab.ariaLabel}
                data-unread-errors={
                  tab.id === "engine" && unreadErrorCount > 0
                    ? unreadErrorCount
                    : undefined
                }
                className={`relative h-16 px-2.5 sm:px-3.5 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
                  isActive
                    ? "text-[#F3F0E8]"
                    : "text-[#8E939C] hover:text-[#F3F0E8]"
                }`}
              >
                {tab.led ? (
                  <MicroLedDot
                    status={tab.led}
                    size="xs"
                    className={tab.ledAriaLabel ? "shrink-0" : undefined}
                  />
                ) : null}
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span
                    className={`athar-mono text-[10px] px-1.5 py-0.5 rounded-md border ${
                      isActive
                        ? "bg-[#C9A86A]/15 border-[#C9A86A]/40 text-[#C9A86A]"
                        : "bg-white/[0.04] border-white/[0.08] text-[#8E939C]"
                    }`}
                  >
                    {tab.badge}
                  </span>
                ) : null}
                {isActive ? (
                  <span
                    className="absolute bottom-0 inset-x-2 h-[2px] rounded-full bg-[#C9A86A]"
                    style={{
                      boxShadow: "0 0 10px rgba(201, 168, 106, 0.75)",
                    }}
                  />
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
};
