import React from "react";
import { AbsoluteFill, Loop, OffthreadVideo, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES } from "../../ArabicKineticText";
import { SafeImg, resolvePublicStaticFile } from "../../SafeImg";
import { ArchivalPushPin, DarkPaperCanvas } from "../DarkPaperCanvas";
import { COLLAGE_PALETTE, MAX_BROLL_CLIP_SEC, normalizeArabicDisplayTypos, resolveAccentColor } from "../palette";

export interface BrollCollageStageProps {
  /** Pixabay HD B-roll video URL */
  videoUrl?: string | null;
  /** Pre-rendered darkened blurred backdrop / fallback image */
  bgBlurUrl?: string | null;
  fallbackMediaUrl?: string | null;
  /** Accent highlight ("gold" | "crimson") */
  accent?: "gold" | "crimson";
  /** Optional concise Arabic label overlaid on archival edge */
  plateLabel?: string | null;
  /** Duration in frames */
  durationFrames: number;
  /** Hard cap on single B-roll clip playback seconds (default <= 4.0s, never 9s loop!) */
  clipMaxSec?: number;
  /** Full-bleed vs framed archival plate style */
  framed?: boolean;
}

/**
 * Specialized Stage 2: `BrollCollageStage`
 * Plays Pixabay HD `video_url` capped strictly at `<= 4.0s` inside a framed archival collage plate
 * or full-bleed warm-graded viewport with continuous camera drift & active foreground accents.
 * ZERO live CSS `filter: blur()`!
 */
export const BrollCollageStage: React.FC<BrollCollageStageProps> = ({
  videoUrl,
  bgBlurUrl,
  fallbackMediaUrl,
  accent = "gold",
  plateLabel,
  durationFrames,
  clipMaxSec = MAX_BROLL_CLIP_SEC,
  framed = true,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);
  const clampedClipMaxSec = Math.max(1.0, Math.min(MAX_BROLL_CLIP_SEC, clipMaxSec));
  const loopFrames = Math.max(1, Math.min(durationFrames, Math.round(clampedClipMaxSec * safeFps)));

  const enter = spring({
    frame,
    fps: safeFps,
    config: { damping: 16, stiffness: 185, mass: 0.78 },
  });
  const progress = interpolate(frame, [0, Math.max(1, durationFrames)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const driftScale = 1.02 + progress * 0.07;
  const driftX = (progress - 0.5) * -22;
  const accentHex = resolveAccentColor(accent);
  const resolvedVideo = videoUrl ? resolvePublicStaticFile(videoUrl) : undefined;
  const fallbackImg = fallbackMediaUrl || bgBlurUrl || null;

  const frameW = isLandscape ? (framed ? 1360 : width) : framed ? 930 : width;
  const frameH = isLandscape ? (framed ? 640 : height) : framed ? 960 : height;

  return (
    <DarkPaperCanvas bgBlurUrl={bgBlurUrl} accent={accent} backdropScale={1.06 + progress * 0.03}>
      <AbsoluteFill
        data-component="BrollCollageStage"
        data-accent={accent}
        data-has-video={resolvedVideo ? "true" : "false"}
        data-clip-max-sec={String(clampedClipMaxSec)}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          paddingBottom: framed ? (isLandscape ? 115 : 220) : 0,
          paddingTop: framed ? (isLandscape ? 72 : 120) : 0,
        }}
      >
        <div
          style={{
            position: "relative",
            width: frameW,
            height: frameH,
            transform: framed
              ? `rotate(${(isLandscape ? -0.9 : -0.6).toFixed(2)}deg) scale(${(0.92 + enter * 0.08).toFixed(4)})`
              : undefined,
            backgroundColor: "#0B0D11",
            border: framed ? `2px solid ${accentHex}` : undefined,
            boxShadow: framed ? "0 28px 64px rgba(0, 0, 0, 0.80)" : undefined,
            padding: framed ? 10 : 0,
          }}
        >
          {/* Inner video viewport */}
          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              overflow: "hidden",
              backgroundColor: "#0B0D11",
            }}
          >
            {resolvedVideo ? (
              <>
                {fallbackImg ? (
                  <SafeImg
                    src={fallbackImg}
                    alt=""
                    aria-hidden
                    style={{
                      position: "absolute",
                      inset: 0,
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      transform: `scale(${driftScale.toFixed(4)}) translate3d(${driftX.toFixed(1)}px, 0px, 0px)`,
                      filter: "contrast(1.06) saturate(0.82) brightness(0.86)",
                    }}
                  />
                ) : null}
                <Loop durationInFrames={loopFrames} layout="none">
                  <OffthreadVideo
                    src={resolvedVideo}
                    muted
                    style={{
                      position: "relative",
                      zIndex: 1,
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      transform: `scale(${driftScale.toFixed(4)}) translate3d(${driftX.toFixed(1)}px, 0px, 0px)`,
                      filter: "contrast(1.06) saturate(0.84) brightness(0.92)",
                    }}
                  />
                </Loop>
              </>
            ) : fallbackImg ? (
              <SafeImg
                src={fallbackImg}
                alt={plateLabel || "broll fallback"}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  transform: `scale(${driftScale.toFixed(4)}) translate3d(${driftX.toFixed(1)}px, 0px, 0px)`,
                  filter: "contrast(1.06) saturate(0.82) brightness(0.90)",
                }}
              />
            ) : (
              <div
                data-layer="broll-visual-backdrop"
                aria-hidden
                style={{
                  position: "relative",
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundImage: [
                    `radial-gradient(circle at ${(35 + progress * 30).toFixed(1)}% 42%, ${accent === "crimson" ? "rgba(198,40,40,0.34)" : "rgba(212,175,55,0.30)"} 0%, transparent 58%)`,
                    "linear-gradient(145deg, #1E222B 0%, #12151B 60%, #1A1D24 100%)",
                  ].join(", "),
                }}
              >
                <svg
                  width="64%"
                  height="64%"
                  viewBox="0 0 360 360"
                  style={{
                    transform: `scale(${(0.96 + progress * 0.08).toFixed(4)})`,
                    opacity: 0.72,
                  }}
                >
                  <circle cx="180" cy="180" r="132" fill="none" stroke={accentHex} strokeWidth="2.5" strokeDasharray="10 10" opacity="0.55" />
                  <circle cx="180" cy="180" r="88" fill="none" stroke={COLLAGE_PALETTE.paperLight} strokeWidth="1.5" opacity="0.32" />
                  <line x1="62" y1="180" x2="298" y2="180" stroke={accentHex} strokeWidth="3.5" opacity="0.72" />
                  <line x1="180" y1="62" x2="180" y2="298" stroke={COLLAGE_PALETTE.paperLight} strokeWidth="1.5" opacity="0.28" />
                </svg>
              </div>
            )}

            {/* Unified dark-gold/crimson editorial grade wash */}
            <AbsoluteFill
              aria-hidden
              style={{
                pointerEvents: "none",
                backgroundImage: [
                  "linear-gradient(180deg, rgba(14,16,20,0.40) 0%, rgba(14,16,20,0.08) 40%, rgba(14,16,20,0.62) 100%)",
                  accent === "crimson"
                    ? "radial-gradient(circle at 20% 80%, rgba(198,40,40,0.22) 0%, transparent 56%)"
                    : "radial-gradient(circle at 80% 20%, rgba(212,175,55,0.18) 0%, transparent 56%)",
                ].join(", "),
              }}
            />

            {/* Subtle film viewfinder brackets */}
            <div
              aria-hidden
              style={{
                position: "absolute",
                inset: 18,
                pointerEvents: "none",
                border: "1px solid rgba(242,239,233,0.18)",
              }}
            />

            {/* Active foreground accent rule sweeping smoothly */}
            <div
              aria-hidden
              style={{
                position: "absolute",
                bottom: 0,
                right: 0,
                height: 4,
                width: `${(progress * 100).toFixed(1)}%`,
                backgroundColor: accentHex,
              }}
            />

            {/* Minimal archival reel tag with safe TikTok/Reels margins (>=48px horizontal, >=64px vertical) */}
            {plateLabel ? (
              <div
                data-layer="broll-plate-label"
                dir="rtl"
                lang="ar"
                style={{
                  position: "absolute",
                  bottom: isLandscape ? (framed ? 28 : 64) : framed ? 48 : 274,
                  right: isLandscape ? (framed ? 32 : 56) : framed ? 48 : 64,
                  maxWidth: isLandscape ? "72%" : framed ? "calc(100% - 96px)" : "calc(100% - 144px)",
                  padding: "8px 18px",
                  backgroundColor: "rgba(14, 16, 20, 0.90)",
                  borderRight: `4px solid ${accentHex}`,
                  boxShadow: "0 10px 26px rgba(0, 0, 0, 0.65)",
                  color: COLLAGE_PALETTE.textPrimary,
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 21 : 24,
                  fontWeight: 700,
                  whiteSpace: "normal",
                  overflowWrap: "break-word",
                }}
              >
                {normalizeArabicDisplayTypos(plateLabel)}
              </div>
            ) : null}
          </div>

          {framed ? (
            <>
              <div
                aria-hidden
                style={{
                  position: "absolute",
                  top: -12,
                  right: 48,
                  width: 78,
                  height: 20,
                  backgroundColor: COLLAGE_PALETTE.tapeTint,
                  transform: "rotate(-4deg)",
                  boxShadow: "0 2px 6px rgba(0,0,0,0.45)",
                }}
              />
              <ArchivalPushPin
                color={accent === "gold" ? "crimson" : "gold"}
                size={22}
                style={{ position: "absolute", top: -11, left: 32 }}
              />
            </>
          ) : null}
        </div>
      </AbsoluteFill>
    </DarkPaperCanvas>
  );
};
