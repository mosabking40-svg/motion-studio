import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { LivingCanvas } from "./LivingCanvas";
import {
  ARABIC_SAFE_TEXT_STYLE,
  ATHAR_MOTION_FONTS,
  ATHAR_MOTION_PALETTE,
  CENTER_CROP_BAND_16X9,
  cleanArabicMotionText,
  renderMotionBidiText,
} from "./palette";

export interface SilenceToRevealWord {
  word: string;
  startSec: number;
  endSec?: number;
  emphasis?: "red" | "gold" | "ivory";
}

export interface SilenceToRevealIntroProps {
  /** Spoken `display_text` during the cold-open hook (`0s -> music_drop_sec`) */
  displayText: string;
  /** Exact millisecond-aligned timestamp where silence ends & music drops */
  musicDropSec: number;
  /** Optional per-word timestamps in seconds */
  wordTimings?: SilenceToRevealWord[];
  /** Keywords to highlight in Signal Red `#E04F33` or Archival Gold `#C9A86A` */
  shockWords?: string[];
  goldWords?: string[];
  /** Full-bleed classical painting / archival image revealed at `music_drop_sec` */
  revealImageSrc?: string | null;
  /** Full-bleed muted B-roll clip revealed at `music_drop_sec` */
  revealVideoSrc?: string | null;
  /** Focal coordinates (0..100) for the revealed artwork/footage */
  focalPoint?: { x: number; y: number } | null;
  /** Keep content centered inside 9:16 vertical safe zone in 16:9 */
  clipSafe?: boolean;
  /** Optional content rendered on top of the revealed scene after `music_drop_sec` */
  revealChildren?: React.ReactNode;
}

const normalizeMatch = (w: string): string =>
  w
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[.,،؛:!؟"'«»()\-—–…]/g, "")
    .trim();

/**
 * Signature Silence-to-Reveal Cold-Open Opening (`0s -> music_drop_sec`):
 * - Phase 1 (0s -> music_drop_sec): Razor-sharp kinetic Arabic words emerging with high
 *   contrast over deep textured obsidian darkness (Ivory #F3F0E8, Signal Red #E04F33 / Gold #C9A86A).
 * - Impact Frame (`music_drop_sec`): Smooth camera push-in + warm gold light bloom revealing
 *   the full-bleed classical painting or color-graded `<OffthreadVideo>` B-roll scene!
 */
export const SilenceToRevealIntro: React.FC<SilenceToRevealIntroProps> = ({
  displayText,
  musicDropSec,
  wordTimings,
  shockWords = [],
  goldWords = [],
  revealImageSrc,
  revealVideoSrc,
  focalPoint,
  clipSafe = true,
  revealChildren,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;
  const dropFrame = Math.max(1, Math.round(Math.max(0.25, musicDropSec) * safeFps));
  const afterDrop = frame >= dropFrame;

  const cleanText = cleanArabicMotionText(displayText);
  const tokens = useMemo(
    () => cleanText.split(/\s+/).filter(Boolean),
    [cleanText],
  );
  const shockSet = useMemo(() => new Set(shockWords.map(normalizeMatch).filter(Boolean)), [shockWords]);
  const goldSet = useMemo(() => new Set(goldWords.map(normalizeMatch).filter(Boolean)), [goldWords]);

  // Frame-0 hook visibility: ensure word 0 begins revealing right at frame 0 (never an empty void)
  const scheduledWords = useMemo(() => {
    const safeDrop = Math.max(0.4, musicDropSec);
    return tokens.map((tok, i) => {
      const explicit = wordTimings?.[i];
      const norm = normalizeMatch(tok);
      const startSec = explicit
        ? Math.min(safeDrop, Math.max(0, explicit.startSec))
        : (i / Math.max(1, tokens.length)) * (safeDrop * 0.88);
      const isShock =
        explicit?.emphasis === "red" ||
        shockSet.has(norm) ||
        /^(انهار|انهيار|سقوط|إفلاس|فقاعة|وهم|خدعة|كارثة|خسارة|باطل|خطأ|اندفاع|فخ)$/.test(norm);
      const isGold =
        explicit?.emphasis === "gold" ||
        goldSet.has(norm) ||
        /\d/.test(tok);
      return {
        word: tok,
        startFrame: i === 0 ? 0 : Math.max(0, Math.round(startSec * safeFps)),
        tone: isShock ? "red" : isGold ? "gold" : "ivory",
      };
    });
  }, [tokens, wordTimings, musicDropSec, safeFps, shockSet, goldSet]);

  // Impact beat at exact `music_drop_sec`
  const revealSpring = afterDrop
    ? spring({
        frame: frame - dropFrame,
        fps: safeFps,
        config: { damping: 14, stiffness: 155, mass: 0.8 },
      })
    : 0;
  const bloomDecay = afterDrop
    ? interpolate(frame, [dropFrame, dropFrame + Math.round(0.95 * safeFps)], [0.95, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.out(Easing.cubic),
      })
    : 0;
  const zoomBoost = afterDrop
    ? interpolate(revealSpring, [0, 1], [1.14, 1.0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 1.0 + (frame / Math.max(1, dropFrame)) * 0.04;

  // Text gracefully fades out as the full-bleed painting/B-roll bursts in
  const coldOpenTextOpacity = interpolate(
    frame,
    [Math.max(0, dropFrame - Math.round(0.18 * safeFps)), dropFrame + Math.round(0.16 * safeFps)],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  // Shockwave gold ring expands at exact `music_drop_sec`
  const shockRingScale = afterDrop
    ? interpolate(frame, [dropFrame, dropFrame + Math.round(0.7 * safeFps)], [0.25, 2.4], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.out(Easing.cubic),
      })
    : 0;
  const shockRingAlpha = afterDrop
    ? interpolate(frame, [dropFrame, dropFrame + Math.round(0.7 * safeFps)], [0.82, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 0;

  return (
    <AbsoluteFill
      data-component="SilenceToRevealIntro"
      data-music-drop-sec={musicDropSec.toFixed(3)}
      data-phase={afterDrop ? "revealed" : "silence_intro"}
      style={{ overflow: "hidden" }}
    >
      <LivingCanvas
        imageSrc={afterDrop ? revealImageSrc : undefined}
        videoSrc={afterDrop ? revealVideoSrc : undefined}
        focalPoint={focalPoint}
        mood={afterDrop ? "gold" : "tension"}
        durationFrames={durationInFrames}
        scrimOpacity={afterDrop ? 0.42 : 0.44}
        dustStrength={afterDrop ? 1.0 : 0.84}
        gridStrength={afterDrop ? 0.88 : 0.78}
        zoomBoost={zoomBoost}
        bloomIntensity={bloomDecay}
        seedKey="silence-reveal-intro"
      >
        {/* Phase 1: Commanding Kinetic Hook over warm volumetric golden/amber charcoal */}
        {coldOpenTextOpacity > 0.01 ? (
          <AbsoluteFill
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              opacity: coldOpenTextOpacity,
              paddingInline: isLandscape ? 96 : 56,
              paddingBlock: isLandscape ? 64 : 180,
            }}
          >
            {/* Warm golden/amber volumetric studio glow behind giant kinetic typography */}
            <div
              data-layer="hook-volumetric-glow"
              aria-hidden
              style={{
                position: "absolute",
                inset: 0,
                pointerEvents: "none",
                backgroundImage: isLandscape
                  ? "radial-gradient(ellipse 68% 62% at 50% 48%, rgba(218, 178, 104, 0.28) 0%, rgba(196, 126, 62, 0.13) 44%, rgba(18, 21, 27, 0) 76%)"
                  : "radial-gradient(ellipse 88% 48% at 50% 48%, rgba(218, 178, 104, 0.32) 0%, rgba(196, 126, 62, 0.16) 44%, rgba(18, 21, 27, 0) 78%)",
              }}
            />

            {/* Refined editorial framing lines & archival texture container */}
            <div
              style={{
                position: "relative",
                width: "100%",
                maxWidth: isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : isLandscape ? 1380 : 940,
                paddingBlock: isLandscape ? 42 : 84,
                paddingInline: isLandscape ? 28 : 26,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: isLandscape ? 24 : 34,
                overflow: "visible",
              }}
            >
              {/* Top antique-gold framing rule */}
              <div
                aria-hidden
                style={{
                  width: isLandscape ? "34%" : "58%",
                  height: 2,
                  background: `linear-gradient(90deg, transparent, ${ATHAR_MOTION_PALETTE.goldLight}, transparent)`,
                  opacity: 0.72,
                }}
              />

              <div
                dir="rtl"
                lang="ar"
                style={{
                  width: "100%",
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "center",
                  alignItems: "baseline",
                  gap: isLandscape ? "16px 24px" : "20px 26px",
                  textAlign: "center",
                  overflow: "visible",
                }}
              >
                {scheduledWords.map((sw, idx) => {
                  const elapsed = frame - sw.startFrame;
                  const verticalBaseSize = scheduledWords.length > 10 ? 88 : 92;
                  const verticalAccentSize = scheduledWords.length > 10 ? 98 : 108;
                  if (idx > 0 && elapsed < -1) {
                    return (
                      <span
                        key={`${idx}-${sw.word}`}
                        style={{
                          ...ARABIC_SAFE_TEXT_STYLE,
                          fontFamily: ATHAR_MOTION_FONTS.display,
                          fontSize: isLandscape ? 72 : verticalBaseSize,
                          fontWeight: 800,
                          lineHeight: isLandscape ? 1.38 : 1.32,
                          opacity: 0,
                          display: "inline-block",
                        }}
                      >
                        {renderMotionBidiText(sw.word)}
                      </span>
                    );
                  }
                  const wordSp = spring({
                    frame: Math.max(0, elapsed + (idx === 0 ? 4 : 0)),
                    fps: safeFps,
                    config: { damping: 14, stiffness: 235, mass: 0.65 },
                  });
                  const wordColor =
                    sw.tone === "red"
                      ? ATHAR_MOTION_PALETTE.red
                      : sw.tone === "gold"
                        ? ATHAR_MOTION_PALETTE.goldLight
                        : ATHAR_MOTION_PALETTE.ivory;
                  const shadow =
                    sw.tone === "red"
                      ? "0 8px 34px rgba(224, 79, 51, 0.52), 0 4px 18px rgba(10, 11, 13, 0.90)"
                      : sw.tone === "gold"
                        ? "0 8px 34px rgba(218, 184, 118, 0.50), 0 4px 18px rgba(10, 11, 13, 0.90)"
                        : "0 8px 30px rgba(10, 11, 13, 0.88), 0 0 22px rgba(218, 178, 104, 0.22)";
                  return (
                    <span
                      key={`${idx}-${sw.word}`}
                      style={{
                        ...ARABIC_SAFE_TEXT_STYLE,
                        display: "inline-block",
                        fontFamily: ATHAR_MOTION_FONTS.display,
                        fontSize: isLandscape
                          ? sw.tone === "ivory"
                            ? 72
                            : 80
                          : sw.tone === "ivory"
                            ? verticalBaseSize
                            : verticalAccentSize,
                        fontWeight: sw.tone === "ivory" ? 800 : 900,
                        lineHeight: isLandscape ? 1.38 : 1.32,
                        color: wordColor,
                        textShadow: shadow,
                        opacity: Math.min(1, wordSp * 1.4),
                        translate: `0px ${((1 - wordSp) * 28).toFixed(1)}px`,
                        scale: `${(0.9 + wordSp * 0.1).toFixed(4)}`,
                      }}
                    >
                      {renderMotionBidiText(sw.word)}
                    </span>
                  );
                })}
              </div>

              {/* Bottom antique-gold framing rule */}
              <div
                aria-hidden
                style={{
                  width: isLandscape ? "24%" : "44%",
                  height: 2,
                  background: `linear-gradient(90deg, transparent, ${ATHAR_MOTION_PALETTE.gold}, transparent)`,
                  opacity: 0.62,
                }}
              />
            </div>
          </AbsoluteFill>
        ) : null}

        {/* Exact music_drop_sec optical gold shockwave ring */}
        {afterDrop && shockRingAlpha > 0.01 ? (
          <AbsoluteFill
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
            }}
          >
            <div
              style={{
                width: isLandscape ? 520 : 440,
                height: isLandscape ? 520 : 440,
                borderRadius: "50%",
                border: `3px solid ${ATHAR_MOTION_PALETTE.goldLight}`,
                boxShadow: "0 0 48px rgba(201, 168, 106, 0.55), inset 0 0 36px rgba(201, 168, 106, 0.25)",
                scale: `${shockRingScale.toFixed(4)}`,
                opacity: shockRingAlpha,
              }}
            />
          </AbsoluteFill>
        ) : null}

        {/* Phase 2: Revealed Scene Overlay Content */}
        {afterDrop && revealChildren ? (
          <AbsoluteFill
            style={{
              opacity: Math.min(1, revealSpring * 1.25),
              scale: `${(0.96 + revealSpring * 0.04).toFixed(4)}`,
            }}
          >
            {revealChildren}
          </AbsoluteFill>
        ) : null}
      </LivingCanvas>
    </AbsoluteFill>
  );
};
