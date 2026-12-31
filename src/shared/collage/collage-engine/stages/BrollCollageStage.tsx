import React from "react";
import { Video } from "@remotion/media";
import { AbsoluteFill, Loop, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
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
  /** Saliency focal point in normalized [0.25..0.75] from Module 3 */
  focalX?: number;
  focalY?: number;
}

/**
 * Specialized Stage 2: `BrollCollageStage` (CPU-Optimal)
 * Plays HD `video_url` via `<Video>` from `@remotion/media` capped strictly at `<= 4.0s`.
 * Uses Python pre-baked static transparent PNG vignette overlay (`static_vignette_overlay.png`)
 * and transform-only (`translate3d` + `scale`) drift targeting `(focalX, focalY)`.
 * ZERO live CSS `filter`, `box-shadow`, `radial-gradient`, or `linear-gradient`!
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
  focalX = 0.5,
  focalY = 0.45,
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
  const clampedFx = Math.max(0.25, Math.min(0.75, focalX));
  const clampedFy = Math.max(0.25, Math.min(0.75, focalY));
  const focalOrigin = `${(clampedFx * 100).toFixed(1)}% ${(clampedFy * 100).toFixed(1)}%`;
  const accentHex = resolveAccentColor(accent);
  const resolvedVideo = videoUrl ? resolvePublicStaticFile(videoUrl) : undefined;
  const fallbackImg = fallbackMediaUrl || bgBlurUrl || null;
  const staticVignetteAsset = isLandscape
    ? "assets/static_vignette_overlay_16x9.png"
    : "assets/static_vignette_overlay.png";

  const frameW = isLandscape ? (framed ? 1360 : width) : framed ? 930 : width;
  const frameH = isLandscape ? (framed ? 640 : height) : framed ? 960 : height;

  return (
    <DarkPaperCanvas bgBlurUrl={bgBlurUrl} accent={accent} backdropScale={1.06 + progress * 0.03}>
      <AbsoluteFill
        data-component="BrollCollageStage"
        data-parallax-depth="3-plane"
        data-accent={accent}
        data-has-video={resolvedVideo ? "true" : "false"}
        data-clip-max-sec={String(clampedClipMaxSec)}
        data-focal={`${clampedFx.toFixed(2)},${clampedFy.toFixed(2)}`}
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
                      objectPosition: focalOrigin,
                      transform: `scale(${driftScale.toFixed(4)}) translate3d(${driftX.toFixed(1)}px, 0px, 0px)`,
                      transformOrigin: focalOrigin,
                    }}
                  />
                ) : null}
                <Loop durationInFrames={loopFrames} layout="none">
                  <Video
                    src={resolvedVideo}
                    muted
                    style={{
                      position: "relative",
                      zIndex: 1,
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      objectPosition: focalOrigin,
                      transform: `scale(${driftScale.toFixed(4)}) translate3d(${driftX.toFixed(1)}px, 0px, 0px)`,
                      transformOrigin: focalOrigin,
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
                  objectPosition: focalOrigin,
                  transform: `scale(${driftScale.toFixed(4)}) translate3d(${driftX.toFixed(1)}px, 0px, 0px)`,
                  transformOrigin: focalOrigin,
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
                  backgroundColor: COLLAGE_PALETTE.canvasSurface,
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

            {/* Pre-baked static transparent PNG vignette overlay (ZERO CSS radial-gradient cost!) */}
            <SafeImg
              src={staticVignetteAsset}
              alt=""
              fallback={null}
              aria-hidden
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
                pointerEvents: "none",
                zIndex: 2,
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
                zIndex: 3,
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
                zIndex: 3,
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
                  color: COLLAGE_PALETTE.textPrimary,
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 21 : 24,
                  fontWeight: 700,
                  whiteSpace: "normal",
                  overflowWrap: "break-word",
                  zIndex: 4,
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
