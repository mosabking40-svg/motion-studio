import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import {
  ARABIC_FONT_FAMILIES,
  LiveWordHighlighter,
  findPhraseFrameSpan,
  normalizeArabicToken,
  useCaptionLayer,
} from "./ArabicKineticText";
import {
  ComparisonScene,
  PauseDossierScene,
  PeakQuoteScene,
  StatTimelineScene,
} from "./BehavioralSceneTemplates";
import { InkStampBadge } from "./BookDocumentaryScenes";
import {
  AnimatedChartBeat,
  DecisionFlowBeat,
  KeywordCalloutOverlay,
  MapRouteBeat,
  RapidCounterBeat,
  useActiveVisualBeat,
} from "./DocumentaryVisualKit";
import { KineticAccent } from "./KineticAccent";
import { BookCoverFrame, PaperCutout } from "./PaperCutout";
import { ParallaxStage } from "./ParallaxStage";
import { BrushStrokeHighlight, InkUnderline } from "./RedInkMarks";
import { SafeImg } from "./SafeImg";
import { SafeZoneBox } from "./SafeZoneBox";
import {
  EditorialBackdrop,
  TornParchmentLayer,
  TrackARetentionSceneView,
  resolveHeroCutoutAnnotation,
  shouldUseRetentionEngine,
} from "./SceneArchetypes";
import { useMicroPulse } from "./timingUtils";
import { useChannelHandle, useTheme } from "./ThemeContext";
import type { SceneTemplateProps } from "./SceneArchetypes";

export interface YoutubeWidescreenSceneProps extends SceneTemplateProps {
  chapterNumber?: number;
  chapterTitle?: string;
  isChapterStart?: boolean;
}

const stripDiacritics = (text: string): string =>
  text
    .replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/(^|\s)تطبيق\s+العملي(?=\s|$)/g, "$1التطبيق العملي")
    .replace(/\s+(?:عام|في|منذ|حتى)\s*$/g, "")
    .trim();

const ensureArabicDisplayText = (raw?: string, fallback = ""): string => {
  const cleaned = stripDiacritics(raw || "");
  if (!cleaned) return fallback;
  if (!/[\u0600-\u06FF]/.test(cleaned)) return fallback;
  if (/\b(archival|engraving|vintage|hardcover|book cover|prompt|fallback|placeholder)\b/i.test(cleaned)) {
    return fallback;
  }
  return cleaned;
};

const renderQuoteWithHighlight = (
  quoteText: string,
  highlightPhrase: string | undefined,
  sweepProgress: number,
  crimsonColor: string,
  inkColor: string,
): React.ReactNode => {
  const cleanQuote = quoteText.trim();
  if (!highlightPhrase) return cleanQuote;

  const words = cleanQuote.split(/\s+/).filter(Boolean);
  const targetTokens = highlightPhrase
    .trim()
    .split(/\s+/)
    .map(normalizeArabicToken)
    .filter(Boolean);
  if (targetTokens.length === 0 || words.length === 0) return cleanQuote;

  const norms = words.map(normalizeArabicToken);
  let matchStart = -1;
  for (let i = norms.length - targetTokens.length; i >= 0; i--) {
    let ok = true;
    for (let k = 0; k < targetTokens.length; k++) {
      const a = norms[i + k];
      const b = targetTokens[k];
      if (!a || !b || (a !== b && !a.includes(b) && !b.includes(a))) {
        ok = false;
        break;
      }
    }
    if (ok) {
      matchStart = i;
      break;
    }
  }
  if (matchStart === -1) return cleanQuote;

  const prefix = words.slice(0, matchStart).join(" ");
  const matched = words.slice(matchStart, matchStart + targetTokens.length).join(" ");
  const suffix = words.slice(matchStart + targetTokens.length).join(" ");

  return (
    <>
      {prefix ? <span>{prefix} </span> : null}
      <span
        style={{
          position: "relative",
          display: "inline-block",
          padding: "2px 8px",
          marginInline: 2,
          borderBottom: `3px solid ${crimsonColor}`,
          background: `linear-gradient(95deg, rgba(220,38,38,${(0.36 * sweepProgress).toFixed(2)}) 0%, rgba(212,175,55,${(0.32 * sweepProgress).toFixed(2)}) 100%)`,
          borderRadius: 4,
          color: sweepProgress > 0.35 ? "#FDE68A" : inkColor,
        }}
      >
        {matched}
      </span>
      {suffix ? <span> {suffix}</span> : null}
    </>
  );
};

/**
 * 16:9 YouTube documentary widescreen split-layout with editorial chapter dividers.
 * Right side: Chapter header, quote/dossier/steps card, kinetic accents, and live RTL word sync.
 * Center: Matte-gold & crimson archival chapter spine divider.
 * Left side: Taped archival collage pedestal with hero/secondary cutouts and dry-ink annotations.
 */
export const YoutubeWidescreenScene: React.FC<YoutubeWidescreenSceneProps> = (props) => {
  if (shouldUseRetentionEngine(props.scene)) {
    return <TrackARetentionSceneView {...props} viewportMode="16:9" />;
  }
  const rawTemplate = (props.scene.template || "").trim().toLowerCase();
  const archetype = props.scene.archetype ?? props.scene.type ?? "HookImpactScene";
  if (rawTemplate === "comparison" || archetype === "comparison") {
    return <ComparisonScene {...props} />;
  }
  if (rawTemplate === "stat_timeline" || archetype === "stat_timeline") {
    return <StatTimelineScene {...props} />;
  }
  if (rawTemplate === "peak_quote" || archetype === "peak_quote") {
    return <PeakQuoteScene {...props} />;
  }
  if (rawTemplate === "pause_dossier" || archetype === "pause_dossier") {
    return <PauseDossierScene {...props} />;
  }
  return <YoutubeStandardWidescreenScene {...props} />;
};

const YoutubeStandardWidescreenScene: React.FC<YoutubeWidescreenSceneProps> = ({
  scene,
  sceneIndex,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
  chapterNumber,
  chapterTitle,
  isChapterStart = false,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = useTheme();
  const dynamicChannelHandle = useChannelHandle();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const { activeBeat, beatLocalFrame, beatDurationFrames } = useActiveVisualBeat(
    scene,
    sceneWords,
    sceneStartFrame,
    sceneDurationFrames,
  );
  const microPulse = useMicroPulse(sceneDurationFrames, sceneIndex + 1);
  const { channelName } = BRAND_CONFIG;
  const archetype = scene.archetype ?? scene.type ?? "HookImpactScene";

  const isOutro =
    archetype === "signature-outro" ||
    archetype === "SignatureOutroScene";
  const isHook =
    sceneIndex === 0 ||
    archetype === "hook-card" ||
    archetype === "HookCardScene" ||
    archetype === "HookImpactScene";

  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 155, mass: 0.85 },
  });

  const heroAnnotation = resolveHeroCutoutAnnotation(
    scene,
    sceneDurationFrames,
    fps,
    archetype === "RealityTensionScene"
      ? {
          type: "cross-out",
          color: palette.crimson,
          strokeWidth: 7,
          insetPct: 10,
          seed: 93,
        }
      : archetype === "HookImpactScene" || archetype === "hook-card"
        ? {
            type: "circle",
            color: palette.crimson,
            strokeWidth: 7,
            insetPct: 11,
            seed: 71,
          }
        : undefined,
    0.28,
  );

  const highlightSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        scene.highlightPhrase || scene.strikeWord,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.52,
        undefined,
        fps,
      ),
    [scene.highlightPhrase, scene.strikeWord, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const sweepLocalStart = Math.max(Math.round(0.26 * fps), highlightSpan.startFrame - sceneStartFrame);
  const sweepProgress = interpolate(
    frame,
    [sweepLocalStart, sweepLocalStart + Math.max(10, Math.round(0.45 * fps))],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );

  // Special widescreen cinema outro
  if (isOutro) {
    const stampSettleStart = Math.max(Math.round(0.2 * fps), Math.round(sceneDurationFrames * 0.18));
    const stampEnter = spring({
      frame: Math.max(0, frame - stampSettleStart),
      fps,
      config: { damping: 13, stiffness: 195, mass: 0.78 },
    });
    const statementText = scene.quoteText || scene.displayText;

    return (
      <ParallaxStage
        driftX={driftX}
        driftY={driftY}
        sceneDurationFrames={sceneDurationFrames}
        backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
        background={
          <EditorialBackdrop
            src={resolvedAssets.backdrop}
            spotlightColor="rgba(201, 154, 46, 0.18)"
            spotlightY="44%"
            gridOpacity={0.05}
          />
        }
        midground={
          <AbsoluteFill style={{ pointerEvents: "none" }}>
            <TornParchmentLayer
              top={190}
              height={430}
              rotate="-1.2deg"
              opacity={0.07}
              accentColor={palette.gold}
            />
          </AbsoluteFill>
        }
        foreground={
          <SafeZoneBox style={{ justifyContent: "space-evenly", paddingTop: 28, paddingBottom: 24 }}>
            <div
              dir="rtl"
              lang="ar"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 16,
                opacity: enter,
              }}
            >
              <span style={{ width: 64, height: 2, backgroundColor: palette.gold, opacity: 0.75 }} />
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 30,
                  fontWeight: 700,
                  color: palette.gold,
                }}
              >
                {scene.stampText || "خلاصة الأثر"}
              </span>
              <span style={{ width: 64, height: 2, backgroundColor: palette.gold, opacity: 0.75 }} />
            </div>

            <div
              dir="rtl"
              lang="ar"
              style={{
                maxWidth: 1320,
                padding: "32px 48px",
                backgroundColor: "rgba(20, 19, 17, 0.88)",
                border: "1.5px solid rgba(201, 154, 46, 0.42)",
                borderTop: `4px solid ${palette.crimson}`,
                borderRadius: 8,
                boxShadow: "0 24px 60px rgba(0,0,0,0.75)",
                opacity: Math.min(1, enter * 1.35),
                translate: `0px ${((1 - enter) * 20).toFixed(1)}px`,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 24,
              }}
            >
              <LiveWordHighlighter
                displayText={statementText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="display"
                fontSize={58}
                maxWidth={1220}
                surface="dark"
              />
            </div>

            <div
              dir="rtl"
              lang="ar"
              style={{
                display: "inline-flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
                padding: "18px 54px 20px",
                backgroundColor: "rgba(24, 22, 19, 0.96)",
                border: "2px solid rgba(201, 154, 46, 0.82)",
                borderTop: `4px solid ${palette.crimson}`,
                borderRadius: 8,
                boxShadow: "0 20px 52px rgba(0,0,0,0.85)",
                opacity: Math.min(1, stampEnter * 1.45),
                scale: `${(0.88 + stampEnter * 0.12).toFixed(4)}`,
              }}
            >
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.accent,
                  fontSize: 54,
                  fontWeight: 700,
                  color: palette.parchment,
                  lineHeight: 1.2,
                }}
              >
                {channelName || "أَثَر"}
              </span>
              <span
                dir="ltr"
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 20,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  color: palette.gold,
                }}
              >
                {dynamicChannelHandle || BRAND_CONFIG.channelHandle}
              </span>
            </div>
          </SafeZoneBox>
        }
      />
    );
  }

  const displayWordLen = scene.displayText.trim().length;
  const captionFontSize = displayWordLen > 120 ? 44 : displayWordLen > 80 ? 49 : 54;

  const spotlightColor =
    scene.emotion === "tension" || scene.emotion === "hook"
      ? "rgba(185, 28, 28, 0.18)"
      : "rgba(201, 154, 46, 0.18)";

  const fullBleedSrc =
    resolvedAssets.heroCutout ||
    resolvedAssets.backdrop ||
    resolvedAssets.secondaryCutout;
  const fullBleedScale = interpolate(
    frame,
    [0, Math.max(1, sceneDurationFrames)],
    [1.0, 1.08],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const hasInteractiveBeat =
    Boolean(activeBeat && (
      activeBeat.module === "animated_chart" ||
      activeBeat.module === "rapid_counter" ||
      activeBeat.module === "map_route" ||
      activeBeat.module === "decision_flow"
    )) ||
    archetype === "book-card" ||
    archetype === "BookCardScene";

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={0}
      background={
        fullBleedSrc ? (
          <AbsoluteFill style={{ backgroundColor: "#0A0B0D", overflow: "hidden" }}>
            <SafeImg
              src={fullBleedSrc}
              alt={stripDiacritics(scene.hookHeadline || scene.displayText || "scene")}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                transform: `scale(${fullBleedScale.toFixed(4)})`,
                transformOrigin: "center center",
                filter: "contrast(1.06) brightness(0.92)",
              }}
            />
            <AbsoluteFill
              style={{
                background:
                  "linear-gradient(90deg, rgba(10,11,13,0.34) 0%, rgba(10,11,13,0.68) 46%, rgba(10,11,13,0.88) 74%, rgba(10,11,13,0.94) 100%)",
              }}
            />
          </AbsoluteFill>
        ) : (
          <EditorialBackdrop
            src={resolvedAssets.backdrop}
            spotlightColor={spotlightColor}
            spotlightY="46%"
          />
        )
      }
      foreground={
        <SafeZoneBox style={{ justifyContent: "center", gap: 18 }}>
          {/* 16:9 Widescreen 55/45 Split-Layout Body (100% Full-Bleed, Zero Top/Bottom Bars) */}
          <div
            dir="rtl"
            style={{
              width: "100%",
              flex: 1,
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 32,
              minHeight: 0,
            }}
          >
            {/* RIGHT COLUMN (54%): Editorial Context, Cards, Accents & Live Synced Narration */}
            <div
              style={{
                width: "54%",
                height: "100%",
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                alignItems: "stretch",
                gap: 22,
                paddingLeft: 8,
              }}
            >
              {/* Hook / Twist / Quote / Book / Blueprint Rich Card */}
              {scene.hookHeadline ? (
                <div
                  style={{
                    padding: "18px 26px",
                    backgroundColor: "rgba(10, 10, 10, 0.92)",
                    border: `2px solid rgba(201, 154, 46, 0.58)`,
                    borderRight: `8px solid ${palette.crimson}`,
                    borderRadius: 6,
                    boxShadow: "0 16px 34px rgba(0,0,0,0.65)",
                    opacity: enter,
                    translate: `0px ${((1 - enter) * 14).toFixed(1)}px`,
                  }}
                >
                  <div
                    style={{
                      position: "relative",
                      display: "inline-block",
                      padding: "6px 26px",
                      overflow: "visible",
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: isHook ? 46 : 40,
                      fontWeight: 700,
                      color: isHook ? "#FFFFFF" : palette.gold,
                      lineHeight: 1.44,
                    }}
                  >
                    {isHook ? (
                      <BrushStrokeHighlight
                        triggerFrame={Math.max(2, Math.round(0.065 * fps))}
                        color={palette.crimson}
                      />
                    ) : null}
                    <span style={{ position: "relative", zIndex: 2 }}>
                      {stripDiacritics(scene.hookHeadline)}
                    </span>
                  </div>
                </div>
              ) : null}

              {scene.quoteText || scene.bookTitle ? (
                <div
                  style={{
                    padding: "22px 26px",
                    backgroundColor: "rgba(15, 14, 13, 0.95)",
                    backgroundImage: [
                      "radial-gradient(circle at 20% 18%, rgba(212, 175, 55, 0.14) 0%, rgba(15, 14, 13, 0) 62%)",
                      "repeating-linear-gradient(0deg, rgba(243,239,230,0.035) 0px, rgba(243,239,230,0.035) 1px, transparent 1px, transparent 36px)",
                    ].join(", "),
                    borderRadius: 10,
                    border: `1.5px solid rgba(212, 175, 55, 0.44)`,
                    borderRight: `6px solid ${palette.crimson}`,
                    boxShadow: `0 22px 46px rgba(0,0,0,0.78), 0 0 28px rgba(220, 38, 38, 0.14)`,
                    opacity: enter,
                    transform: `translate3d(0px, ${((1 - enter) * 16).toFixed(1)}px, 0px) scale(${microPulse.scale.toFixed(4)})`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  {ensureArabicDisplayText(scene.bookTitle) ? (
                    <div
                      style={{
                        position: "relative",
                        display: "inline-block",
                        alignSelf: "flex-start",
                        padding: "4px 16px 8px",
                        borderRadius: 4,
                        background:
                          "linear-gradient(95deg, rgba(220,38,38,0.28) 0%, rgba(212,175,55,0.34) 55%, rgba(220,38,38,0.22) 100%)",
                        fontFamily: ARABIC_FONT_FAMILIES.display,
                        fontSize: 34,
                        fontWeight: 700,
                        color: "#FFFFFF",
                      }}
                    >
                      {ensureArabicDisplayText(scene.bookTitle)}
                      <InkUnderline
                        triggerSeconds={0.35}
                        color={palette.gold}
                        variant="single"
                        style={{ position: "absolute", left: 0, bottom: -4, height: 10 }}
                      />
                    </div>
                  ) : null}

                  {scene.quoteText ? (
                    <div
                      style={{
                        fontFamily: ARABIC_FONT_FAMILIES.display,
                        fontSize: 34,
                        fontWeight: 700,
                        color: palette.parchment,
                        lineHeight: 1.62,
                      }}
                    >
                      {renderQuoteWithHighlight(
                        scene.quoteText,
                        scene.highlightPhrase || scene.strikeWord,
                        sweepProgress,
                        palette.crimson,
                        palette.parchment,
                      )}
                    </div>
                  ) : null}

                  {ensureArabicDisplayText(scene.bookSubtitle || scene.secondaryText) ? (
                    <div
                      style={{
                        fontFamily: ARABIC_FONT_FAMILIES.body,
                        fontSize: 24,
                        fontWeight: 700,
                        color: palette.gold,
                      }}
                    >
                      {ensureArabicDisplayText(scene.bookSubtitle || scene.secondaryText)}
                    </div>
                  ) : null}
                </div>
              ) : scene.secondaryText && !scene.hookHeadline ? (
                <div
                  style={{
                    display: "inline-flex",
                    alignSelf: "flex-start",
                    alignItems: "center",
                    gap: 12,
                    padding: "8px 20px",
                    borderBottom: `2.5px solid ${palette.gold}`,
                    backgroundColor: "rgba(20, 19, 17, 0.78)",
                    color: palette.gold,
                    fontFamily: ARABIC_FONT_FAMILIES.accent,
                    fontSize: 30,
                    fontWeight: 700,
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      backgroundColor: palette.crimson,
                    }}
                  />
                  <span>{stripDiacritics(scene.secondaryText)}</span>
                </div>
              ) : null}

              {/* Practical Steps List (if present) */}
              {scene.steps && scene.steps.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {scene.steps.map((stepItem, sIdx) => {
                    const trig = Math.round((0.06 + sIdx * 0.24) * sceneDurationFrames);
                    const stepEnter = spring({
                      frame: Math.max(0, frame - trig),
                      fps,
                      config: { damping: 13, stiffness: 150 },
                    });
                    return (
                      <div
                        key={sIdx}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 14,
                          padding: "10px 18px",
                          backgroundColor: "rgba(16, 15, 13, 0.94)",
                          color: palette.parchment,
                          border: `1px solid rgba(212, 175, 55, 0.25)`,
                          borderRadius: 8,
                          borderRight: `6px solid ${sIdx === 2 ? palette.crimson : palette.gold}`,
                          opacity: stepEnter,
                          transform: `translate3d(${((1 - stepEnter) * 32).toFixed(1)}px, 0px, 0px)`,
                        }}
                      >
                        <span
                          style={{
                            minWidth: 34,
                            height: 34,
                            borderRadius: "50%",
                            backgroundColor: sIdx === 2 ? palette.crimson : "rgba(212, 175, 55, 0.22)",
                            border: `1px solid ${palette.gold}`,
                            color: palette.parchment,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontFamily: ARABIC_FONT_FAMILIES.body,
                            fontWeight: 700,
                            fontSize: 20,
                          }}
                        >
                          {sIdx + 1}
                        </span>
                        <span
                          style={{
                            fontFamily: ARABIC_FONT_FAMILIES.body,
                            fontSize: 26,
                            fontWeight: 700,
                            lineHeight: 1.38,
                          }}
                        >
                          {stripDiacritics(stepItem)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {/* Kinetic Data / Timeline / Badge Accent */}
              {scene.kineticAccent ? (
                <div style={{ alignSelf: "flex-start" }}>
                  <KineticAccent
                    spec={scene.kineticAccent}
                    sceneDurationFrames={sceneDurationFrames}
                    surface="dark"
                  />
                </div>
              ) : null}

              {/* Beat-Synced Keyword Callout Pill triggered when spoken cue matches */}
              {activeBeat && (activeBeat.callout_badge || activeBeat.badgeText) ? (
                <div style={{ alignSelf: "flex-start" }}>
                  <KeywordCalloutOverlay
                    badge={activeBeat.callout_badge || activeBeat.badgeText || ""}
                    keyword={activeBeat.keyword || activeBeat.triggerKeywords?.[0]}
                    color={activeBeat.highlight_color || (activeBeat.accentColor === "gold" ? "gold" : "crimson")}
                    localFrame={beatLocalFrame}
                  />
                </div>
              ) : null}

              {/* Matching Editorial Focus Line when fixed bottom-center documentary subtitles are active (zero duplicate karaoke text) */}
              {!suppressInSceneCaptions ? (
                <div
                  style={{
                    padding: "18px 24px",
                    backgroundColor: "rgba(12, 11, 10, 0.72)",
                    borderRight: `4px solid ${palette.gold}`,
                    borderRadius: 6,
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
                    fontRole={scene.emotion === "hook" || scene.emotion === "philosophy" ? "display" : "body"}
                    fontSize={captionFontSize}
                    subtitleVariant="documentary"
                    align="right"
                    maxWidth={840}
                    surface="dark"
                  />
                </div>
              ) : !scene.quoteText && !scene.bookTitle && !(scene.steps && scene.steps.length > 0) ? (
                <div
                  style={{
                    padding: "20px 26px",
                    backgroundColor: "rgba(18, 20, 23, 0.88)",
                    border: `1.5px solid rgba(201, 168, 106, 0.34)`,
                    borderRight: `5px solid ${palette.gold}`,
                    borderRadius: 10,
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: 34,
                    fontWeight: 700,
                    lineHeight: 1.56,
                    color: palette.parchment,
                  }}
                >
                  {stripDiacritics(scene.displayText)}
                </div>
              ) : null}
            </div>

            {/* CENTER ARCHIVAL CHAPTER DIVIDER SPINE */}
            <div
              style={{
                width: 24,
                height: "84%",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 14,
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  width: 2,
                  flex: 1,
                  background: `linear-gradient(to bottom, transparent, ${palette.gold})`,
                  opacity: 0.65,
                }}
              />
              <div
                style={{
                  width: 16,
                  height: 16,
                  backgroundColor: palette.crimson,
                  border: `2px solid ${palette.gold}`,
                  rotate: "45deg",
                  boxShadow: "0 0 14px rgba(201,154,46,0.45)",
                }}
              />
              <div
                style={{
                  width: 2,
                  flex: 1,
                  background: `linear-gradient(to bottom, ${palette.gold}, transparent)`,
                  opacity: 0.65,
                }}
              />
            </div>

            {/* LEFT COLUMN (44%): Clean Full-Bleed Visual Stage (or Interactive Beat / Book Card) */}
            <div
              style={{
                width: "44%",
                height: "100%",
                position: "relative",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 16,
              }}
            >
              {scene.stampText ? (
                <InkStampBadge
                  text={stripDiacritics(scene.stampText)}
                  triggerFrame={Math.min(Math.round(0.32 * fps), Math.round(sceneDurationFrames * 0.16))}
                  rotate={-6}
                  fontSize={28}
                  style={{ position: "absolute", top: 24, left: 24, zIndex: 30 }}
                />
              ) : null}

              {hasInteractiveBeat ? (
                <div
                  style={{
                    position: "relative",
                    width: "100%",
                    maxWidth: 680,
                    padding: "26px 28px",
                    backgroundColor: "rgba(12, 12, 14, 0.86)",
                    backdropFilter: "blur(8px)",
                    borderRadius: 12,
                    border: `1.5px solid rgba(212, 175, 55, 0.45)`,
                    boxShadow: "0 24px 60px rgba(0,0,0,0.78)",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 16,
                    opacity: Math.min(1, enter * 1.35),
                  }}
                >
                  {activeBeat && activeBeat.module === "animated_chart" ? (
                    <AnimatedChartBeat
                      title={activeBeat.title || activeBeat.headline}
                      subtitle={activeBeat.subtitle || activeBeat.sublabel}
                      points={activeBeat.chart_points || activeBeat.chartPoints}
                      accentColor={activeBeat.highlight_color || (activeBeat.accentColor === "gold" ? "gold" : "crimson")}
                      localFrame={beatLocalFrame}
                      durationFrames={beatDurationFrames}
                    />
                  ) : activeBeat && activeBeat.module === "rapid_counter" ? (
                    <RapidCounterBeat
                      title={activeBeat.title || activeBeat.headline}
                      fromValue={activeBeat.from_value ?? activeBeat.counterFrom}
                      toValue={activeBeat.to_value ?? activeBeat.counterTo}
                      valueLabel={activeBeat.value_label || activeBeat.sublabel}
                      currencyNote={activeBeat.currency_note}
                      localFrame={beatLocalFrame}
                      durationFrames={beatDurationFrames}
                    />
                  ) : activeBeat && activeBeat.module === "map_route" ? (
                    <MapRouteBeat
                      title={activeBeat.title || activeBeat.headline}
                      fromLocation={activeBeat.from_location || activeBeat.routeFrom}
                      toLocation={activeBeat.to_location || activeBeat.routeTo}
                      dateStamp={activeBeat.date_stamp || activeBeat.routeDate}
                      localFrame={beatLocalFrame}
                      durationFrames={beatDurationFrames}
                    />
                  ) : activeBeat && activeBeat.module === "decision_flow" ? (
                    <DecisionFlowBeat
                      title={activeBeat.title || activeBeat.headline}
                      steps={activeBeat.steps || activeBeat.flowNodes}
                      localFrame={beatLocalFrame}
                      durationFrames={beatDurationFrames}
                    />
                  ) : (
                    <BookCoverFrame
                      bookCoverSrc={resolvedAssets.bookCoverPath}
                      fallbackCutoutSrc={resolvedAssets.heroCutout}
                      bookTitle={ensureArabicDisplayText(scene.bookTitle, "ملف الكتاب")}
                      bookSubtitle={ensureArabicDisplayText(scene.bookSubtitle, "")}
                      width={340}
                      height={510}
                      delayFrames={0}
                    />
                  )}
                </div>
              ) : !fullBleedSrc ? (
                <PaperCutout
                  src={resolvedAssets.heroCutout}
                  alt={stripDiacritics(scene.hookHeadline || scene.secondaryText || scene.displayText)}
                  motif={resolvedAssets.heroMotif || "bust"}
                  sceneDurationFrames={sceneDurationFrames}
                  delayFrames={0}
                  rotation={0}
                  maxWidth={520}
                  maxHeight={520}
                  bottomFeather={resolvedAssets.heroBottomFeather}
                  annotation={heroAnnotation}
                  shadowDepth="high"
                />
              ) : null}

              {scene.authorName ? (
                <div
                  style={{
                    position: "absolute",
                    bottom: 24,
                    left: 24,
                    padding: "8px 22px",
                    backgroundColor: "rgba(10, 11, 13, 0.88)",
                    color: palette.gold,
                    borderRadius: 6,
                    border: `1px solid rgba(201, 168, 106, 0.45)`,
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: 28,
                    fontWeight: 700,
                  }}
                >
                  {stripDiacritics(scene.authorName)}
                </div>
              ) : scene.fieldNoteAction ? (
                <div
                  style={{
                    position: "absolute",
                    bottom: 24,
                    left: 24,
                    padding: "8px 20px",
                    backgroundColor: "rgba(10, 11, 13, 0.88)",
                    color: palette.parchment,
                    borderRight: `4px solid ${palette.crimson}`,
                    borderRadius: 6,
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 24,
                    fontWeight: 700,
                  }}
                >
                  {stripDiacritics(scene.fieldNoteAction)}
                </div>
              ) : null}
            </div>
          </div>
        </SafeZoneBox>
      }
    />
  );
};
