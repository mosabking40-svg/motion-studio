import React from "react";
import { MicroLedDot } from "./icons/DotMatrixIcons";
import { useStudioDiagnostics } from "../lib/studioDiagnostics";
import type { AtharTabId } from "../types/atharStudio";

interface AtharNavBarProps {
  activeTab: AtharTabId;
  onSelectTab: (tab: AtharTabId) => void;
  onSwitchToTrackB?: () => void;
  pendingCount?: number;
  liveQueueCount?: number;
  archiveCount?: number;
}

export const AtharNavBar: React.FC<AtharNavBarProps> = ({
  activeTab,
  onSelectTab,
  pendingCount = 0,
  liveQueueCount = 0,
  archiveCount = 0,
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
    <header className="sticky top-0 z-30 athar-nav-glass">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        {/* Refined Geometric Brand Identity */}
        <button
          type="button"
          onClick={() => onSelectTab("decision")}
          className="flex items-center gap-2.5 cursor-pointer group shrink-0"
        >
          <span
            className="relative w-8 h-8 rounded-[9px] flex items-center justify-center border border-[#C9A86A]/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_4px_12px_-4px_rgba(0,0,0,0.75)]"
            style={{
              background:
                "linear-gradient(155deg, rgba(201,168,106,0.16) 0%, rgba(22,25,30,0.96) 55%, rgba(12,13,16,1) 100%)",
            }}
          >
            <span className="absolute inset-[2.5px] rounded-[6px] border border-[#C9A86A]/20 pointer-events-none" />
            <span className="font-accent text-[17px] font-bold text-[#C9A86A] leading-none">
              أ
            </span>
          </span>
          <span className="font-accent text-lg font-bold tracking-tight text-[#F3F0E8] leading-none group-hover:text-[#C9A86A] transition-colors">
            أَثَر
          </span>
        </button>

        {/* 4-Tab Primary Navigation */}
        <nav
          aria-label="التنقل الرئيسي لاستوديو أثر"
          className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto h-full no-scrollbar"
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
                className={`relative h-9 px-3 sm:px-3.5 rounded-lg text-xs sm:text-[13px] font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
                  isActive
                    ? "bg-[#C9A86A]/10 text-[#F3F0E8]"
                    : "text-[#8E939C] hover:text-[#F3F0E8] hover:bg-white/[0.03]"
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
                    className="absolute -bottom-[10px] inset-x-2.5 h-[2px] rounded-full bg-[#C9A86A]"
                    style={{
                      boxShadow: "0 0 10px rgba(201, 168, 106, 0.72)",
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
