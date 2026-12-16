import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { ATHAR_Z_INDEX } from "../../visual_engine/theme";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { YOUTUBE_SAFE_ZONE } from "./SafeZoneBox";
import { useTheme } from "./ThemeContext";
import { deriveYoutubeChapters } from "./YoutubeChaptersBar";
import type { SceneTiming, VideoChapterSpec, VideoSceneSpec } from "./types";

export interface ProgressWhisperBarProps {
  sceneTimings: SceneTiming[];
  totalScenes: number;
  outroTailFrames?: number;
  scenes?: VideoSceneSpec[];
  explicitChapters?: VideoChapterSpec[];
}

/**
 * Subtle Sunk-Cost Progress Whisper Bar:
 * Ultra-thin 3px matte-gold progress bar + minimalist Arabic chapter/scene indicator
 * anchored cleanly inside TikTok (top: 155px) or YouTube widescreen (top: 28px) safe bounds
 * with dedicated right-hand clearance for the `ملف أَثَر #XX` badge.
 */
export const ProgressWhisperBar: React.FC<ProgressWhisperBarProps> = ({
  sceneTimings,
  totalScenes,
  outroTailFrames,
  scenes,
  explicitChapters,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const { tiktokSafeZone } = BRAND_CONFIG;
  const theme = useTheme();
  const resolvedOutroTail = outroTailFrames ?? Math.round(0.9 * fps);

  const activeEndFrame = Math.max(1, durationInFrames - Math.max(0, resolvedOutroTail));
  const progressPct = interpolate(frame, [0, activeEndFrame], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const safeTotal = Math.max(1, totalScenes || sceneTimings.length);
  const panLeadMid = Math.max(0, Math.round(0.09 * fps));

  let activeIdx = 0;
  if (sceneTimings && sceneTimings.length >= safeTotal) {
    // Ensure monotonic scene index resolution 0..(safeTotal-1), locking last scene through outro settle/fade
    for (let i = 0; i < safeTotal; i++) {
      const triggerFrame =
        i === 0 ? 0 : Math.max(0, sceneTimings[i].startFrame - panLeadMid);
      if (frame >= triggerFrame) {
        activeIdx = i;
      }
    }
    if (frame >= activeEndFrame) {
      activeIdx = safeTotal - 1;
    }
  } else if (sceneTimings && sceneTimings.length > 0) {
    for (let i = 0; i < sceneTimings.length; i++) {
      const triggerFrame =
        i === 0 ? 0 : Math.max(0, sceneTimings[i].startFrame - panLeadMid);
      if (frame >= triggerFrame) {
        activeIdx = i;
      }
    }
    if (frame >= activeEndFrame) {
      activeIdx = safeTotal - 1;
    }
  } else {
    activeIdx = Math.min(
      safeTotal - 1,
      Math.max(0, Math.floor((frame / activeEndFrame) * safeTotal)),
    );
  }

  const chapters =
    isLandscape && scenes && scenes.length > 0
      ? deriveYoutubeChapters(scenes, sceneTimings, durationInFrames, fps, explicitChapters)
      : [];
  const activeChapter =
    chapters.find((ch) => frame >= ch.startFrame && frame < ch.endFrame) ??
    chapters[chapters.length - 1];
  const activeChapterNum = isLandscape
    ? (activeChapter?.chapterNumber ?? scenes?.[activeIdx]?.chapterNumber)
    : undefined;
  const counterCurrent =
    isLandscape && chapters.length >= 2 && activeChapterNum
      ? activeChapterNum
      : activeIdx + 1;
  const counterTotal =
    isLandscape && chapters.length >= 2
      ? chapters.length
      : safeTotal;
  const currentLabel = String(counterCurrent).padStart(2, "0");
  const totalLabel = String(counterTotal).padStart(2, "0");

  return (
    <div
      style={{
        position: "absolute",
        top: isLandscape ? 28 : Math.max(142, tiktokSafeZone.top),
        left: isLandscape ? YOUTUBE_SAFE_ZONE.left : tiktokSafeZone.left,
        right: isLandscape ? YOUTUBE_SAFE_ZONE.right + 205 : Math.max(255, tiktokSafeZone.right + 195),
        display: "flex",
        alignItems: "center",
        gap: 16,
        padding: isLandscape ? "8px 18px" : "7px 14px",
        borderRadius: 999,
        backgroundColor: "rgba(14, 13, 12, 0.68)",
        border: "1px solid rgba(201, 168, 106, 0.32)",
        pointerEvents: "none",
        zIndex: ATHAR_Z_INDEX.brandBadge,
      }}
    >
      {activeChapterNum ? (
        <div
          dir="rtl"
          lang="ar"
          style={{
            fontFamily: ARABIC_FONT_FAMILIES.body,
            fontSize: 18,
            fontWeight: 700,
            color: theme.gold,
            paddingLeft: 12,
            borderLeft: "1px solid rgba(201, 168, 106, 0.35)",
            whiteSpace: "nowrap",
            flexShrink: 0,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <span>ف </span>
          <span dir="ltr" style={{ unicodeBidi: "isolate", display: "inline-block" }}>
            {String(activeChapterNum).padStart(2, "0")}
          </span>
        </div>
      ) : null}

      {/* Ultra-thin 3px matte-gold progress whisper bar */}
      <div
        style={{
          flex: 1,
          height: 3,
          borderRadius: 999,
          backgroundColor: "rgba(243, 239, 230, 0.2)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${progressPct.toFixed(2)}%`,
            height: "100%",
            borderRadius: 999,
            backgroundColor: theme.gold,
            opacity: 0.95,
          }}
        />
      </div>

      {/* Minimalist chapter indicator (01 / 06) */}
      <div
        dir="ltr"
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.body,
          fontSize: 22,
          fontWeight: 700,
          letterSpacing: "0.08em",
          color: theme.gold,
          opacity: 0.96,
          fontVariantNumeric: "tabular-nums",
          lineHeight: 1,
          flexShrink: 0,
        }}
      >
        {currentLabel} / {totalLabel}
      </div>
    </div>
  );
};
