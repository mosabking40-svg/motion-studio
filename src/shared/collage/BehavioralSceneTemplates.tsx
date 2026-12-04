import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  ARABIC_FONT_FAMILIES,
  LiveWordHighlighter,
  WordPopCaptionStage,
  normalizeArabicToken,
  resolveSceneWordTimings,
} from "./ArabicKineticText";
import { EditorialBackdrop, TornParchmentLayer } from "./EditorialBackdrop";
import { BookCoverFrame, KraftPaperTape, PaperCutout } from "./PaperCutout";
import { PAPER_GRAIN_PNG_DATA_URI } from "./paperGrain";
import { ParallaxStage } from "./ParallaxStage";
import { SafeZoneBox } from "./SafeZoneBox";
import { useTheme } from "./ThemeContext";
import type { VideoSceneSpec, WordTiming } from "./types";

export interface BehavioralTemplateProps {
  slug: string;
  scene: VideoSceneSpec;
  sceneIndex: number;
  sceneStartFrame: number;
  sceneDurationFrames: number;
  sceneWords: WordTiming[];
  driftX?: number;
  driftY?: number;
  resolvedAssets: {
    heroCutout?: string;
    backdrop?: string;
    secondaryCutout?: string;
    heroMotif?: string;
    heroBottomFeather?: boolean;
    bookCoverPath?: string;
  };
  chapterNumber?: number;
  chapterTitle?: string;
}

const stripDiacritics = (text: string): string =>
  (text || "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const extractFirstNumber = (text: string): number | null => {
  const m = /\b(\d{1,5}(?:\.\d+)?)\b/.exec(text);
  if (!m) return null;
  const parsed = Number(m[1]);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * Template 1: `comparison` (Split-Screen Orienting Response)
 * Cleanly divides the frame into two contrasting halves (Side A vs. Side B)
 * with opposing cutouts/motifs, contrasting theme surfaces, and safe-zone Word-Pop captions.
 */
export const ComparisonScene: React.FC<BehavioralTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const theme = useTheme();

  const enterA = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 165, mass: 0.8 },
  });
  const enterB = spring({
    frame: Math.max(0, frame - Math.round(0.25 * fps)),
    fps,
    config: { damping: 14, stiffness: 165, mass: 0.8 },
  });
  const vsPop = spring({
    frame: Math.max(0, frame - Math.round(0.15 * fps)),
    fps,
    config: { damping: 11, stiffness: 220, mass: 0.7 },
  });

  const comp = scene.comparisonData;
  const sideALabel = stripDiacritics(comp?.sideALabel || scene.strikeWord || "الوهم الشائع");
  const sideAText = stripDiacritics(comp?.sideAText || (scene.steps?.[0] ?? ""));
  const sideBLabel = stripDiacritics(comp?.sideBLabel || scene.secondaryText || "الحقيقة الخفية");
  const sideBText = stripDiacritics(comp?.sideBText || (scene.steps?.[1] ?? ""));

  const sideASrc = comp?.sideAMediaPath || resolvedAssets.heroCutout;
  const sideBSrc = comp?.sideBMediaPath || resolvedAssets.secondaryCutout || resolvedAssets.heroCutout;
  const sideAMotif = comp?.sideAMotif || resolvedAssets.heroMotif || "watch";
  const sideBMotif = comp?.sideBMotif || "scale";

  const timeSec = frame / Math.max(1, fps);
  const floatA = Math.sin(timeSec * 2.0) * 5 * enterA;
  const floatB = Math.cos(timeSec * 2.0) * 5 * enterB;

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor={theme.spotlightPrimary}
          spotlightY="44%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={isLandscape ? 160 : 280}
            height={isLandscape ? 700 : 860}
            rotate="-1.8deg"
            opacity={0.09}
            accentColor={theme.gold}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: isLandscape ? "space-between" : "flex-start",
            paddingTop: isLandscape ? 12 : 80,
            paddingBottom: isLandscape ? 58 : 26,
            gap: isLandscape ? 18 : 20,
          }}
        >
          {/* Split-Screen Contrasting Halves */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              position: "relative",
              width: "100%",
              flex: isLandscape ? 1 : undefined,
              height: isLandscape ? undefined : 1020,
              display: "flex",
              flexDirection: isLandscape ? "row" : "column",
              alignItems: "stretch",
              justifyContent: "center",
              gap: isLandscape ? 24 : 22,
            }}
          >
            {/* Side A: Dark Charcoal / Crimson Contrast */}
            <div
              style={{
                flex: 1,
                position: "relative",
                backgroundColor: "rgba(18, 17, 15, 0.94)",
                border: `2.5px solid ${theme.crimson}`,
                borderRadius: 10,
                padding: isLandscape ? "24px 26px" : "20px 24px",
                boxShadow: "0 22px 48px rgba(0,0,0,0.72)",
                display: "flex",
                flexDirection: isLandscape ? "column" : "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 18,
                opacity: enterA,
                translate: isLandscape
                  ? `${((1 - enterA) * 50).toFixed(1)}px 0px`
                  : `0px ${((1 - enterA) * -32).toFixed(1)}px`,
              }}
            >
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: isLandscape ? "center" : "flex-start",
                  textAlign: isLandscape ? "center" : "right",
                  gap: 10,
                }}
              >
                <span
                  style={{
                    padding: "5px 16px",
                    borderRadius: 4,
                    backgroundColor: theme.crimson,
                    color: theme.parchment,
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: isLandscape ? 22 : 24,
                    fontWeight: 700,
                  }}
                >
                  ✕ {sideALabel}
                </span>
                {sideAText ? (
                  <div
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: isLandscape ? 32 : 34,
                      fontWeight: 700,
                      color: theme.parchment,
                      lineHeight: 1.42,
                    }}
                  >
                    {sideAText}
                  </div>
                ) : null}
              </div>

              <div
                style={{
                  translate: `0px ${floatA.toFixed(1)}px`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <PaperCutout
                  src={sideASrc}
                  motif={sideAMotif}
                  sceneDurationFrames={sceneDurationFrames}
                  showTape={false}
                  delayFrames={0}
                  rotation={-2}
                  maxWidth={isLandscape ? 290 : 240}
                  maxHeight={isLandscape ? 270 : 240}
                  shadowDepth="medium"
                />
              </div>
            </div>

            {/* Central Contrasting VS Badge */}
            <div
              dir="ltr"
              style={{
                position: "absolute",
                left: "50%",
                top: "50%",
                transform: `translate(-50%, -50%) scale(${vsPop.toFixed(3)})`,
                width: 64,
                height: 64,
                borderRadius: "50%",
                backgroundColor: theme.obsidian,
                border: `3px solid ${theme.gold}`,
                boxShadow: "0 10px 26px rgba(0,0,0,0.85)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: 22,
                fontWeight: 700,
                color: theme.gold,
                zIndex: 35,
                opacity: vsPop,
              }}
            >
              VS
            </div>

            {/* Side B: Warm Parchment / Theme Accent Contrast */}
            <div
              style={{
                flex: 1,
                position: "relative",
                backgroundColor: theme.parchment,
                backgroundImage:
                  "repeating-linear-gradient(0deg, rgba(20,20,20,0.05) 0px, rgba(20,20,20,0.05) 1px, transparent 1px, transparent 36px)",
                border: `3px solid ${theme.gold}`,
                borderRadius: 10,
                padding: isLandscape ? "24px 26px" : "20px 24px",
                boxShadow: `0 22px 48px rgba(0,0,0,0.72), 8px 8px 0px ${theme.gold}`,
                display: "flex",
                flexDirection: isLandscape ? "column" : "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 18,
                opacity: enterB,
                translate: isLandscape
                  ? `${((1 - enterB) * -50).toFixed(1)}px 0px`
                  : `0px ${((1 - enterB) * 32).toFixed(1)}px`,
              }}
            >
              <KraftPaperTape
                width={116}
                height={30}
                rotate={-7}
                delayFrames={6}
                style={{ top: -15, right: 24 }}
              />

              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: isLandscape ? "center" : "flex-start",
                  textAlign: isLandscape ? "center" : "right",
                  gap: 10,
                }}
              >
                <span
                  style={{
                    padding: "5px 16px",
                    borderRadius: 4,
                    backgroundColor: theme.ink,
                    color: theme.gold,
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: isLandscape ? 22 : 24,
                    fontWeight: 700,
                  }}
                >
                  ✓ {sideBLabel}
                </span>
                {sideBText ? (
                  <div
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: isLandscape ? 32 : 34,
                      fontWeight: 700,
                      color: theme.ink,
                      lineHeight: 1.42,
                    }}
                  >
                    {sideBText}
                  </div>
                ) : null}
              </div>

              <div
                style={{
                  translate: `0px ${floatB.toFixed(1)}px`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <PaperCutout
                  src={sideBSrc}
                  motif={sideBMotif}
                  sceneDurationFrames={sceneDurationFrames}
                  showTape={false}
                  delayFrames={6}
                  rotation={2}
                  maxWidth={isLandscape ? 290 : 240}
                  maxHeight={isLandscape ? 270 : 240}
                  shadowDepth="medium"
                />
              </div>
            </div>
          </div>

          {/* Captions */}
          {isLandscape ? (
            <div
              style={{
                width: "100%",
                padding: "12px 24px",
                borderRadius: 8,
                backgroundColor: "rgba(10, 10, 10, 0.78)",
                borderRight: `4px solid ${theme.gold}`,
              }}
            >
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={44}
                maxWidth={1640}
                surface="dark"
              />
            </div>
          ) : (
            <WordPopCaptionStage
              displayText={scene.displayText}
              sceneWords={sceneWords}
              wordTimings={scene.word_timings}
              sceneId={scene.id}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="body"
              fontSize={54}
            />
          )}
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Template 2: `stat_timeline` (Animated Counter / Historical Year)
 * Animates an oversized bold numeral metric or year (e.g., 1513 or 75%)
 * with kinetic count-up + contextual Documentary Cutout + optional timeline ticks.
 */
export const StatTimelineScene: React.FC<BehavioralTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const theme = useTheme();

  const stat = scene.statData;
  const ka = scene.kineticAccent;
  const targetVal =
    stat?.value ??
    ka?.to ??
    extractFirstNumber(scene.displayText) ??
    75;
  const startVal =
    stat?.from ??
    ka?.from ??
    (targetVal >= 1000 ? Math.max(0, targetVal - 80) : 0);
  const prefix = stat?.prefix ?? ka?.prefix ?? "";
  const suffix = stat?.suffix ?? ka?.suffix ?? (targetVal <= 100 && !stat?.isYear ? "%" : "");
  const unitLabel = stripDiacritics(
    stat?.unitLabel || stat?.subtitle || ka?.label || scene.secondaryText || "مؤشر الأثر",
  );
  const ticks =
    stat?.timelineTicks && stat.timelineTicks.length > 0
      ? stat.timelineTicks
      : ka?.ticks;

  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 155, mass: 0.85 },
  });

  const rollFrames = Math.max(22, Math.min(Math.round(sceneDurationFrames * 0.55), Math.round(1.9 * fps)));
  const rollProgress = interpolate(frame, [4, 4 + rollFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const currentNum = Math.round(startVal + (targetVal - startVal) * rollProgress);
  const settleScale =
    rollProgress >= 0.96
      ? 1 + Math.sin(Math.min(Math.PI, (frame - (4 + rollFrames)) * 0.35)) * 0.045
      : 1;

  const lineProgress = interpolate(
    frame,
    [10, Math.max(30, Math.round(sceneDurationFrames * 0.72))],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.quad) },
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor={theme.spotlightSecondary}
          spotlightY="38%"
          gridOpacity={0.08}
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={isLandscape ? 140 : 250}
            height={isLandscape ? 720 : 830}
            rotate="2.1deg"
            opacity={0.1}
            accentColor={theme.crimson}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "flex-start",
            paddingTop: isLandscape ? 18 : 80,
            paddingBottom: isLandscape ? 60 : 26,
          }}
        >
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              flex: isLandscape ? 1 : undefined,
              height: isLandscape ? undefined : 1030,
              display: "flex",
              flexDirection: isLandscape ? "row" : "column",
              alignItems: "center",
              justifyContent: "center",
              gap: isLandscape ? 48 : 28,
            }}
          >
            {/* Stat / Year Counter Card */}
            <div
              style={{
                flex: isLandscape ? 1 : undefined,
                width: isLandscape ? undefined : "100%",
                padding: isLandscape ? "36px 42px" : "28px 32px",
                backgroundColor: "rgba(15, 15, 14, 0.92)",
                border: `2.5px solid ${theme.gold}`,
                borderRight: `10px solid ${theme.crimson}`,
                borderRadius: 10,
                boxShadow: `0 26px 56px rgba(0,0,0,0.82), 10px 10px 0px ${theme.crimson}`,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 18,
                opacity: enter,
                translate: `0px ${((1 - enter) * 24).toFixed(1)}px`,
              }}
            >
              <div
                dir="ltr"
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 128 : 118,
                  fontWeight: 700,
                  color: theme.gold,
                  lineHeight: 1.0,
                  fontVariantNumeric: "tabular-nums",
                  textShadow: `0 8px 28px ${theme.activeWordGlow}`,
                  scale: `${settleScale.toFixed(4)}`,
                }}
              >
                {prefix}
                {currentNum}
                {suffix}
              </div>

              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: isLandscape ? 38 : 36,
                  fontWeight: 700,
                  color: theme.parchment,
                  textAlign: "center",
                  lineHeight: 1.38,
                }}
              >
                {unitLabel}
              </div>

              {/* Progress / Timeline Ticks */}
              {ticks && ticks.length > 0 ? (
                <div style={{ width: "100%", paddingTop: 8 }}>
                  <div
                    style={{
                      position: "relative",
                      height: 4,
                      backgroundColor: "rgba(255,255,255,0.16)",
                      borderRadius: 99,
                      marginBottom: 14,
                    }}
                  >
                    <div
                      style={{
                        width: `${(lineProgress * 100).toFixed(1)}%`,
                        height: "100%",
                        backgroundColor: theme.crimson,
                        borderRadius: 99,
                        marginLeft: "auto",
                      }}
                    />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    {ticks.map((tk, i) => {
                      const threshold = ticks.length > 1 ? i / (ticks.length - 1) : 0;
                      const active = lineProgress >= threshold - 0.04;
                      return (
                        <span
                          key={i}
                          style={{
                            fontFamily: ARABIC_FONT_FAMILIES.body,
                            fontSize: 21,
                            fontWeight: active ? 700 : 500,
                            color: active ? theme.gold : theme.muted,
                          }}
                        >
                          {stripDiacritics(tk)}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    width: "82%",
                    height: 6,
                    backgroundColor: "rgba(255,255,255,0.14)",
                    borderRadius: 99,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${(rollProgress * 100).toFixed(1)}%`,
                      height: "100%",
                      background: `linear-gradient(90deg, ${theme.crimson}, ${theme.gold})`,
                      borderRadius: 99,
                    }}
                  />
                </div>
              )}
            </div>

            {/* Contextual Cutout */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <PaperCutout
                src={resolvedAssets.heroCutout}
                motif={resolvedAssets.heroMotif || "hourglass"}
                sceneDurationFrames={sceneDurationFrames}
                delayFrames={3}
                rotation={-2}
                maxWidth={isLandscape ? 430 : 390}
                maxHeight={isLandscape ? 430 : 360}
                bottomFeather={resolvedAssets.heroBottomFeather}
                shadowDepth="high"
              />
            </div>
          </div>

          {isLandscape ? (
            <div
              style={{
                width: "100%",
                padding: "14px 24px",
                borderRadius: 8,
                backgroundColor: "rgba(10, 10, 10, 0.78)",
                borderRight: `4px solid ${theme.gold}`,
              }}
            >
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={44}
                maxWidth={1640}
                surface="dark"
              />
            </div>
          ) : (
            <WordPopCaptionStage
              displayText={scene.displayText}
              sceneWords={sceneWords}
              wordTimings={scene.word_timings}
              sceneId={scene.id}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="body"
              fontSize={54}
            />
          )}
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Template 3: `peak_quote` (Peak-End Full-Screen Spotlight Quote)
 * Darkens the backdrop with dramatic pulsing spotlight vignette and animates one pivotal sentence
 * in oversized bold Arabic typography with highlighted keywords.
 */
export const PeakQuoteScene: React.FC<BehavioralTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const theme = useTheme();

  const enter = spring({
    frame,
    fps,
    config: { damping: 15, stiffness: 145, mass: 0.9 },
  });
  const timeSec = frame / Math.max(1, fps);
  const vignettePulse = 0.28 + Math.sin(timeSec * 2.2) * 0.06;
  const subtleZoom = interpolate(frame, [0, Math.max(24, sceneDurationFrames)], [0.96, 1.03], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const quoteSource = stripDiacritics(scene.quoteText || scene.displayText);
  const displayClean = stripDiacritics(scene.displayText);
  const quoteMatchesDisplay =
    normalizeArabicToken(quoteSource) === normalizeArabicToken(displayClean) || !scene.quoteText;

  const highlightSet = useMemo(() => {
    const kws = [...(scene.highlightWords || []), ...(scene.highlightPhrase ? scene.highlightPhrase.split(/\s+/) : [])];
    return new Set(kws.map(normalizeArabicToken).filter(Boolean));
  }, [scene.highlightWords, scene.highlightPhrase]);

  const quoteWords = useMemo(() => quoteSource.split(/\s+/).filter(Boolean), [quoteSource]);
  const liveWordTimings = useMemo(
    () =>
      resolveSceneWordTimings(
        sceneWords,
        scene.word_timings,
        scene.id,
        sceneStartFrame,
        fps,
      ),
    [sceneWords, scene.word_timings, scene.id, sceneStartFrame, fps],
  );
  const globalFrame = sceneStartFrame + frame;
  const quoteFontSize =
    quoteWords.length > 14
      ? isLandscape
        ? 78
        : 80
      : isLandscape
        ? 92
        : 98;

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={4}
      background={
        <AbsoluteFill style={{ backgroundColor: theme.obsidian }}>
          {resolvedAssets.heroCutout || resolvedAssets.backdrop ? (
            <PaperCutout
              src={resolvedAssets.backdrop || resolvedAssets.heroCutout}
              sceneDurationFrames={sceneDurationFrames}
              showTape={false}
              shadowDepth="low"
              style={{ width: "100%", height: "100%", opacity: 0.22 }}
              imgStyle={{ objectFit: "cover", filter: "grayscale(1) contrast(1.25)" }}
            />
          ) : null}
          {/* Faint Archival Paper/Grain Texture Overlay */}
          <AbsoluteFill
            style={{
              backgroundImage: PAPER_GRAIN_PNG_DATA_URI,
              backgroundRepeat: "repeat",
              backgroundSize: "196px 196px",
              opacity: 0.14,
              mixBlendMode: "overlay",
              pointerEvents: "none",
            }}
          />
          {/* Rich Spotlight Vignette + Subtle Crimson/Gold Radial Depth */}
          <AbsoluteFill
            style={{
              background: [
                `radial-gradient(circle at 50% 44%, ${theme.spotlightPrimary.replace(/[\d.]+\)$/, `${vignettePulse.toFixed(2)})`)} 0%, rgba(12,11,10,0.82) 56%, rgba(4,4,4,0.97) 100%)`,
                "radial-gradient(circle at 50% 42%, rgba(201,154,46,0.10) 0%, transparent 52%)",
              ].join(", "),
            }}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "center",
            paddingTop: isLandscape ? 32 : 80,
            paddingBottom: isLandscape ? 64 : 210,
          }}
        >
          <div
            dir="rtl"
            lang="ar"
            style={{
              maxWidth: isLandscape ? "88%" : "88%",
              width: "100%",
              padding: isLandscape ? "44px 48px" : "36px 24px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              gap: 28,
              scale: `${subtleZoom.toFixed(4)}`,
              opacity: Math.min(1, enter * 1.45),
              translate: `0px ${((1 - enter) * 24).toFixed(1)}px`,
            }}
          >
            {/* Ornamental Eyebrow */}
            <div style={{ display: "inline-flex", alignItems: "center", gap: 14 }}>
              <span style={{ width: 56, height: 2.5, backgroundColor: theme.gold, opacity: 0.85 }} />
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 25 : 27,
                  fontWeight: 800,
                  color: theme.gold,
                }}
              >
                {stripDiacritics(scene.stampText || scene.dossierTag || "لحظة الحقيقة")}
              </span>
              <span style={{ width: 56, height: 2.5, backgroundColor: theme.gold, opacity: 0.85 }} />
            </div>

            {/* Oversized Commanding Arabic Peak Quote (1.5x–1.7x scale, tight lineHeight 1.30, crimson/gold glow on punchline) */}
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: quoteFontSize,
                fontWeight: 700,
                lineHeight: 1.3,
                color: theme.parchment,
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "center",
                gap: "12px 20px",
                textShadow: "0 10px 36px rgba(0,0,0,0.95)",
              }}
            >
              {quoteWords.map((w, idx) => {
                const timingHit = quoteMatchesDisplay ? liveWordTimings[idx] : undefined;
                const isActiveSpoken = Boolean(
                  timingHit && globalFrame >= timingHit.startFrame && globalFrame < timingHit.endFrame,
                );
                const wordDelay = timingHit
                  ? Math.max(0, timingHit.startFrame - sceneStartFrame)
                  : Math.round(idx * Math.max(1.5, (sceneDurationFrames * 0.35) / Math.max(1, quoteWords.length)));
                const wordSpring = spring({
                  frame: Math.max(0, frame - wordDelay),
                  fps,
                  config: { damping: 14, stiffness: 205 },
                });
                const norm = normalizeArabicToken(w);
                const isExplicitKw = highlightSet.has(norm);
                const isPunchTail =
                  highlightSet.size === 0 && quoteWords.length >= 4 && idx >= quoteWords.length - 2;
                const isAccented = isExplicitKw || isPunchTail || isActiveSpoken;

                return (
                  <span
                    key={idx}
                    style={{
                      display: "inline-block",
                      color: isActiveSpoken
                        ? "#FFFFFF"
                        : isExplicitKw || isPunchTail
                          ? theme.activeWordDark
                          : theme.parchment,
                      borderBottom:
                        isExplicitKw || isPunchTail ? `5px solid ${theme.crimson}` : undefined,
                      paddingBottom: isExplicitKw || isPunchTail ? 4 : 0,
                      textShadow: isAccented
                        ? `0 0 26px ${theme.crimson}88, 0 8px 28px rgba(0,0,0,0.95)`
                        : "0 10px 34px rgba(0,0,0,0.95)",
                      opacity: quoteMatchesDisplay ? Math.max(0.28, wordSpring) : wordSpring,
                      scale: `${(0.94 + wordSpring * (isActiveSpoken ? 0.12 : isAccented ? 0.09 : 0.06)).toFixed(3)}`,
                    }}
                  >
                    {w}
                  </span>
                );
              })}
            </div>

            {scene.authorName ? (
              <div
                style={{
                  padding: "8px 26px",
                  borderRadius: 999,
                  backgroundColor: "rgba(255,255,255,0.06)",
                  border: `1.5px solid ${theme.gold}`,
                  fontFamily: ARABIC_FONT_FAMILIES.accent,
                  fontSize: isLandscape ? 30 : 32,
                  fontWeight: 700,
                  color: theme.gold,
                }}
              >
                — {stripDiacritics(scene.authorName)}
              </div>
            ) : null}
          </div>

          {!quoteMatchesDisplay ? (
            isLandscape ? (
              <div
                style={{
                  position: "absolute",
                  bottom: 20,
                  left: 40,
                  right: 40,
                  padding: "12px 24px",
                  borderRadius: 8,
                  backgroundColor: "rgba(10, 10, 10, 0.8)",
                  borderRight: `4px solid ${theme.gold}`,
                }}
              >
                <LiveWordHighlighter
                  displayText={scene.displayText}
                  sceneWords={sceneWords}
                  wordTimings={scene.word_timings}
                  sceneId={scene.id}
                  sceneStartFrame={sceneStartFrame}
                  sceneDurationFrames={sceneDurationFrames}
                  highlightWords={scene.highlightWords}
                  fontRole="body"
                  fontSize={42}
                  maxWidth={1500}
                  surface="dark"
                />
              </div>
            ) : (
            <WordPopCaptionStage
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={52}
              />
            )
          ) : null}
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Template 4 (`pause_dossier` Pause-Bait Classified Sheet):
 * Engineered to trigger Pause & Rewind behavior: renders 4-5 rapid numbered Arabic micro-clues
 * + a high-contrast crimson handwritten margin note while narration reads only 1-2 aloud.
 */
export const PauseDossierScene: React.FC<BehavioralTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const theme = useTheme();

  const cardEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 195, mass: 0.78 },
  });

  const stampFrame = Math.max(0, frame - Math.round(0.12 * fps));
  const stampPop = spring({
    frame: stampFrame,
    fps,
    config: { damping: 11, stiffness: 260, mass: 0.65 },
  });

  const rawItems =
    scene.dossier_items && scene.dossier_items.length > 0
      ? scene.dossier_items
      : scene.steps && scene.steps.length > 0
        ? scene.steps
        : [
            stripDiacritics(scene.hookHeadline || scene.secondaryText || "العلامة الأولى في لغة الجسد"),
            "التناقض الصامت بين النبرة والفعل",
            "اختبار ردة فعلك في اللحظة الحرجة",
            "إخفاء النية الحقيقية خلف اللطف الزائد",
          ];
  const clues = rawItems.slice(0, 4).map((item) => stripDiacritics(item)).filter(Boolean);
  const rawHookTitle = stripDiacritics(scene.hookHeadline || scene.secondaryText || "")
    .replace(/(?:—|-)?\s*أوقف\s+الشاشة(?:\s+للقراءة)?/g, "")
    .trim();
  const sheetTitle = rawHookTitle || `ملف سري • ${clues.length} علامات`;
  const rawStamp = stripDiacritics(scene.stampText || scene.dossierTag || "")
    .replace(/(?:—|-)?\s*إيقاف\s+مؤقت/g, "")
    .trim();
  const stampLabel = rawStamp || "ملف سري • مصنّف";
  const marginNote = stripDiacritics(
    scene.margin_note || "ملاحظة هامشية: النقطة الرابعة وحدها تكشف 90% من المتلاعبين.",
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.2 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor={theme.spotlightPrimary}
          spotlightY="38%"
          gridOpacity={0.055}
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={isLandscape ? 110 : 230}
            height={isLandscape ? 780 : 1040}
            rotate="-1.2deg"
            opacity={0.08}
            accentColor={theme.crimson}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: isLandscape ? "space-between" : "flex-start",
            paddingTop: isLandscape ? 18 : 80,
            paddingBottom: isLandscape ? 58 : 26,
            gap: isLandscape ? 16 : 14,
          }}
        >
          {/* Classified Archival Dossier Sheet */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              position: "relative",
              width: "100%",
              maxWidth: isLandscape ? 1420 : 840,
              backgroundColor: "rgba(243, 239, 230, 0.96)",
              border: `3px solid ${theme.ink}`,
              borderRight: `12px solid ${theme.crimson}`,
              borderRadius: 10,
              padding: isLandscape ? "24px 30px" : "24px 24px 32px",
              boxShadow: "0 28px 66px rgba(0,0,0,0.86)",
              display: "flex",
              flexDirection: "column",
              gap: isLandscape ? 12 : 14,
              opacity: Math.min(1, cardEnter * 1.4),
              translate: `0px ${((1 - cardEnter) * 28).toFixed(1)}px`,
            }}
          >
            <KraftPaperTape
              width={126}
              height={32}
              rotate={-12}
              delayFrames={1}
              style={{ top: -15, right: 26 }}
            />

            {/* Header Row: Title + Red Classified Stamp */}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                borderBottom: `2px solid rgba(20,19,17,0.16)`,
                paddingBottom: 10,
              }}
            >
              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: isLandscape ? 36 : 38,
                  fontWeight: 800,
                  color: theme.ink,
                  lineHeight: 1.28,
                }}
              >
                {sheetTitle}
              </div>

              <div
                style={{
                  padding: "6px 14px",
                  borderRadius: 4,
                  border: `3px solid ${theme.crimson}`,
                  color: theme.crimson,
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 20 : 21,
                  fontWeight: 800,
                  backgroundColor: "rgba(185, 28, 28, 0.08)",
                  rotate: "-4deg",
                  scale: `${(1.38 - stampPop * 0.38).toFixed(3)}`,
                  opacity: stampPop,
                  flexShrink: 0,
                }}
              >
                {stampLabel}
              </div>
            </div>

            {/* 4 Rapid Micro-Clues Grid (Brisk stagger & tight spacing) */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: isLandscape ? "repeat(2, minmax(0, 1fr))" : "1fr",
                gap: isLandscape ? 8 : 7,
              }}
            >
              {clues.map((clue, idx) => {
                const itemDelay = Math.round(idx * Math.max(1.2, fps * 0.045));
                const itemSpring = spring({
                  frame: Math.max(0, frame - itemDelay),
                  fps,
                  config: { damping: 14, stiffness: 280, mass: 0.62 },
                });
                return (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: isLandscape ? "8px 13px" : "8px 13px",
                      borderRadius: 8,
                      backgroundColor: idx === clues.length - 1 ? "rgba(185, 28, 28, 0.1)" : "rgba(20, 19, 17, 0.06)",
                      borderRight: `4px solid ${idx === clues.length - 1 ? theme.crimson : theme.gold}`,
                      opacity: itemSpring,
                      translate: `${((1 - itemSpring) * 18).toFixed(1)}px 0px`,
                    }}
                  >
                    <span
                      dir="ltr"
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: "50%",
                        backgroundColor: idx === clues.length - 1 ? theme.crimson : theme.ink,
                        color: theme.parchment,
                        fontFamily: ARABIC_FONT_FAMILIES.body,
                        fontSize: 17,
                        fontWeight: 800,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span
                      style={{
                        fontFamily: ARABIC_FONT_FAMILIES.body,
                        fontSize: isLandscape ? 23 : 25,
                        fontWeight: 700,
                        color: theme.ink,
                        lineHeight: 1.35,
                      }}
                    >
                      {clue}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Bold Crimson Stamped Margin Note */}
            {marginNote ? (
              <div
                style={{
                  alignSelf: "flex-end",
                  marginTop: 4,
                  padding: "8px 16px",
                  borderRadius: 6,
                  backgroundColor: theme.crimson,
                  color: "#FFFFFF",
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 21 : 22,
                  fontWeight: 800,
                  rotate: "-1.5deg",
                  boxShadow: "0 8px 20px rgba(185,28,28,0.38)",
                }}
              >
                ✍️ {marginNote}
              </div>
            ) : null}
          </div>

          {!isLandscape && (resolvedAssets.heroCutout || resolvedAssets.bookCoverPath) ? (
            <div style={{ marginTop: 4 }}>
              {resolvedAssets.bookCoverPath && !resolvedAssets.heroCutout ? (
                <BookCoverFrame
                  bookCoverSrc={resolvedAssets.bookCoverPath}
                  width={160}
                  height={240}
                  delayFrames={1}
                  tiltDeg={-6}
                />
              ) : (
                <PaperCutout
                  src={resolvedAssets.heroCutout}
                  motif={resolvedAssets.heroMotif || "eye"}
                  sceneDurationFrames={sceneDurationFrames}
                  showTape
                  delayFrames={2}
                  rotation={-1.5}
                  maxWidth={270}
                  maxHeight={220}
                  shadowDepth="medium"
                />
              )}
            </div>
          ) : null}

          {isLandscape ? (
            <div
              style={{
                width: "100%",
                padding: "10px 24px",
                borderRadius: 8,
                backgroundColor: "rgba(10, 10, 10, 0.84)",
                borderRight: `4px solid ${theme.gold}`,
              }}
            >
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={40}
                maxWidth={1500}
                surface="dark"
              />
            </div>
          ) : (
            <WordPopCaptionStage
              displayText={scene.displayText}
              sceneWords={sceneWords}
              wordTimings={scene.word_timings}
              sceneId={scene.id}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="body"
              fontSize={52}
            />
          )}
        </SafeZoneBox>
      }
    />
  );
};
