import React, { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { softLand } from "../motion/physics";
import { ARABIC_FONT_FAMILIES } from "../shared/collage/ArabicKineticText";
import { SafeImg } from "../shared/collage/SafeImg";
import { normalizeArabicDisplayTypos } from "../shared/collage/collage-engine/palette";

const STAGE_BASE_BG = "#161B24";
const STRIP_BG = "#1C222D";
const GOLD_HIGHLIGHT_FILL = "rgba(242, 201, 76, 0.34)";
const GOLD_HAIRLINE = "rgba(242, 201, 76, 0.28)";
const GOLD_ACCENT = "#F2C94C";
const IVORY_HIGH = "#FAF6EE";

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Pure sequential line-by-line right-to-left Vox highlight sweep calculator.
 * Line 1 sweeps completely `0 -> 1` BEFORE line 2 begins sweeping `0 -> 1`.
 */
export function computeSequentialHighlighterProgress(
  localFrame: number,
  durationFrames: number,
  lineCount: number,
): number[] {
  const safeLines = Math.max(1, Math.min(2, Math.round(lineCount)));
  const safeDur = Math.max(8, durationFrames);
  const f = Math.max(0, localFrame);

  if (safeLines === 1) {
    const start = Math.round(safeDur * 0.08);
    const span = Math.max(8, Math.round(safeDur * 0.56));
    return [clamp(softLand((f - start) / span), 0, 1)];
  }

  const l1Start = Math.round(safeDur * 0.06);
  const l1Span = Math.max(8, Math.round(safeDur * 0.38));
  const l1End = l1Start + l1Span;
  const l2Start = l1End + Math.max(2, Math.round(safeDur * 0.04));
  const l2Span = Math.max(8, Math.round(safeDur * 0.36));

  const p1 = clamp(softLand((f - l1Start) / l1Span), 0, 1);
  const p2 = f < l2Start ? 0 : clamp(softLand((f - l2Start) / l2Span), 0, 1);
  return [p1, p2];
}

function splitIntoArchivalLines(
  explicitLines: ReadonlyArray<string> | undefined,
  fallbackText: string | null | undefined,
): string[] {
  const cleanLine = (s: string) =>
    normalizeArabicDisplayTypos(String(s || "").replace(/[«»"'()[\]{}]+/g, " ").replace(/\s+/g, " ").trim());

  const provided = Array.isArray(explicitLines)
    ? explicitLines.map(cleanLine).filter((l) => l.length >= 2).slice(0, 2)
    : [];
  if (provided.length > 0) return provided;

  const full = cleanLine(String(fallbackText || ""));
  if (!full) return ["القاعدة الذهبية", "في اتخاذ القرار"];

  const clauses = full
    .split(/[،؛.:!؟—–]+/)
    .map((c) => c.trim())
    .filter((c) => c.split(/\s+/).filter(Boolean).length >= 2);
  if (clauses.length >= 2) {
    return clauses.slice(0, 2).map((c) => c.split(/\s+/).slice(0, 5).join(" "));
  }
  const words = full.split(/\s+/).filter(Boolean);
  if (words.length <= 5) return [words.join(" ")];
  const mid = Math.ceil(Math.min(words.length, 10) / 2);
  return [
    words.slice(0, mid).join(" "),
    words.slice(mid, Math.min(words.length, mid + 5)).join(" "),
  ].filter(Boolean);
}

export interface EvidenceHighlighterStageProps {
  lines?: ReadonlyArray<string>;
  sourceLabel?: string | null;
  fallbackText?: string | null;
  durationFrames: number;
  mediaUrl?: string | null;
  bgBlurUrl?: string | null;
  accent?: "gold" | "crimson";
}

/**
 * Vox-Style Line-by-Line RTL Archival Excerpt Highlighter (`evidence_highlighter`).
 * - Pure HTML `dir="rtl"` (ZERO `<svg><text>` Arabic!).
 * - 1 to 2 explicit short Arabic lines inside a centered dark archival strip tilted `-1.5deg`,
 *   subtle paper grain texture, `1px solid rgba(242,201,76,0.28)` hairline border,
 *   strictly positioned above `y = 62%` for generous bottom caption clearance.
 * - Inline gold highlight bars (`rgba(242,201,76,0.34)`) animate sequentially:
 *   line 1 right-to-left -> THEN line 2 right-to-left (`transformOrigin: "right center"`, `scaleX`).
 */
export const EvidenceHighlighterStage: React.FC<EvidenceHighlighterStageProps> = ({
  lines,
  sourceLabel = null,
  fallbackText = null,
  durationFrames,
  mediaUrl = null,
  bgBlurUrl = null,
}) => {
  const localFrame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;

  const resolvedLines = useMemo(
    () => splitIntoArchivalLines(lines, fallbackText),
    [lines, fallbackText],
  );
  const lineProgress = computeSequentialHighlighterProgress(
    localFrame,
    durationFrames,
    resolvedLines.length,
  );

  const backdropSrc = mediaUrl || bgBlurUrl || null;
  const progress = clamp(localFrame / Math.max(1, durationFrames), 0, 1);
  const bgScale = 1.05 + progress * 0.06;
  const bgDriftX = Math.sin(progress * Math.PI) * 14;
  const stageOpacity = Math.min(1, 0.90 + (Math.max(0, localFrame) / 3) * 0.10);
  const fontSize = isLandscape ? 54 : 58;
  const cleanSource = sourceLabel ? String(sourceLabel).trim() : "";

  return (
    <AbsoluteFill
      data-component="EvidenceHighlighterStage"
      data-line-count={String(resolvedLines.length)}
      style={{
        backgroundColor: STAGE_BASE_BG,
        overflow: "hidden",
      }}
    >
      {backdropSrc ? (
        <>
          <AbsoluteFill
            data-backdrop-src={backdropSrc}
            style={{
              opacity: 0.44,
              transform: `translate3d(${bgDriftX.toFixed(1)}px, 0px, 0px) scale(${bgScale.toFixed(4)})`,
              transformOrigin: "50% 45%",
              filter: "blur(2.5px)",
            }}
          >
            <SafeImg
              src={backdropSrc}
              alt=""
              fallback={null}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          </AbsoluteFill>
          <AbsoluteFill
            aria-hidden
            style={{ backgroundColor: "rgba(12, 16, 22, 0.50)", pointerEvents: "none" }}
          />
        </>
      ) : null}

      {/* Subtle warm golden studio rim light */}
      <AbsoluteFill
        aria-hidden
        data-layer="studio-rim-glow"
        style={{
          pointerEvents: "none",
          background:
            "radial-gradient(ellipse 68% 46% at 50% 40%, rgba(242, 201, 76, 0.16) 0%, rgba(212, 175, 55, 0.06) 44%, rgba(22, 27, 36, 0) 76%)",
        }}
      />

      {/* Centered dark archival excerpt strip strictly above y = 62% */}
      <div
        data-act-zone="evidence-strip"
        dir="rtl"
        lang="ar"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: isLandscape ? "24%" : "23%",
          width: isLandscape ? "76%" : "88%",
          maxWidth: isLandscape ? 1180 : 920,
          maxHeight: isLandscape ? "54%" : "36%",
          margin: "0 auto",
          padding: isLandscape ? "48px 64px" : "56px 52px",
          backgroundColor: STRIP_BG,
          backgroundImage: [
            "repeating-linear-gradient(0deg, rgba(250, 246, 238, 0.024) 0px, rgba(250, 246, 238, 0.024) 1px, transparent 1px, transparent 4px)",
            "linear-gradient(155deg, rgba(250, 246, 238, 0.05) 0%, rgba(28, 34, 45, 0) 56%, rgba(242, 201, 76, 0.04) 100%)",
          ].join(", "),
          border: `1px solid ${GOLD_HAIRLINE}`,
          borderRight: `5px solid ${GOLD_ACCENT}`,
          borderRadius: 6,
          boxShadow:
            "0 26px 64px rgba(0, 0, 0, 0.62), 0 0 32px rgba(242, 201, 76, 0.09)",
          transform: "rotate(-1.5deg)",
          opacity: stageOpacity,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "flex-start",
          gap: 28,
          boxSizing: "border-box",
          overflow: "visible",
        }}
      >
        {cleanSource ? (
          <div
            style={{
              fontFamily: ARABIC_FONT_FAMILIES.body,
              fontSize: isLandscape ? 22 : 24,
              fontWeight: 700,
              color: GOLD_ACCENT,
              letterSpacing: "0.02em",
              opacity: 0.9,
            }}
          >
            {cleanSource}
          </div>
        ) : null}

        {resolvedLines.map((lineText, idx) => {
          const prog = lineProgress[idx] ?? 0;
          return (
            <div
              key={`ev-line-${idx}`}
              data-evidence-line={String(idx)}
              data-highlight-progress={prog.toFixed(3)}
              dir="rtl"
              lang="ar"
              style={{
                position: "relative",
                display: "inline-block",
                paddingInline: "0.26em",
                paddingBlock: "0.10em",
                lineHeight: 1.38,
                maxWidth: "100%",
              }}
            >
              {/* Inline RTL-to-LTR Gold Marker Sweep strictly behind this single line */}
              <span
                aria-hidden
                data-highlight-bar={String(idx)}
                style={{
                  position: "absolute",
                  insetBlock: "0.06em",
                  insetInline: 0,
                  backgroundColor: GOLD_HIGHLIGHT_FILL,
                  borderRadius: 4,
                  transformOrigin: "right center",
                  transform: `scaleX(${prog.toFixed(4)})`,
                  pointerEvents: "none",
                  zIndex: 0,
                }}
              />
              <span
                style={{
                  position: "relative",
                  zIndex: 1,
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize,
                  fontWeight: 900,
                  color: IVORY_HIGH,
                  textShadow: "0 3px 12px rgba(0, 0, 0, 0.78)",
                  unicodeBidi: "plaintext",
                }}
              >
                {lineText}
              </span>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
