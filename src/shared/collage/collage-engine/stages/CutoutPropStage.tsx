import React, { useState } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { BoilingVectorPath } from "../../../../motion/PaperElements";
import { ARABIC_FONT_FAMILIES } from "../../ArabicKineticText";
import { SafeImg, resolvePublicStaticFile } from "../../SafeImg";
import { ArchivalPushPin, DarkPaperCanvas } from "../DarkPaperCanvas";
import { HandCircle, HandCrossX } from "../HandDrawnMarks";
import { COLLAGE_PALETTE, resolveAccentColor, resolveAccentSoft, type CollageShotSize } from "../palette";
import { usePaperBoil } from "../paperBoil";

export interface CutoutPropStageProps {
  /** Transparent RGBA cutout PNG URL (from Step 2 Cloudflare Flux + Pillow cutout_processor) */
  cutoutUrl?: string | null;
  /** Optional fallback image URL if no transparent cutout PNG exists yet */
  fallbackMediaUrl?: string | null;
  /** Deterministic cinematic crop/zoom framing when reusing an inherited scene asset */
  fallbackFraming?: "zoom_crop" | "pan_left" | "pan_right";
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
  /** True on Scene 0 (frames 0..105) for instant elastic hook slam with zero slow fade-in */
  isPowerHook?: boolean;
  /** Alternating shot scale ("wide" | "medium" | "close") */
  shotSize?: CollageShotSize;
  /** Single-accent arbitration: show HandCircle only when no higher-priority accent is active */
  showHandCircle?: boolean;
  /** Single-accent arbitration: show HandCrossX when event action === "cross_out" */
  showHandCrossX?: boolean;
  /** Optional trigger_word-resolved local frame for micro-accent entrance */
  accentStartFrame?: number;
  /** True when Python Visual Director locked `editorial_scene_full` (full-bleed pre-harmonized image, zero white keying!) */
  isEditorialSceneFull?: boolean;
  /** Saliency focal point in normalized [0.25..0.75] from Module 3 */
  focalX?: number;
  focalY?: number;
  /** Optional real 30fps vocal RMS envelope for foreground oscilloscope ribbon */
  voiceRms30fps?: ReadonlyArray<number> | null;
}

/**
 * Specialized Stage 1: `CutoutPropStage`
 * Renders a transparent RGBA paper cutout PNG (with baked 3px #EAE4D7 sticker border + shadow)
 * over pre-rendered `bg_blur_url` with:
 * - Zero solid black card obscuring cutouts
 * - 8fps stop-motion paper boil (`usePaperBoil`)
 * - Animated hand-drawn SVG circle accent
 * - Gold/crimson geometric backing plate + masking tape + pushpin
 * - Independent 2.5D parallax layers (backdrop 0.35x, backing 0.75x, cutout 1.25x, accent 1.45x)
 */
export const CutoutPropStage: React.FC<CutoutPropStageProps> = ({
  cutoutUrl,
  fallbackMediaUrl,
  fallbackFraming,
  bgBlurUrl,
  accent = "gold",
  propLabel,
  durationFrames,
  seedIndex = 0,
  isPowerHook = false,
  shotSize = "medium",
  showHandCircle = true,
  showHandCrossX = false,
  accentStartFrame,
  isEditorialSceneFull = false,
  focalX = 0.5,
  focalY = 0.45,
  voiceRms30fps = null,
}) => {
  void voiceRms30fps;
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);
  const t = frame / safeFps;

  // Snappy 8–12 frame spring entrance for vivid editorial cutouts
  const enter = spring({
    frame,
    fps: safeFps,
    durationInFrames: isPowerHook ? 8 : 10,
    config: isPowerHook
      ? { damping: 12, stiffness: 320, mass: 0.56 }
      : { damping: 14, stiffness: 240, mass: 0.68 },
  });
  const progress = interpolate(frame, [0, Math.max(1, durationFrames)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const heroBoil = usePaperBoil(frame, `cutout-${seedIndex}`);
  const tapeBoil = usePaperBoil(frame, `tape-${seedIndex}`, { maxRotateDeg: 0.55, maxOffsetPx: 1.0 });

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

  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const safePropLabel =
    propLabel && propLabel.trim() && !/^(?:أثر|أَثَر|اثر)$/u.test(propLabel.trim().replace(/[\u064B-\u065F\u0670]/g, ""))
      ? propLabel.trim()
      : null;
  const accentHex = resolveAccentColor(accent);
  const accentSoft = resolveAccentSoft(accent);
  const tiltDeg = seedIndex % 2 === 0 ? -2.2 : 2.1;

  // Validate asset paths BEFORE deciding stage layout so we NEVER render an empty dotted box,
  // blank cream/white square, red target/`!` fallback icon when real media exists, or HandCircle around missing imagery.
  const resolvedCutoutUrl = cutoutUrl ? resolvePublicStaticFile(cutoutUrl) : undefined;
  const resolvedFallbackUrl = fallbackMediaUrl ? resolvePublicStaticFile(fallbackMediaUrl) : undefined;
  const resolvedBlurFallbackUrl = bgBlurUrl ? resolvePublicStaticFile(bgBlurUrl) : undefined;
  const validCutoutSrc =
    cutoutUrl && resolvedCutoutUrl && !failedUrls.includes(cutoutUrl) ? cutoutUrl : null;
  const validFallbackSrc =
    fallbackMediaUrl && resolvedFallbackUrl && !failedUrls.includes(fallbackMediaUrl) ? fallbackMediaUrl : null;
  const validBlurFallbackSrc =
    bgBlurUrl && resolvedBlurFallbackUrl && !failedUrls.includes(bgBlurUrl) ? bgBlurUrl : null;
  const activeSrc = validCutoutSrc || validFallbackSrc || validBlurFallbackSrc || null;
  const isCutoutPng = Boolean(validCutoutSrc);
  const isZoomCroppedFallback = !isCutoutPng && (Boolean(fallbackFraming) || (!validFallbackSrc && Boolean(validBlurFallbackSrc)));
  const hasVisibleAsset = Boolean(activeSrc);

  const markFailed = (badSrc: string) => {
    setFailedUrls((prev) => (prev.includes(badSrc) ? prev : [...prev, badSrc]));
  };

  const sizeScale = shotSize === "wide" ? 0.94 : shotSize === "close" ? 1.07 : 1.0;
  const stageW = Math.round((isLandscape ? 540 : 620) * sizeScale);
  const stageH = Math.round((isLandscape ? 560 : 660) * sizeScale);
  const plateW = Math.round((isLandscape ? 430 : 490) * sizeScale);
  const plateH = Math.round((isLandscape ? 450 : 520) * sizeScale);
  const effectiveAccentStart = accentStartFrame ?? (isPowerHook ? 4 : 8);
  const clampedFx = Math.max(0.25, Math.min(0.75, focalX));
  const clampedFy = Math.max(0.25, Math.min(0.75, focalY));
  const focalOrigin = `${(clampedFx * 100).toFixed(1)}% ${(clampedFy * 100).toFixed(1)}%`;

  // Full-bleed pre-harmonized & pre-vignetted `editorial_scene_full` upgraded to true 3-plane 2.5D depth
  // Plane 1 (Z=-180px, 0.35x): Full-bleed Flux scene drifting smoothly toward Sobel (focalX, focalY)
  // Plane 2 (Z=0px, 1.0x): Animated Optical Focus Frame / Crosshair Reticle locking onto (focalX, focalY)
  // Plane 3 (Z=+120px, 1.45x): Subtle archival ruler ticks + geometric hairlines + VoiceOscilloscope ribbon
  if (isEditorialSceneFull && !isCutoutPng && activeSrc) {
    const reticleDraw = Math.max(0.08, Math.min(1, frame / 18));
    const retX = Math.round(clampedFx * width);
    const retY = Math.round(clampedFy * height);
    const retR = isLandscape ? 78 : 88;
    const retPath = `M ${retX - retR} ${retY - retR + 24} L ${retX - retR} ${retY - retR} L ${retX - retR + 24} ${retY - retR} M ${retX + retR - 24} ${retY - retR} L ${retX + retR} ${retY - retR} L ${retX + retR} ${retY - retR + 24} M ${retX + retR} ${retY + retR - 24} L ${retX + retR} ${retY + retR} L ${retX + retR - 24} ${retY + retR} M ${retX - retR + 24} ${retY + retR} L ${retX - retR} ${retY + retR} L ${retX - retR} ${retY + retR - 24}`;
    const fgX = basePanX * 1.45;
    const fgY = basePanY * 1.45;
    return (
      <AbsoluteFill
        data-component="CutoutPropStage"
        data-mode="editorial_scene_full"
        data-parallax-depth="3-plane"
        data-accent={accent}
        data-has-cutout="false"
        data-has-visible-asset="true"
        data-focal={`${clampedFx.toFixed(2)},${clampedFy.toFixed(2)}`}
        style={{ backgroundColor: COLLAGE_PALETTE.canvasBase, overflow: "hidden", transformStyle: "preserve-3d" }}
      >
        {/* Plane 1: Z=-180px (0.35x parallax) */}
        <SafeImg
          src={activeSrc}
          alt={propLabel || "editorial scene"}
          onImageFail={() => markFailed(activeSrc)}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: focalOrigin,
            transform: `translate3d(${(bgX * 0.9).toFixed(1)}px, ${(bgY * 0.9).toFixed(1)}px, -180px) scale(${(1.16 + progress * 0.08).toFixed(4)})`,
            transformOrigin: focalOrigin,
          }}
        />
        {/* Plane 2: Z=0px (1.0x parallax) Optical Focus Frame / Crosshair Reticle */}
        <svg
          data-layer="optical-focus-reticle"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            transform: `translate3d(${(basePanX * 0.35).toFixed(1)}px, ${(basePanY * 0.35).toFixed(1)}px, 0px)`,
          }}
        >
          <BoilingVectorPath
            d={retPath}
            drawProgress={reticleDraw}
            stroke={accentHex}
            strokeWidth={3.2}
            opacity={0.72}
            seedKey={`reticle-${seedIndex}`}
          />
          <line x1={retX - 16} y1={retY} x2={retX + 16} y2={retY} stroke={COLLAGE_PALETTE.paperLight} strokeWidth="1.8" opacity="0.62" />
          <line x1={retX} y1={retY - 16} x2={retX} y2={retY + 16} stroke={COLLAGE_PALETTE.paperLight} strokeWidth="1.8" opacity="0.62" />
        </svg>
        {/* Plane 3: Z=+120px (1.45x parallax) Archival Ruler Ticks + VoiceOscilloscope */}
        <div
          data-layer="parallax-foreground-hud"
          aria-hidden
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            transform: `translate3d(${(fgX * 0.45).toFixed(1)}px, ${(fgY * 0.45).toFixed(1)}px, 120px)`,
          }}
        >
          {[0, 1, 2, 3, 4, 5].map((tick) => (
            <div
              key={tick}
              style={{
                position: "absolute",
                right: isLandscape ? 26 : 20,
                top: (isLandscape ? 190 : 380) + tick * (isLandscape ? 110 : 155),
                width: tick % 2 === 0 ? 18 : 10,
                height: 2,
                backgroundColor: COLLAGE_PALETTE.gold,
                opacity: 0.36,
              }}
            />
          ))}
        </div>
        {safePropLabel ? (
          <div
            data-parallax-layer="foreground-tag"
            dir="rtl"
            lang="ar"
            style={{
              position: "absolute",
              bottom: isLandscape ? 110 : 280,
              right: isLandscape ? 64 : 52,
              padding: "9px 20px",
              backgroundColor: "rgba(20, 23, 29, 0.90)",
              borderRight: `6px solid ${accentHex}`,
              zIndex: 8,
            }}
          >
            <span
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape ? 24 : 26,
                fontWeight: 800,
                color: COLLAGE_PALETTE.textPrimary,
              }}
            >
              {safePropLabel}
            </span>
          </div>
        ) : null}
      </AbsoluteFill>
    );
  }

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
        data-has-visible-asset={hasVisibleAsset ? "true" : "false"}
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
              transform: `translate3d(${(plateX + 24).toFixed(1)}px, ${(plateY + 18).toFixed(1)}px, 0px) rotate(${(-tiltDeg * 1.6).toFixed(2)}deg) scale(${isPowerHook ? (0.94 + Math.min(1, enter) * 0.06).toFixed(4) : (0.88 + enter * 0.12).toFixed(4)})`,
              backgroundColor: accentSoft,
              border: `2.5px solid ${accentHex}`,
              zIndex: 1,
            }}
          >
            {/* Solid diagonal accent block corner */}
            <div
              style={{
                position: "absolute",
                inset: 14,
                border: "1px dashed rgba(242, 239, 233, 0.28)",
                opacity: 0.62,
              }}
            />
            <ArchivalPushPin
              color={accent === "gold" ? "crimson" : "gold"}
              size={24}
              seed={`cutout-pin-${seedIndex}`}
              style={{ position: "absolute", top: -12, left: "50%", marginLeft: -12 }}
            />
          </div>

          {/* Subtle offset paper frame mat (NEVER an opaque black rectangle obscuring cutouts!) */}
          <div
            aria-hidden
            style={{
              position: "absolute",
              width: plateW - 18,
              height: plateH - 18,
              backgroundColor: "rgba(26, 30, 38, 0.52)",
              border: "1px solid rgba(234, 228, 215, 0.20)",
              transform: `translate3d(${(plateX - 10).toFixed(1)}px, ${(plateY + 12).toFixed(1)}px, 0px) rotate(${tiltDeg.toFixed(2)}deg)`,
              zIndex: 2,
            }}
          />

          {/* Plane 3 (1.25x): Cutout PNG (with baked 3px #EAE4D7 sticker rim + shadow) or Framed Editorial Print */}
          <div
            data-parallax-layer="cutout-hero"
            style={{
              position: "relative",
              width: isCutoutPng ? stageW - 10 : plateW - 20,
              height: isCutoutPng ? stageH - 10 : plateH - 20,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `translate3d(${(heroX + heroBoil.offsetX).toFixed(2)}px, ${(heroY + heroBoil.offsetY + (isPowerHook ? (1 - Math.min(1, enter)) * 18 : (1 - enter) * 42)).toFixed(2)}px, 0px) rotate(${(tiltDeg * 0.65 + heroBoil.rotateDeg).toFixed(3)}deg) scale(${isPowerHook ? (1.28 - Math.min(1, enter) * 0.28).toFixed(4) : (0.86 + enter * 0.14).toFixed(4)})`,
              opacity: 1,
              zIndex: 6,
            }}
          >
            {activeSrc ? (
              isCutoutPng ? (
                <SafeImg
                  src={activeSrc}
                  alt={propLabel || "cutout"}
                  onImageFail={() => markFailed(activeSrc)}
                  style={{
                    display: "block",
                    maxWidth: "100%",
                    maxHeight: "100%",
                    minWidth: 160,
                    minHeight: 160,
                    objectFit: "contain",
                    opacity: 1,
                    mixBlendMode: "normal",
                    position: "relative",
                    zIndex: 6,
                  }}
                />
              ) : (
                <div
                  style={{
                    width: "100%",
                    height: "100%",
                    padding: 8,
                    backgroundColor: COLLAGE_PALETTE.canvasElevated,
                    border: `4px solid ${COLLAGE_PALETTE.paperLight}`,
                    borderBottom: `5px solid ${accentHex}`,
                    overflow: "hidden",
                    position: "relative",
                    zIndex: 6,
                  }}
                >
                  <SafeImg
                    src={activeSrc}
                    alt={propLabel || "archival print"}
                    data-fallback-framing={isZoomCroppedFallback ? (fallbackFraming || "zoom_crop") : undefined}
                    onImageFail={() => markFailed(activeSrc)}
                    style={{
                      display: "block",
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      objectPosition:
                        fallbackFraming === "pan_left"
                          ? "34% 38%"
                          : fallbackFraming === "pan_right"
                            ? "66% 38%"
                            : isZoomCroppedFallback
                              ? "50% 34%"
                              : focalOrigin,
                      transform: isZoomCroppedFallback
                        ? `scale(${(1.2 + progress * 0.08).toFixed(4)})`
                        : undefined,
                      transformOrigin:
                        fallbackFraming === "pan_left"
                          ? "34% 38%"
                          : fallbackFraming === "pan_right"
                            ? "66% 38%"
                            : focalOrigin,
                      opacity: 1,
                      mixBlendMode: "normal",
                    }}
                  />
                </div>
              )
            ) : safePropLabel ? (
              /* Deliberate typographic plate only when a concrete non-brand label is supplied; NEVER an empty "أثر" box */
              <div
                data-fallback-plate="typographic"
                style={{
                  width: plateW - 28,
                  height: plateH - 28,
                  backgroundColor: COLLAGE_PALETTE.canvasSurface,
                  backgroundImage: `radial-gradient(circle at 50% 38%, ${accentSoft} 0%, transparent 66%)`,
                  border: `2px solid ${accentHex}`,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 20,
                  padding: 36,
                  boxShadow: "0 20px 46px rgba(0,0,0,0.76)",
                  position: "relative",
                  zIndex: 6,
                }}
              >
                <div
                  aria-hidden
                  style={{
                    width: 68,
                    height: 4,
                    backgroundColor: accentHex,
                  }}
                />
                <span
                  dir="rtl"
                  lang="ar"
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: isLandscape ? 38 : 44,
                    fontWeight: 900,
                    lineHeight: 1.45,
                    color: COLLAGE_PALETTE.textPrimary,
                    textAlign: "center",
                    whiteSpace: "normal",
                    overflowWrap: "break-word",
                  }}
                >
                  {safePropLabel}
                </span>
                <div
                  aria-hidden
                  style={{
                    width: 44,
                    height: 2,
                    backgroundColor: "rgba(242, 239, 233, 0.36)",
                  }}
                />
              </div>
            ) : (
              /* Atmospheric visual metaphor backdrop when no image asset is attached —
                 guarantees ZERO blank black gaps while never rendering placeholder text! */
              <div
                data-layer="cutout-metaphor-backdrop"
                aria-hidden
                style={{
                  width: plateW - 28,
                  height: plateH - 28,
                  backgroundColor: COLLAGE_PALETTE.canvasElevated,
                  backgroundImage: [
                    `radial-gradient(circle at 50% 42%, ${accentSoft} 0%, transparent 64%)`,
                    "linear-gradient(155deg, rgba(232,225,211,0.08) 0%, rgba(14,16,20,0.42) 100%)",
                  ].join(", "),
                  border: `2px solid ${accentHex}`,
                  boxShadow: "0 20px 46px rgba(0,0,0,0.72)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  position: "relative",
                  overflow: "hidden",
                  zIndex: 6,
                }}
              >
                <svg
                  width="82%"
                  height="82%"
                  viewBox="0 0 320 320"
                  style={{
                    transform: `scale(${(0.97 + progress * 0.06).toFixed(4)}) rotate(${(progress * 4 - 2).toFixed(2)}deg)`,
                  }}
                >
                  <circle cx="160" cy="160" r="118" fill="none" stroke={accentHex} strokeWidth="3.5" strokeDasharray="16 10" opacity="0.68" />
                  <circle cx="160" cy="160" r="78" fill={accentSoft} stroke={COLLAGE_PALETTE.paperLight} strokeWidth="2" opacity="0.72" />
                  <path
                    d={
                      isPowerHook
                        ? "M160 72 L160 198 M160 228 L160 242"
                        : "M64 160 L256 160 M160 88 L160 232"
                    }
                    stroke={isPowerHook ? accentHex : COLLAGE_PALETTE.paperLight}
                    strokeWidth={isPowerHook ? "18" : "3.5"}
                    strokeLinecap="round"
                    opacity={isPowerHook ? "0.92" : "0.52"}
                  />
                  {!isPowerHook ? (
                    <rect
                      x="118"
                      y="118"
                      width="84"
                      height="84"
                      transform="rotate(45 160 160)"
                      fill="none"
                      stroke={accentHex}
                      strokeWidth="3"
                      opacity="0.78"
                    />
                  ) : null}
                </svg>
              </div>
            )}

            {/* Max 1 hand-drawn micro-accent ONLY when a valid visible image asset is rendered */}
            {hasVisibleAsset && showHandCrossX ? (
              <HandCrossX
                color="crimson"
                startFrame={effectiveAccentStart}
                drawFrames={Math.round(0.32 * safeFps)}
                strokeWidth={9}
                width="74%"
                height="74%"
                style={{
                  position: "absolute",
                  inset: "13%",
                  opacity: 0.84,
                  zIndex: 7,
                }}
              />
            ) : hasVisibleAsset && showHandCircle ? (
              <HandCircle
                color={accent}
                startFrame={effectiveAccentStart}
                drawFrames={Math.round(0.45 * safeFps)}
                strokeWidth={4.5}
                style={{
                  position: "absolute",
                  inset: -18,
                  width: "calc(100% + 36px)",
                  height: "calc(100% + 36px)",
                  opacity: 0.72,
                  zIndex: 7,
                }}
              />
            ) : null}
          </div>

          {/* Plane 4 (1.45x): Floating Archival Evidence Tag */}
          {safePropLabel ? (
            <div
              data-parallax-layer="foreground-tag"
              dir="rtl"
              lang="ar"
              style={{
                position: "absolute",
                bottom: isLandscape ? 16 : 36,
                right: isLandscape ? -28 : 12,
                maxWidth: isLandscape ? undefined : "92%",
                padding: "9px 20px",
                backgroundColor: COLLAGE_PALETTE.canvasSurface,
                border: `1.5px solid ${accentHex}`,
                borderRight: `6px solid ${accentHex}`,
                transform: `translate3d(${badgeX.toFixed(1)}px, ${badgeY.toFixed(1)}px, 0px) rotate(${(tiltDeg * -0.9).toFixed(2)}deg)`,
                zIndex: 8,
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
                {safePropLabel}
              </span>
            </div>
          ) : null}

          {/* Corner masking tape strip with 8fps paper boil */}
          <div
            aria-hidden
            style={{
              position: "absolute",
              top: isLandscape ? 32 : 52,
              right: isLandscape ? 54 : 58,
              width: 82,
              height: 22,
              backgroundColor: COLLAGE_PALETTE.tapeTint,
              transform: `translate3d(${(plateX + tapeBoil.offsetX).toFixed(2)}px, ${(plateY + tapeBoil.offsetY).toFixed(2)}px, 0px) rotate(${(36 + tapeBoil.rotateDeg).toFixed(2)}deg)`,
              zIndex: 7,
            }}
          />
        </div>
      </AbsoluteFill>
    </DarkPaperCanvas>
  );
};
