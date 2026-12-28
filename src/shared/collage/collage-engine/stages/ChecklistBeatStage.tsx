import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES, normalizeArabicToken } from "../../ArabicKineticText";
import { SafeImg } from "../../SafeImg";
import type { WordTiming } from "../../types";
import { ArchivalPushPin, DarkPaperCanvas } from "../DarkPaperCanvas";
import {
  COLLAGE_PALETTE,
  isBannedHallucinatedChecklistPhrase,
  normalizeArabicDisplayTypos,
  resolveAccentColor,
} from "../palette";

export const DEFAULT_CHECKLIST_TITLE = "ملف سري • أبرز العلامات";

export interface ChecklistItemTiming {
  index: number;
  label: string;
  triggerFrame: number;
  endFrame: number;
}

/**
 * Resolves frame-accurate sequential entrance windows for 2–4 real verbatim checklist items.
 * Strictly strips empty entries and banned hallucinated advice fallbacks.
 */
export function resolveChecklistItemTimings(
  items: ReadonlyArray<string>,
  sceneWords: ReadonlyArray<WordTiming>,
  sceneStartFrame: number,
  durationFrames: number,
  fps: number,
): ChecklistItemTiming[] {
  const safeItems = items
    .map((x) => normalizeArabicDisplayTypos(String(x || "").trim()))
    .filter((x) => x.length >= 4 && !isBannedHallucinatedChecklistPhrase(x))
    .slice(0, 4);
  const count = safeItems.length;
  if (count === 0) return [];

  const safeDur = Math.max(count * 12, durationFrames);
  const safeFps = Math.max(1, fps);
  const minGap = Math.max(Math.round(0.9 * safeFps), Math.floor(safeDur / (count * 2)));
  const rawTriggers: number[] = [];

  let searchCursor = 0;
  for (let i = 0; i < count; i += 1) {
    if (i === 0) {
      rawTriggers.push(0);
      continue;
    }
    const contentTokens = safeItems[i]
      .split(/\s+/)
      .map(normalizeArabicToken)
      .filter((t) => t.length >= 3);

    let matchedFrame: number | null = null;
    if (sceneWords.length > 0 && contentTokens.length > 0) {
      for (let wi = searchCursor; wi < sceneWords.length; wi += 1) {
        const wn = normalizeArabicToken(sceneWords[wi].word);
        if (!wn || wn.length < 3) continue;
        const hit = contentTokens.some(
          (tok) => wn === tok || (tok.length >= 4 && (wn.includes(tok) || tok.includes(wn))),
        );
        if (hit) {
          const localF = Math.max(0, sceneWords[wi].startFrame - sceneStartFrame);
          const prevTrig = rawTriggers[i - 1] ?? 0;
          if (localF >= prevTrig + minGap * 0.6 && localF < safeDur - Math.round(0.45 * safeFps)) {
            matchedFrame = localF;
            searchCursor = wi + 1;
            break;
          }
        }
      }
    }

    if (matchedFrame !== null) {
      rawTriggers.push(matchedFrame);
    } else {
      rawTriggers.push(Math.round((i / count) * safeDur));
    }
  }

  // Enforce strict monotonic progression with readable spacing
  for (let i = 1; i < rawTriggers.length; i += 1) {
    const prev = rawTriggers[i - 1];
    const maxAllowed = safeDur - (count - i) * Math.max(10, Math.round(0.5 * safeFps));
    if (rawTriggers[i] <= prev + 10) {
      rawTriggers[i] = Math.min(maxAllowed, prev + Math.max(14, Math.floor(safeDur / count)));
    }
  }

  return safeItems.map((label, idx) => ({
    index: idx,
    label,
    triggerFrame: rawTriggers[idx],
    endFrame: idx < count - 1 ? rawTriggers[idx + 1] : safeDur,
  }));
}

export interface ChecklistBeatStageProps {
  /** Numbered archival checklist items (3–4 distinct Arabic phrases) */
  items: string[];
  /** Concise archival header (e.g., "ملف سري • 4 علامات") */
  title?: string | null;
  /** Accent highlight ("gold" | "crimson") */
  accent?: "gold" | "crimson";
  /** Optional dimmed pre-rendered backdrop JPEG */
  bgBlurUrl?: string | null;
  /** Optional dimmed visual texture image (never looped loudly) */
  fallbackMediaUrl?: string | null;
  /** Word timings for exact spoken-item sync */
  sceneWords?: WordTiming[];
  sceneStartFrame?: number;
  durationFrames: number;
}

/**
 * Specialized Stage 6: `ChecklistBeatStage`
 * Replaces monotonous recycled B-roll loops during 3–4 item Arabic enumerations.
 * Slides numbered archival index cards (`01`, `02`, `03`, `04`) in sequentially,
 * highlighting the actively spoken item in bold gold/crimson with completed checkmarks.
 * Respects vertical 9:16 safe margins (`>= 64px` horizontal, clear of bottom karaoke captions).
 */
export const ChecklistBeatStage: React.FC<ChecklistBeatStageProps> = ({
  items,
  title,
  accent = "gold",
  bgBlurUrl,
  fallbackMediaUrl,
  sceneWords = [],
  sceneStartFrame = 0,
  durationFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);

  const safeTitle = normalizeArabicDisplayTypos(String(title || "").trim()) || DEFAULT_CHECKLIST_TITLE;
  const accentHex = resolveAccentColor(accent);
  const progress = interpolate(frame, [0, Math.max(1, durationFrames)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const timedItems = resolveChecklistItemTimings(
    items,
    sceneWords,
    sceneStartFrame,
    durationFrames,
    safeFps,
  );

  // HARD GUARD: NEVER render empty checklists or invent hallucinated fallback advice!
  if (timedItems.length < 2) {
    return null;
  }

  let activeIdx = 0;
  for (let i = 0; i < timedItems.length; i += 1) {
    if (frame >= timedItems[i].triggerFrame) {
      activeIdx = i;
    }
  }

  const headerEnter = spring({
    frame,
    fps: safeFps,
    config: { damping: 16, stiffness: 200, mass: 0.72 },
  });

  return (
    <DarkPaperCanvas bgBlurUrl={bgBlurUrl} accent={accent} backdropScale={1.06 + progress * 0.04}>
      {/* Subtle dimmed still texture backdrop so cards never float over flat emptiness */}
      {!bgBlurUrl && fallbackMediaUrl ? (
        <AbsoluteFill
          aria-hidden
          style={{
            opacity: 0.16,
            pointerEvents: "none",
            overflow: "hidden",
          }}
        >
          <SafeImg
            src={fallbackMediaUrl}
            alt=""
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        </AbsoluteFill>
      ) : null}

      <AbsoluteFill
        data-component="ChecklistBeatStage"
        data-item-count={String(timedItems.length)}
        data-active-index={String(activeIdx)}
        dir="rtl"
        lang="ar"
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          // Safe margins: >= 64px horizontal on 1080x1920, clear of top chrome & bottom karaoke captions
          paddingTop: isLandscape ? 88 : 256,
          paddingBottom: isLandscape ? 118 : 292,
          paddingInline: isLandscape ? 120 : 76,
          gap: isLandscape ? 20 : 24,
        }}
      >
        {/* Archival Header Ribbon */}
        <div
          data-layer="checklist-header"
          style={{
            width: "100%",
            maxWidth: isLandscape ? 1180 : 944,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: isLandscape ? "12px 24px" : "14px 24px",
            backgroundColor: "rgba(20, 23, 29, 0.94)",
            border: `1.5px solid ${accentHex}`,
            borderRight: `6px solid ${accentHex}`,
            boxShadow: "0 14px 32px rgba(0, 0, 0, 0.65)",
            transform: `translate3d(0px, ${((1 - headerEnter) * -18).toFixed(1)}px, 0px)`,
            opacity: Math.min(1, headerEnter * 1.3),
          }}
        >
          <span
            style={{
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: isLandscape ? 26 : 30,
              fontWeight: 900,
              color: COLLAGE_PALETTE.textPrimary,
              lineHeight: 1.3,
              paddingInline: 4,
            }}
          >
            {safeTitle}
          </span>
          <span
            dir="ltr"
            style={{
              unicodeBidi: "isolate",
              fontFamily: ARABIC_FONT_FAMILIES.body,
              fontSize: isLandscape ? 20 : 24,
              fontWeight: 800,
              color: accentHex,
              padding: "4px 14px",
              border: `1px solid ${accentHex}`,
              backgroundColor: "rgba(14, 16, 20, 0.72)",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {`0${activeIdx + 1} / 0${Math.max(1, timedItems.length)}`}
          </span>
        </div>

        {/* Sequential Archival Index Cards (01..04) */}
        <div
          style={{
            width: "100%",
            maxWidth: isLandscape ? 1180 : 944,
            display: isLandscape ? "grid" : "flex",
            gridTemplateColumns: isLandscape ? "1fr 1fr" : undefined,
            flexDirection: isLandscape ? undefined : "column",
            gap: isLandscape ? 22 : 20,
          }}
        >
          {timedItems.map((item) => {
            const isActive = item.index === activeIdx;
            const isRevealed = frame >= item.triggerFrame;
            const isCompleted = item.index < activeIdx;
            const localDt = Math.max(0, frame - item.triggerFrame);
            const cardSpring = isRevealed
              ? spring({
                  frame: localDt,
                  fps: safeFps,
                  config: { damping: 14, stiffness: 220, mass: 0.7 },
                })
              : 0;
            const cardAccent =
              isActive
                ? accent === "crimson"
                  ? COLLAGE_PALETTE.crimsonBright
                  : COLLAGE_PALETTE.gold
                : isCompleted
                  ? COLLAGE_PALETTE.gold
                  : "rgba(242, 239, 233, 0.22)";
            const bgColor = isActive
              ? COLLAGE_PALETTE.paperLight
              : isCompleted
                ? "rgba(26, 30, 38, 0.94)"
                : "rgba(16, 19, 24, 0.56)";
            const textColor = isActive
              ? COLLAGE_PALETTE.paperInk
              : isCompleted
                ? COLLAGE_PALETTE.textPrimary
                : "rgba(242, 239, 233, 0.36)";
            const numLabel = `0${item.index + 1}`;
            const slideY = isRevealed ? (1 - cardSpring) * 16 : 16;
            const scale = isActive ? 1.015 : isRevealed ? 0.99 + cardSpring * 0.01 : 0.975;

            return (
              <div
                key={`cl-card-${item.index}`}
                data-checklist-card={numLabel}
                data-state={isActive ? "active" : isCompleted ? "done" : "upcoming"}
                style={{
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  gap: isLandscape ? 18 : 22,
                  padding: isLandscape ? "20px 24px" : "24px 26px",
                  backgroundColor: bgColor,
                  color: textColor,
                  border: `2px solid ${cardAccent}`,
                  borderRight: `8px solid ${cardAccent}`,
                  boxShadow: isActive
                    ? "0 22px 48px rgba(0, 0, 0, 0.78)"
                    : "0 10px 26px rgba(0, 0, 0, 0.48)",
                  opacity: isActive ? 1 : isCompleted ? 0.88 : 0.38,
                  transform: `translate3d(0px, ${slideY.toFixed(1)}px, 0px) scale(${scale.toFixed(4)})`,
                }}
              >
                {isActive ? (
                  <ArchivalPushPin
                    color={accent === "gold" ? "crimson" : "gold"}
                    size={22}
                    seed={`cl-pin-${item.index}`}
                    style={{ position: "absolute", top: -11, left: 26 }}
                  />
                ) : null}

                {/* Numbered Index Stamp (01..04) */}
                <div
                  dir="ltr"
                  style={{
                    unicodeBidi: "isolate",
                    minWidth: isLandscape ? 60 : 68,
                    height: isLandscape ? 60 : 68,
                    borderRadius: 8,
                    backgroundColor: isActive
                      ? accent === "crimson"
                        ? COLLAGE_PALETTE.crimson
                        : "#171A20"
                      : isCompleted
                        ? "rgba(212, 175, 55, 0.18)"
                        : "rgba(242, 239, 233, 0.08)",
                    border: `1.5px solid ${cardAccent}`,
                    color: isActive
                      ? accent === "crimson"
                        ? COLLAGE_PALETTE.textPrimary
                        : COLLAGE_PALETTE.goldBright
                      : isCompleted
                        ? COLLAGE_PALETTE.gold
                        : "rgba(242, 239, 233, 0.46)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: isLandscape ? 28 : 32,
                    fontWeight: 900,
                    fontVariantNumeric: "tabular-nums",
                    flexShrink: 0,
                  }}
                >
                  {numLabel}
                </div>

                {/* Card Copy */}
                <div
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: isLandscape ? 28 : 32,
                    fontWeight: isActive ? 900 : 700,
                    lineHeight: 1.38,
                    whiteSpace: "normal",
                    overflowWrap: "break-word",
                    paddingInline: 4,
                  }}
                >
                  {item.label}
                </div>

                {/* Status Indicator */}
                <div
                  aria-hidden
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: "50%",
                    border: `2px solid ${cardAccent}`,
                    backgroundColor: isCompleted
                      ? COLLAGE_PALETTE.gold
                      : isActive
                        ? accentHex
                        : "transparent",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  {isCompleted ? (
                    <svg width="20" height="20" viewBox="0 0 24 24">
                      <path
                        d="M5 13l4 4L19 7"
                        fill="none"
                        stroke="#14171D"
                        strokeWidth="3.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : isActive ? (
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: "50%",
                        backgroundColor: COLLAGE_PALETTE.textPrimary,
                      }}
                    />
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Progress Bar Tracking Active Item */}
        <div
          aria-hidden
          style={{
            width: "100%",
            maxWidth: isLandscape ? 1180 : 944,
            height: 6,
            backgroundColor: "rgba(242, 239, 233, 0.14)",
            borderRadius: 99,
            overflow: "hidden",
            marginTop: 4,
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${(progress * 100).toFixed(1)}%`,
              backgroundColor: accentHex,
              borderRadius: 99,
            }}
          />
        </div>
      </AbsoluteFill>
    </DarkPaperCanvas>
  );
};
