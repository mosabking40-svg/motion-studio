import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES } from "../../ArabicKineticText";
import { SafeImg } from "../../SafeImg";
import { ArchivalPushPin, DarkPaperCanvas } from "../DarkPaperCanvas";
import { COLLAGE_PALETTE, resolveAccentColor, resolveAccentSoft } from "../palette";

export interface CutoutPropStageProps {
  /** Transparent RGBA cutout PNG URL (from Step 2 Cloudflare Flux + Pillow cutout_processor) */
  cutoutUrl?: string | null;
  /** Optional fallback image URL if no transparent cutout PNG exists yet */
  fallbackMediaUrl?: string | null;
  /** Pre-rendered darkened Gaussian-blurred JPEG backdrop for 2.5D parallax */
  bgBlurUrl?: string | null;
  /** Accent block tone ("gold" | "crimson") */
  accent?: "gold" | "crimson";
  /** Concise Arabic editorial label pinned next to prop */
  propLabel?: string | null;
  /** Scene duration in frames */
  durationFrames: number;
  /** Optional seed index for slight deterministic rotation variation */
  seedIndex?: number;
}

/**
 * Specialized Stage 1: `CutoutPropStage`
 * Renders a transparent RGBA paper cutout PNG over pre-rendered `bg_blur_url` with:
 * - Layered paper drop-shadow (NO CSS blur filter!)
 * - Gold/crimson geometric backing plate + masking tape + pushpin
 * - Independent 2.5D parallax layers (backdrop 0.35x, backing 0.75x, cutout 1.25x, accent 1.45x)
 */
export const CutoutPropStage: React.FC<CutoutPropStageProps> = ({
  cutoutUrl,
  fallbackMediaUrl,
  bgBlurUrl,
  accent = "gold",
  propLabel,
  durationFrames,
  seedIndex = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);
  const t = frame / safeFps;

  const enter = spring({
    frame,
    fps: safeFps,
    config: { damping: 14, stiffness: 175, mass: 0.78 },
  });
  const progress = interpolate(frame, [0, Math.max(1, durationFrames)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Independent 2.5D parallax vectors across 4 depth planes
  const basePanX = (progress - 0.5) * 44 + Math.sin(t * 0.7 + seedIndex) * 8;
  const basePanY = Math.cos(t * 0.55 + seedIndex) * 6;

  const bgX = basePanX * 0.35;
  const bgY = basePanY * 0.35;
  const plateX = basePanX * 0.75;
  const plateY = basePanY * 0.75;
  const heroX = basePanX * 1.25;
  const heroY = basePanY * 1.25;
  const badgeX = basePanX * 1.45;
  const badgeY = basePanY * 1.45;

  const accentHex = resolveAccentColor(accent);
  const accentSoft = resolveAccentSoft(accent);
  const tiltDeg = seedIndex % 2 === 0 ? -2.2 : 2.1;
  const activeSrc = cutoutUrl || fallbackMediaUrl || null;
  const isCutoutPng = Boolean(cutoutUrl);

  const stageW = isLandscape ? 540 : 620;
  const stageH = isLandscape ? 560 : 660;
  const plateW = isLandscape ? 430 : 490;
  const plateH = isLandscape ? 450 : 520;

  return (
    <DarkPaperCanvas
      bgBlurUrl={bgBlurUrl}
      accent={accent}
      parallaxX={bgX}
      parallaxY={bgY}
      backdropScale={1.08 + progress * 0.04}
    >
      <AbsoluteFill
        data-component="CutoutPropStage"
        data-accent={accent}
        data-has-cutout={isCutoutPng ? "true" : "false"}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          paddingBottom: isLandscape ? 115 : 220,
          paddingTop: isLandscape ? 70 : 120,
        }}
      >
        <div
          style={{
            position: "relative",
            width: stageW,
            height: stageH,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {/* Plane 2 (0.75x): Geometric Gold/Crimson Backing Block + Halftone Strip */}
          <div
            data-parallax-layer="backing-block"
            style={{
              position: "absolute",
              width: plateW,
              height: plateH,
              transform: `translate3d(${(plateX + 26).toFixed(1)}px, ${(plateY + 22).toFixed(1)}px, 0px) rotate(${(-tiltDeg * 1.6).toFixed(2)}deg) scale(${(0.88 + enter * 0.12).toFixed(4)})`,
              backgroundColor: accentSoft,
              border: `2.5px solid ${accentHex}`,
              boxShadow: "0 24px 52px rgba(0, 0, 0, 0.72)",
            }}
          >
            {/* Solid diagonal accent block corner */}
            <div
              style={{
                position: "absolute",
                inset: 14,
                border: "1px dashed rgba(242, 239, 233, 0.24)",
                backgroundImage:
                  "radial-gradient(circle, rgba(242,239,233,0.16) 1.5px, transparent 2px)",
                backgroundSize: "18px 18px",
                opacity: 0.55,
              }}
            />
            <ArchivalPushPin
              color={accent === "gold" ? "crimson" : "gold"}
              size={24}
              style={{ position: "absolute", top: -12, left: "50%", marginLeft: -12 }}
            />
          </div>

          {/* Offset solid dark paper shadow card (layered shadow without blur!) */}
          <div
            aria-hidden
            style={{
              position: "absolute",
              width: plateW - 18,
              height: plateH - 18,
              backgroundColor: "rgba(6, 7, 9, 0.78)",
              transform: `translate3d(${(plateX - 10).toFixed(1)}px, ${(plateY + 14).toFixed(1)}px, 0px) rotate(${tiltDeg.toFixed(2)}deg)`,
            }}
          />

          {/* Plane 3 (1.25x): Cutout PNG or Framed Editorial Print */}
          <div
            data-parallax-layer="cutout-hero"
            style={{
              position: "relative",
              width: isCutoutPng ? stageW - 20 : plateW - 20,
              height: isCutoutPng ? stageH - 20 : plateH - 20,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `translate3d(${heroX.toFixed(1)}px, ${(heroY + (1 - enter) * 42).toFixed(1)}px, 0px) rotate(${(tiltDeg * 0.65).toFixed(2)}deg) scale(${(0.84 + enter * 0.16).toFixed(4)})`,
              opacity: Math.min(1, enter * 1.35),
            }}
          >
            {activeSrc ? (
              isCutoutPng ? (
                <SafeImg
                  src={activeSrc}
                  alt={propLabel || "cutout"}
                  style={{
                    maxWidth: "100%",
                    maxHeight: "100%",
                    objectFit: "contain",
                    // Crisp layered paper silhouette shadow (not blur filter on full-frame!)
                    filter: "drop-shadow(10px 14px 0px rgba(0, 0, 0, 0.56)) drop-shadow(0px 2px 0px rgba(232, 225, 211, 0.38))",
                  }}
                />
              ) : (
                <div
                  style={{
                    width: "100%",
                    height: "100%",
                    padding: 14,
                    backgroundColor: COLLAGE_PALETTE.paperLight,
                    boxShadow: "0 20px 44px rgba(0,0,0,0.78)",
                    borderBottom: `4px solid ${accentHex}`,
                    overflow: "hidden",
                  }}
                >
                  <SafeImg
                    src={activeSrc}
                    alt={propLabel || "archival print"}
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      filter: "contrast(1.12) saturate(0.45)",
                    }}
                  />
                </div>
              )
            ) : (
              /* Pure typographic/archival silhouette plate if asset failed to fetch */
              <div
                style={{
                  width: plateW - 44,
                  height: plateH - 44,
                  backgroundColor: COLLAGE_PALETTE.canvasElevated,
                  border: `2px solid ${accentHex}`,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 16,
                  padding: 32,
                  boxShadow: "0 20px 46px rgba(0,0,0,0.78)",
                }}
              >
                <svg width="86" height="86" viewBox="0 0 86 86" aria-hidden>
                  <circle cx="43" cy="43" r="34" fill="none" stroke={accentHex} strokeWidth="2.5" strokeDasharray="6 6" />
                  <polygon points="43,16 66,56 20,56" fill={accentSoft} stroke={COLLAGE_PALETTE.textPrimary} strokeWidth="2" />
                  <circle cx="43" cy="43" r="6" fill={accentHex} />
                </svg>
                {propLabel ? (
                  <span
                    dir="rtl"
                    lang="ar"
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: 32,
                      fontWeight: 800,
                      color: COLLAGE_PALETTE.textPrimary,
                      textAlign: "center",
                    }}
                  >
                    {propLabel}
                  </span>
                ) : null}
              </div>
            )}
          </div>

          {/* Plane 4 (1.45x): Floating Archival Evidence Tag */}
          {propLabel ? (
            <div
              data-parallax-layer="foreground-tag"
              dir="rtl"
              lang="ar"
              style={{
                position: "absolute",
                bottom: isLandscape ? 16 : 26,
                right: isLandscape ? -28 : -8,
                padding: "9px 20px",
                backgroundColor: COLLAGE_PALETTE.canvasSurface,
                border: `1.5px solid ${accentHex}`,
                borderRight: `6px solid ${accentHex}`,
                boxShadow: "0 14px 32px rgba(0,0,0,0.75)",
                transform: `translate3d(${badgeX.toFixed(1)}px, ${badgeY.toFixed(1)}px, 0px) rotate(${(tiltDeg * -0.9).toFixed(2)}deg)`,
              }}
            >
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: isLandscape ? 24 : 26,
                  fontWeight: 800,
                  color: COLLAGE_PALETTE.textPrimary,
                  paddingInline: 6,
                }}
              >
                {propLabel}
              </span>
            </div>
          ) : null}

          {/* Corner masking tape strip */}
          <div
            aria-hidden
            style={{
              position: "absolute",
              top: isLandscape ? 32 : 52,
              right: isLandscape ? 54 : 58,
              width: 82,
              height: 22,
              backgroundColor: COLLAGE_PALETTE.tapeTint,
              transform: `translate3d(${plateX.toFixed(1)}px, ${plateY.toFixed(1)}px, 0px) rotate(36deg)`,
              boxShadow: "0 3px 8px rgba(0,0,0,0.4)",
            }}
          />
        </div>
      </AbsoluteFill>
    </DarkPaperCanvas>
  );
};
