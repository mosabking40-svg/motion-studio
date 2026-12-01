import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import rough from "roughjs";
import { BRAND_CONFIG } from "../../config/brand";
import {
  ARABIC_FONT_FAMILIES,
  LiveWordHighlighter,
  findPhraseFrameSpan,
  normalizeArabicToken,
} from "./ArabicKineticText";
import { PaperCutout } from "./PaperCutout";
import { ParallaxStage } from "./ParallaxStage";
import { RoughAnnotation } from "./RoughAnnotation";
import { SafeZoneBox } from "./SafeZoneBox";
import type { SceneTemplateProps } from "./SceneArchetypes";
import {
  EditorialBackdrop,
  TornParchmentLayer,
  resolveHeroCutoutAnnotation,
} from "./SceneArchetypes";

/**
 * Realistic translucent kraft masking tape strip for pinned cards and book covers.
 */
export const KraftPaperTape: React.FC<{
  width?: number;
  height?: number;
  rotate?: number;
  delayFrames?: number;
  style?: React.CSSProperties;
}> = ({ width = 136, height = 38, rotate = -14, delayFrames = 2, style }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const press = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: { damping: 14, stiffness: 190, mass: 0.7 },
  });

  return (
    <div
      style={{
        position: "absolute",
        width,
        height,
        rotate: `${rotate}deg`,
        backgroundColor: "rgba(206, 174, 122, 0.86)",
        backgroundImage:
          "repeating-linear-gradient(90deg, rgba(255,248,232,0.14) 0px, rgba(255,248,232,0.14) 2px, transparent 2px, transparent 6px), linear-gradient(180deg, rgba(255,255,255,0.22), rgba(145,112,68,0.18))",
        clipPath:
          "polygon(2% 0%, 98% 2%, 96% 18%, 100% 34%, 97% 52%, 100% 70%, 96% 86%, 99% 100%, 2% 98%, 4% 82%, 0% 64%, 3% 46%, 0% 26%, 4% 12%)",
        boxShadow: "0 4px 10px rgba(0,0,0,0.34)",
        borderTop: "1px solid rgba(255,248,232,0.35)",
        borderBottom: "1px solid rgba(110,82,42,0.3)",
        opacity: Math.min(0.92, press),
        scale: `${(1.18 - press * 0.18).toFixed(4)}`,
        pointerEvents: "none",
        zIndex: 25,
        ...style,
      }}
    />
  );
};

/**
 * Distressed crimson ink rubber-stamp badge with kinetic thud overshoot.
 */
export const InkStampBadge: React.FC<{
  text: string;
  triggerFrame: number;
  rotate?: number;
  color?: string;
  fontSize?: number;
  style?: React.CSSProperties;
}> = ({
  text,
  triggerFrame,
  rotate = -7,
  color = BRAND_CONFIG.palette.crimson,
  fontSize = 30,
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const slam = spring({
    frame: Math.max(0, frame - triggerFrame),
    fps,
    config: { damping: 11, stiffness: 260, mass: 0.65 },
  });

  if (frame < triggerFrame) return null;

  const impactScale = interpolate(slam, [0, 0.55, 1], [1.62, 0.95, 1.0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "8px 24px",
        border: `3.5px solid ${color}`,
        borderRadius: 6,
        backgroundColor: "rgba(243, 239, 230, 0.94)",
        boxShadow: `inset 0 0 0 2px rgba(185, 28, 28, 0.28), 0 8px 20px rgba(0,0,0,0.38)`,
        rotate: `${rotate}deg`,
        scale: `${impactScale.toFixed(4)}`,
        opacity: Math.min(0.95, slam * 1.4),
        pointerEvents: "none",
        ...style,
      }}
    >
      <span
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.body,
          fontSize,
          fontWeight: 700,
          color,
          lineHeight: 1.32,
          wordSpacing: "0.06em",
        }}
      >
        {text}
      </span>
    </div>
  );
};

/**
 * Hand-drawn crimson ink connector linking author portrait card directly to torn book-page quote card.
 */
const AnimatedInkConnector: React.FC<{
  startFrame: number;
  durationFrames?: number;
  color?: string;
}> = ({
  startFrame,
  durationFrames = 16,
  color = BRAND_CONFIG.palette.crimson,
}) => {
  const frame = useCurrentFrame();
  const progress = interpolate(
    frame,
    [startFrame, startFrame + Math.max(6, durationFrames)],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );

  const pathInfos = useMemo(() => {
    const gen = rough.generator({
      options: {
        seed: 404,
        roughness: 1.15,
        bowing: 1.5,
        stroke: color,
        strokeWidth: 5.5,
        disableMultiStroke: true,
      },
    });
    const curve = gen.curve(
      [
        [520, 4],
        [498, 44],
        [435, 62],
        [400, 96],
      ],
      { seed: 404, stroke: color, strokeWidth: 5.5, disableMultiStroke: true },
    );
    const arrowLeft = gen.line(400, 96, 384, 79, {
      seed: 405,
      stroke: color,
      strokeWidth: 5,
      disableMultiStroke: true,
    });
    const arrowRight = gen.line(400, 96, 417, 81, {
      seed: 406,
      stroke: color,
      strokeWidth: 5,
      disableMultiStroke: true,
    });
    return {
      main: gen.toPaths(curve),
      tips: [...gen.toPaths(arrowLeft), ...gen.toPaths(arrowRight)],
    };
  }, [color]);

  return (
    <svg
      viewBox="0 0 800 100"
      width={800}
      height={100}
      style={{
        overflow: "visible",
        pointerEvents: "none",
        marginTop: -12,
        marginBottom: -14,
        zIndex: 20,
      }}
    >
      {progress > 0.02 ? (
        <circle cx={520} cy={4} r={7} fill={color} opacity={0.95} />
      ) : null}
      {pathInfos.main.map((p, idx) => {
        const done = progress >= 0.995;
        return (
          <path
            key={idx}
            d={p.d}
            pathLength={1}
            fill="none"
            stroke={color}
            strokeWidth={5.5}
            strokeLinecap="round"
            strokeDasharray={done ? undefined : "1 1"}
            strokeDashoffset={done ? undefined : 1 - progress}
          />
        );
      })}
      {progress > 0.78
        ? pathInfos.tips.map((p, idx) => {
            const tipProg = Math.min(1, (progress - 0.78) / 0.22);
            const done = tipProg >= 0.995;
            return (
              <path
                key={`tip-${idx}`}
                d={p.d}
                pathLength={1}
                fill="none"
                stroke={color}
                strokeWidth={5}
                strokeLinecap="round"
                strokeDasharray={done ? undefined : "1 1"}
                strokeDashoffset={done ? undefined : 1 - tipProg}
              />
            );
          })
        : null}
    </svg>
  );
};

/**
 * Consistent 9:16 vertical framing helper inside SafeZoneBox (1080x1920, top=150, bottom=300):
 * - Hero card band occupies ~21%–66% height (`top: 235, bottom: 335` inside SafeZoneBox -> y = 385..1285px)
 * - Rolling captions sit crisply below at ~72%–77% height (`top: 1215, height: 155` -> y = 1365..1520px)
 */
const HERO_CARD_STAGE_STYLE: React.CSSProperties = {
  position: "absolute",
  top: 215,
  bottom: 335,
  left: 0,
  right: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
};

const CAPTION_STAGE_STYLE: React.CSSProperties = {
  position: "absolute",
  top: 1175,
  height: 235,
  left: 0,
  right: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "4px 10px",
};

/** Renders Arabic lines while keeping ASCII numbers/Latin formulas inside dir="ltr" spans. */
const renderArabicSafeText = (text: string): React.ReactNode => {
  const parts = text.split(/([A-Za-z0-9]+(?:[:.%→x\-][A-Za-z0-9]+)*)/g);
  return parts.map((part, idx) =>
    /^[A-Za-z0-9]/.test(part) ? (
      <span key={idx} dir="ltr" style={{ display: "inline-block" }}>
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
};

const splitQuoteIntoTwoLines = (quoteText: string): { line1: string; line2: string } => {
  const clean = quoteText.trim();
  if (clean.includes("\n")) {
    const lines = clean
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length >= 2) {
      return { line1: lines[0], line2: lines.slice(1).join(" ") };
    }
  }
  const clauseMatch = /^([^،؛.]+[،؛.])\s*(.+)$/.exec(clean);
  if (clauseMatch) {
    return { line1: clauseMatch[1].trim(), line2: clauseMatch[2].trim() };
  }
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= 5) {
    return { line1: clean, line2: "" };
  }
  const mid = Math.ceil(words.length / 2);
  return {
    line1: words.slice(0, mid).join(" "),
    line2: words.slice(mid).join(" "),
  };
};

interface HighlightMatchParts {
  prefixWords: string[];
  matchWords: string[];
  suffixWords: string[];
}

const matchHighlightInLine = (lineText: string, highlightPhrase?: string): HighlightMatchParts => {
  const words = lineText.trim().split(/\s+/).filter(Boolean);
  if (!highlightPhrase || words.length === 0) {
    return { prefixWords: words, matchWords: [], suffixWords: [] };
  }
  const targetTokens = highlightPhrase
    .trim()
    .split(/\s+/)
    .map(normalizeArabicToken)
    .filter(Boolean);
  if (targetTokens.length === 0) {
    return { prefixWords: words, matchWords: [], suffixWords: [] };
  }
  const quoteNorms = words.map(normalizeArabicToken);
  let matchStart = -1;
  for (let i = quoteNorms.length - targetTokens.length; i >= 0; i--) {
    let ok = true;
    for (let k = 0; k < targetTokens.length; k++) {
      const a = quoteNorms[i + k];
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
  if (matchStart === -1) {
    return { prefixWords: words, matchWords: [], suffixWords: [] };
  }
  return {
    prefixWords: words.slice(0, matchStart),
    matchWords: words.slice(matchStart, matchStart + targetTokens.length),
    suffixWords: words.slice(matchStart + targetTokens.length),
  };
};

/**
 * Reveals the first line of the quote on the torn paper first, then punches in the second line
 * synced to narration, sweeping a crimson/gold RTL highlighter across `highlightPhrase`
 * directly on the faster-whisper word timestamp window.
 */
const AnimatedHighlighterSweep: React.FC<{
  quoteText: string;
  highlightPhrase?: string;
  line2StartFrame: number;
  startFrame: number;
  endFrame: number;
  colorVariant?: "crimson" | "gold";
}> = ({
  quoteText,
  highlightPhrase,
  line2StartFrame,
  startFrame,
  endFrame,
  colorVariant = "crimson",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette } = BRAND_CONFIG;

  const line1Enter = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 14, stiffness: 170, mass: 0.8 },
  });

  const line2Enter = spring({
    frame: Math.max(0, frame - line2StartFrame),
    fps,
    config: { damping: 11, stiffness: 210, mass: 0.72 },
  });

  const sweepProgress = interpolate(
    frame,
    [startFrame, Math.max(startFrame + 8, endFrame)],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );

  const { line1Parts, line2Parts, hasLine2, quoteFontSize } = useMemo(() => {
    const { line1, line2 } = splitQuoteIntoTwoLines(quoteText);
    const maxLen = Math.max(line1.length, line2.length);
    return {
      line1Parts: matchHighlightInLine(line1, highlightPhrase),
      line2Parts: line2 ? matchHighlightInLine(line2, highlightPhrase) : null,
      hasLine2: Boolean(line2),
      quoteFontSize: maxLen > 32 ? 41 : 45,
    };
  }, [quoteText, highlightPhrase]);

  const markerGradient =
    colorVariant === "gold"
      ? "linear-gradient(95deg, rgba(201,154,46,0.44) 0%, rgba(234,179,8,0.52) 100%)"
      : "linear-gradient(95deg, rgba(185,28,28,0.26) 0%, rgba(220,38,38,0.34) 55%, rgba(201,154,46,0.32) 100%)";
  const accentStroke = colorVariant === "gold" ? palette.gold : palette.crimson;

  const renderLine = (parts: HighlightMatchParts) => (
    <>
      {parts.prefixWords.length > 0 ? <span>{parts.prefixWords.join(" ")} </span> : null}
      {parts.matchWords.length > 0 ? (
        <span
          style={{
            position: "relative",
            display: "inline-block",
            padding: "2px 7px",
            marginInline: 2,
          }}
        >
          {/* RTL sweeping highlighter wash behind ink text */}
          <span
            aria-hidden
            style={{
              position: "absolute",
              inset: "6px -4px 4px -4px",
              backgroundImage: markerGradient,
              borderRadius: 4,
              borderBottom: `3.5px solid ${accentStroke}`,
              clipPath: `inset(0 0 0 ${((1 - sweepProgress) * 100).toFixed(1)}%)`,
              pointerEvents: "none",
            }}
          />
          <span
            style={{
              position: "relative",
              color: sweepProgress > 0.35 ? "#7F1D1D" : palette.ink,
            }}
          >
            {parts.matchWords.join(" ")}
          </span>
        </span>
      ) : null}
      {parts.suffixWords.length > 0 ? <span> {parts.suffixWords.join(" ")}</span> : null}
    </>
  );

  const line2Visible = !hasLine2 || frame >= Math.max(0, line2StartFrame - 1);
  const line2Scale = hasLine2 ? 0.92 + line2Enter * 0.08 : 1;

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        fontFamily: ARABIC_FONT_FAMILIES.display,
        fontSize: quoteFontSize,
        fontWeight: 700,
        lineHeight: 1.72,
        wordSpacing: "0.04em",
        color: palette.ink,
        textAlign: "center",
        paddingBlock: 6,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 6,
      }}
    >
      <div
        style={{
          opacity: Math.min(1, line1Enter * 1.35),
          translate: `0px ${((1 - line1Enter) * 12).toFixed(1)}px`,
        }}
      >
        {renderLine(line1Parts)}
      </div>

      {hasLine2 && line2Parts ? (
        <div
          style={{
            opacity: line2Visible ? Math.min(1, line2Enter * 1.45) : 0,
            translate: `0px ${line2Visible ? ((1 - line2Enter) * 16).toFixed(1) : "16.0"}px`,
            scale: `${line2Visible ? line2Scale.toFixed(4) : "0.9200"}`,
          }}
        >
          {renderLine(line2Parts)}
        </div>
      ) : null}
    </div>
  );
};

/**
 * Live checkmark & pin pop badge for practical real-world action cards.
 */
const LiveCheckmarkPinPop: React.FC<{ triggerFrame: number }> = ({ triggerFrame }) => {
  const frame = useCurrentFrame();
  const { palette } = BRAND_CONFIG;
  const { fps } = useVideoConfig();

  const pop = spring({
    frame: Math.max(0, frame - triggerFrame),
    fps,
    config: { damping: 10, stiffness: 220, mass: 0.7 },
  });
  const checkDraw = interpolate(frame, [triggerFrame + 3, triggerFrame + 14], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });

  if (frame < triggerFrame - 1) return null;

  return (
    <div
      style={{
        width: 62,
        height: 62,
        borderRadius: "50%",
        backgroundColor: palette.crimson,
        border: `3px solid ${palette.parchment}`,
        boxShadow: "0 8px 18px rgba(185, 28, 28, 0.42)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        scale: `${pop.toFixed(4)}`,
        opacity: Math.min(1, pop * 1.4),
      }}
    >
      <svg viewBox="0 0 36 36" width={34} height={34}>
        <path
          d="M8 18.5 L15 25.5 L28 11"
          fill="none"
          stroke={palette.parchment}
          strokeWidth={4}
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray={checkDraw >= 0.995 ? undefined : "1 1"}
          strokeDashoffset={checkDraw >= 0.995 ? undefined : 1 - checkDraw}
        />
      </svg>
    </div>
  );
};

/**
 * Archetype 1 (`book-card`):
 * Tilted editorial book cover / dossier taped with kraft tape + crimson stamp thud + animated ink underline/circle.
 */
export const BookCardScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette } = BRAND_CONFIG;

  const slideEnter = spring({
    frame,
    fps,
    config: { damping: 13, stiffness: 150, mass: 0.85 },
  });

  const stampFrame = Math.min(10, Math.round(sceneDurationFrames * 0.16));
  const stampElapsed = frame - stampFrame;
  const stampThudShakeX =
    stampElapsed >= 0 && stampElapsed <= 5
      ? Math.sin(stampElapsed * 2.4) * (1 - stampElapsed / 5) * 4.5
      : 0;

  const titleSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        scene.bookTitle || "العادات الذرية",
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.45,
        Math.round(0.45 * fps),
      ),
    [scene.bookTitle, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const underlineStart = Math.max(10, titleSpan.startFrame - sceneStartFrame);
  const underlineProgress = interpolate(
    frame,
    [underlineStart, underlineStart + Math.max(10, Math.round(0.42 * fps))],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );
  const lateZoomPulse =
    frame >= underlineStart
      ? 1 +
        Math.sin(
          Math.min(Math.PI, ((frame - underlineStart) / Math.max(8, Math.round(0.5 * fps))) * Math.PI),
        ) *
          0.032
      : 1;

  const slowDrift = interpolate(frame, [0, Math.max(30, sceneDurationFrames)], [1.0, 1.05], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const stampLabel = scene.stampText || "المصدر";
  const dossierSubtitle = scene.bookSubtitle || scene.secondaryText || "ملف الكتاب";
  const heroAnnotation = resolveHeroCutoutAnnotation(
    scene,
    sceneDurationFrames,
    fps,
    undefined,
    0.58,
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
          spotlightColor="rgba(201, 154, 46, 0.22)"
          spotlightY="42%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={310}
            height={740}
            rotate="-3.2deg"
            opacity={0.14}
            accentColor={palette.gold}
          />
          <TornParchmentLayer
            top={490}
            height={410}
            rotate="2.4deg"
            opacity={0.09}
            accentColor={palette.crimson}
            left={35}
            right={35}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox>
          <div style={HERO_CARD_STAGE_STYLE}>
            {/* Taped Editorial Book Dossier Card (~15% larger, centered in 22%–66% sweet spot) */}
            <div
              style={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: "28px 34px 26px",
                backgroundColor: "rgba(243, 239, 230, 0.96)",
                borderRadius: 6,
                border: `2.5px solid ${palette.ink}`,
                boxShadow:
                  "0 30px 64px rgba(0,0,0,0.82), 12px 12px 0px rgba(201, 154, 46, 0.35)",
                rotate: `${(-2.4 + (1 - slideEnter) * -4).toFixed(2)}deg`,
                translate: `${(stampThudShakeX + (1 - slideEnter) * 90).toFixed(1)}px ${((1 - slideEnter) * 44).toFixed(1)}px`,
                scale: `${(slowDrift * lateZoomPulse * (0.9 + slideEnter * 0.1)).toFixed(4)}`,
                opacity: Math.min(1, slideEnter * 1.4),
              }}
            >
              {/* Kraft tape strips pinning top corners */}
              <KraftPaperTape
                width={154}
                height={40}
                rotate={-19}
                delayFrames={2}
                style={{ top: -20, left: -26 }}
              />
              <KraftPaperTape
                width={142}
                height={38}
                rotate={17}
                delayFrames={5}
                style={{ top: -18, right: -24 }}
              />

              {/* Crimson Ink Stamp Badge */}
              <InkStampBadge
                text={stampLabel}
                triggerFrame={stampFrame}
                rotate={-8}
                fontSize={34}
                style={{ position: "absolute", top: 56, right: -28, zIndex: 30 }}
              />

              {/* Book Cover Graphic PNG (zero white-box artifacts) */}
              <PaperCutout
                src={resolvedAssets.heroCutout}
                motif={resolvedAssets.heroMotif || "book"}
                delayFrames={0}
                rotation={0}
                maxWidth={495}
                maxHeight={645}
                annotation={heroAnnotation}
                shadowDepth="high"
              />

              {/* Editorial Dossier Ribbon + Animated Red Ink Underline Micro-Beat */}
              <div
                dir="rtl"
                lang="ar"
                style={{
                  position: "relative",
                  marginTop: 16,
                  padding: "8px 22px",
                  display: "inline-flex",
                  flexDirection: "column",
                  alignItems: "center",
                }}
              >
                <span
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 32,
                    fontWeight: 700,
                    color: palette.ink,
                    lineHeight: 1.45,
                    wordSpacing: "0.06em",
                  }}
                >
                  {dossierSubtitle}
                </span>
                {underlineProgress > 0.02 ? (
                  <svg
                    viewBox="0 0 260 16"
                    preserveAspectRatio="none"
                    style={{ width: "100%", height: 14, marginTop: 4 }}
                  >
                    <path
                      d="M6 10 Q130 3 254 9"
                      fill="none"
                      stroke={palette.crimson}
                      strokeWidth={5.5}
                      strokeLinecap="round"
                      pathLength={1}
                      strokeDasharray={underlineProgress >= 0.995 ? undefined : "1 1"}
                      strokeDashoffset={underlineProgress >= 0.995 ? undefined : 1 - underlineProgress}
                    />
                  </svg>
                ) : null}
              </div>
            </div>
          </div>

          {/* Live Synced Arabic Narration Beat (72%–77% sweet spot) */}
          <div style={CAPTION_STAGE_STYLE}>
            <LiveWordHighlighter
              displayText={scene.displayText}
              sceneWords={sceneWords}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="display"
              fontSize={scene.displayText.trim().split(/\s+/).length > 6 ? 58 : 64}
              surface="dark"
            />
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Archetype 2 (`author-quote`):
 * Archival monochrome/halftone portrait card connected by an animated crimson ink line
 * to a torn book-page excerpt card with staggered two-line reveal and faster-whisper-synced highlighter sweep.
 */
export const AuthorQuoteScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette } = BRAND_CONFIG;

  const portraitEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 155, mass: 0.85 },
  });

  const quoteCardEnter = spring({
    frame: Math.max(0, frame - 6),
    fps,
    config: { damping: 14, stiffness: 155, mass: 0.85 },
  });

  const quoteText = scene.quoteText || scene.displayText;
  const { line2: line2Text } = useMemo(() => splitQuoteIntoTwoLines(quoteText), [quoteText]);

  const line2Cue = scene.line2CuePhrase || line2Text || quoteText;
  const line2Span = useMemo(
    () =>
      findPhraseFrameSpan(
        line2Cue,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.5,
        Math.round(0.65 * fps),
      ),
    [line2Cue, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const localLine2Start = line2Text
    ? Math.max(16, line2Span.startFrame - sceneStartFrame - 2)
    : 8;

  // Sync highlighter sweep directly to the faster-whisper word timestamp for the target phrase/keyword
  const highlightTargetPhrase = scene.highlightPhrase || line2Text || quoteText;
  const highlightCue = scene.highlightCuePhrase || highlightTargetPhrase;
  const highlightLastWord = useMemo(() => {
    const tokens = highlightCue.trim().split(/\s+/).filter(Boolean);
    return tokens.length > 0 ? tokens[tokens.length - 1] : highlightCue;
  }, [highlightCue]);

  const phraseSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        highlightCue,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.66,
        Math.round(0.65 * fps),
      ),
    [highlightCue, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const targetWordSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        highlightLastWord,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.74,
        Math.round(0.45 * fps),
      ),
    [highlightLastWord, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );

  const localSweepStart = Math.max(localLine2Start + 4, phraseSpan.startFrame - sceneStartFrame);
  const localSweepEnd = Math.max(
    localSweepStart + 10,
    Math.max(phraseSpan.endFrame, targetWordSpan.endFrame) - sceneStartFrame,
  );

  const sweepPulse =
    frame >= localSweepStart
      ? 1 +
        Math.sin(
          Math.min(
            Math.PI,
            ((frame - localSweepStart) / Math.max(10, localSweepEnd - localSweepStart)) * Math.PI,
          ),
        ) *
          0.025
      : 1;

  const authorName = scene.authorName || "المؤلف";
  const authorRole = scene.authorRole !== undefined ? scene.authorRole : (scene.secondaryText || "مقتبس من كتاب");

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor="rgba(185, 28, 28, 0.18)"
          spotlightY="42%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={300}
            height={430}
            rotate="2.2deg"
            opacity={0.12}
            accentColor={palette.crimson}
          />
          <TornParchmentLayer
            top={730}
            height={440}
            rotate="-2.1deg"
            opacity={0.1}
            accentColor={palette.gold}
            left={30}
            right={30}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox>
          <div style={HERO_CARD_STAGE_STYLE}>
            {/* Grouped Author Portrait -> Ink Connector -> Torn Book-Page Quote Cluster */}
            <div
              style={{
                width: "100%",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 0,
              }}
            >
              {/* Row 1: Author Portrait Card on Right + Editorial Dossier Plate on Left */}
              <div
                dir="rtl"
                style={{
                  width: "100%",
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 28,
                }}
              >
                {/* Archival Monochrome Portrait Card (~15% larger) */}
                <div
                  style={{
                    position: "relative",
                    width: 316,
                    padding: "16px 16px 18px",
                    backgroundColor: palette.parchment,
                    border: `2.5px solid ${palette.ink}`,
                    borderRadius: 4,
                    boxShadow: "0 20px 44px rgba(0,0,0,0.75)",
                    rotate: `${(2.2 + (1 - portraitEnter) * -5).toFixed(2)}deg`,
                    translate: `0px ${((1 - portraitEnter) * -28).toFixed(1)}px`,
                    opacity: Math.min(1, portraitEnter * 1.4),
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 10,
                    zIndex: 10,
                  }}
                >
                  <KraftPaperTape
                    width={122}
                    height={32}
                    rotate={-8}
                    delayFrames={2}
                    style={{ top: -16, left: "28%" }}
                  />
                  <div
                    style={{
                      width: 280,
                      height: 280,
                      backgroundColor: "#EAE4D6",
                      border: "1.5px solid rgba(20,20,20,0.28)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      overflow: "hidden",
                    }}
                  >
                    <PaperCutout
                      src={resolvedAssets.heroCutout}
                      motif="bust"
                      delayFrames={0}
                      maxWidth={272}
                      maxHeight={272}
                      bottomFeather
                      shadowDepth="low"
                    />
                  </div>
                  <div
                    dir="rtl"
                    lang="ar"
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: 33,
                      fontWeight: 700,
                      color: palette.ink,
                      lineHeight: 1.32,
                      wordSpacing: "0.05em",
                    }}
                  >
                    {authorName}
                  </div>
                </div>

                {/* Archival Author Dossier Plate */}
                <div
                  dir="rtl"
                  lang="ar"
                  style={{
                    maxWidth: 480,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: 14,
                    opacity: Math.min(1, portraitEnter * 1.25),
                    translate: `${((1 - portraitEnter) * -32).toFixed(1)}px 0px`,
                  }}
                >
                  <div
                    style={{
                      padding: "8px 18px",
                      backgroundColor: palette.crimson,
                      color: palette.parchment,
                      fontFamily: ARABIC_FONT_FAMILIES.body,
                      fontSize: (scene.dossierTag || "").length > 26 ? 23 : 25,
                      fontWeight: 700,
                      lineHeight: 1.45,
                      wordSpacing: "0.06em",
                      borderRadius: 4,
                      boxShadow: "0 8px 18px rgba(0,0,0,0.45)",
                    }}
                  >
                    {scene.dossierTag || "مقتبس موثوق"}
                  </div>
                  {authorRole.trim() ? (
                    <div
                      style={{
                        fontFamily: ARABIC_FONT_FAMILIES.body,
                        fontSize: 33,
                        fontWeight: 600,
                        color: palette.parchment,
                        lineHeight: 1.56,
                        wordSpacing: "0.05em",
                        borderRight: `4px solid ${palette.gold}`,
                        paddingRight: 16,
                      }}
                    >
                      {authorRole}
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Row 2: Animated Drawn Crimson Ink Line Physically Connecting Portrait -> Quote */}
              <AnimatedInkConnector
                startFrame={8}
                durationFrames={Math.max(12, Math.round(0.45 * fps))}
                color={palette.crimson}
              />

              {/* Row 3: Torn Book-Page Excerpt Card + Synced Crimson Highlighter Sweep */}
              <div
                style={{
                  position: "relative",
                  width: "100%",
                  maxWidth: 868,
                  padding: "36px 38px 34px",
                  backgroundColor: palette.parchment,
                  backgroundImage:
                    "repeating-linear-gradient(0deg, rgba(20,20,20,0.055) 0px, rgba(20,20,20,0.055) 1px, transparent 1px, transparent 44px)",
                  clipPath:
                    "polygon(1% 3%, 18% 0%, 41% 3%, 66% 0%, 89% 3%, 99% 1%, 100% 96%, 82% 100%, 58% 96%, 32% 100%, 10% 97%, 0% 99%)",
                  boxShadow: "0 26px 56px rgba(0,0,0,0.78)",
                  borderTop: `4px solid ${palette.crimson}`,
                  scale: `${(sweepPulse * (0.92 + quoteCardEnter * 0.08)).toFixed(4)}`,
                  opacity: Math.min(1, quoteCardEnter * 1.4),
                  translate: `0px ${((1 - quoteCardEnter) * 28).toFixed(1)}px`,
                  zIndex: 10,
                }}
              >
                <div
                  style={{
                    position: "absolute",
                    top: 10,
                    left: 22,
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: 54,
                    color: "rgba(185, 28, 28, 0.25)",
                    lineHeight: 1,
                    pointerEvents: "none",
                  }}
                >
                  «
                </div>

                <AnimatedHighlighterSweep
                  quoteText={quoteText}
                  highlightPhrase={scene.highlightPhrase}
                  line2StartFrame={localLine2Start}
                  startFrame={localSweepStart}
                  endFrame={localSweepEnd}
                  colorVariant={scene.highlighterColor || "crimson"}
                />
              </div>
            </div>
          </div>

          {/* Row 4: Synced Narration Subtitles (72%–77% sweet spot) */}
          <div style={CAPTION_STAGE_STYLE}>
            <LiveWordHighlighter
              displayText={scene.displayText}
              sceneWords={sceneWords}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="body"
              fontSize={58}
              surface="dark"
            />
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Archetype 3 (`real-world-card`):
 * Snappy paper-flip/slide into a warm parchment Field Note card stamped early with
 * crimson `على أرض الواقع`, narration-synced pillow-and-book float/pop, live checkmark pop
 * when `لتقرأ قبل النوم` starts, and subtle `أَثَر` archival signature.
 */
export const RealWorldCardScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette } = BRAND_CONFIG;

  const flipEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 165, mass: 0.8 },
  });

  const stampText = scene.stampText || "على أرض الواقع";
  const fieldNoteAction =
    scene.fieldNoteAction || scene.secondaryText || scene.displayText;
  const fieldNoteLabel = scene.fieldNoteLabel || "خطوة التطبيق العملي";

  // Pop the red stamp early as the first words hit
  const stampSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        stampText,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.05,
        12,
      ),
    [stampText, sceneWords, sceneStartFrame, sceneDurationFrames],
  );
  const stampFrame = Math.max(
    2,
    Math.min(10, stampSpan.startFrame - sceneStartFrame),
  );
  const stampElapsed = frame - stampFrame;
  const stampShakeY =
    stampElapsed >= 0 && stampElapsed <= 5
      ? Math.sin(stampElapsed * 2.5) * (1 - stampElapsed / 5) * 4.5
      : 0;

  // Sync illustration pop + gold underline to narration cue
  const illustrationCue = scene.illustrationCuePhrase || "كتابك فوق وسادتك";
  const pillowSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        illustrationCue,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.34,
        Math.round(0.65 * fps),
      ),
    [illustrationCue, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const pillowPopStart = Math.max(8, pillowSpan.startFrame - sceneStartFrame);
  const pillowPop = spring({
    frame: Math.max(0, frame - pillowPopStart),
    fps,
    config: { damping: 10, stiffness: 200, mass: 0.7 },
  });
  const pillowPopPulse =
    frame >= pillowPopStart
      ? 1 + Math.sin(Math.min(Math.PI, pillowPop * Math.PI)) * 0.09
      : 1;
  const timeSec = frame / Math.max(1, fps);
  const pillowFloatY = Math.sin(timeSec * 2.8) * 8.5 * flipEnter;
  const pillowFloatRot = Math.cos(timeSec * 2.1) * 1.6 * flipEnter;

  const actionUnderlineStart = pillowPopStart;
  const actionUnderlineProg = interpolate(
    frame,
    [actionUnderlineStart, actionUnderlineStart + Math.max(10, Math.round(0.45 * fps))],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );

  // Animate checkmark badge with a spring pop right as checkmarkCuePhrase (or final clause) starts
  const finalClauseTrigger = useMemo(() => {
    if (scene.checkmarkCuePhrase?.trim()) {
      return scene.checkmarkCuePhrase.trim();
    }
    const parts = scene.displayText
      .split(/[،؛]/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length > 1) {
      return parts[parts.length - 1].split(/\s+/).slice(0, 3).join(" ");
    }
    return "لتقرأ قبل النوم";
  }, [scene.checkmarkCuePhrase, scene.displayText]);

  const pinSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        finalClauseTrigger,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.58,
        Math.round(0.5 * fps),
      ),
    [finalClauseTrigger, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const pinPopFrame = Math.max(14, pinSpan.startFrame - sceneStartFrame);

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor="rgba(201, 154, 46, 0.21)"
          spotlightY="42%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={290}
            height={750}
            rotate="-2.1deg"
            opacity={0.13}
            accentColor={palette.gold}
          />
          <TornParchmentLayer
            top={530}
            height={420}
            rotate="2.6deg"
            opacity={0.08}
            accentColor={palette.crimson}
            left={30}
            right={30}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox>
          <div style={HERO_CARD_STAGE_STYLE}>
            {/* Warm Parchment Field Note Card (~15% larger, centered in 22%–66% sweet spot) */}
            <div
              style={{
                position: "relative",
                width: "100%",
                maxWidth: 868,
                padding: "34px 36px 26px",
                backgroundColor: palette.parchment,
                backgroundImage: [
                  "repeating-linear-gradient(0deg, rgba(20,20,20,0.06) 0px, rgba(20,20,20,0.06) 1px, transparent 1px, transparent 42px)",
                  "linear-gradient(90deg, transparent 58px, rgba(185,28,28,0.22) 58px, rgba(185,28,28,0.22) 60px, transparent 60px)",
                ].join(", "),
                borderRadius: 6,
                border: `3px solid ${palette.ink}`,
                boxShadow:
                  "0 30px 64px rgba(0,0,0,0.82), 10px 10px 0px rgba(201, 154, 46, 0.85)",
                transform: `perspective(1200px) rotateY(${((1 - flipEnter) * 26).toFixed(2)}deg) rotate(${(1.1 + (1 - flipEnter) * -3).toFixed(2)}deg)`,
                translate: `0px ${((1 - flipEnter) * 52 + stampShakeY).toFixed(1)}px`,
                opacity: Math.min(1, flipEnter * 1.4),
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 20,
              }}
            >
              {/* Top Kraft Tape */}
              <KraftPaperTape
                width={156}
                height={38}
                rotate={-4}
                delayFrames={2}
                style={{ top: -19, left: "38%" }}
              />

              {/* Header Row: Field Note Label + Crimson Ink Stamp */}
              <div
                dir="rtl"
                lang="ar"
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 16,
                  borderBottom: `2px solid rgba(20,20,20,0.16)`,
                  paddingBottom: 14,
                }}
              >
                <InkStampBadge
                  text={stampText}
                  triggerFrame={stampFrame}
                  rotate={-4.5}
                  fontSize={32}
                />
                <span
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 28,
                    fontWeight: 700,
                    color: "rgba(20, 20, 20, 0.78)",
                    lineHeight: 1.4,
                    wordSpacing: "0.06em",
                  }}
                >
                  {fieldNoteLabel}
                </span>
              </div>

              {/* Minimalist Practical Illustration Cutout with Lively Narration-Synced Float & Pop */}
              <div
                style={{
                  width: "100%",
                  height: 340,
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "center",
                  translate: `0px ${pillowFloatY.toFixed(1)}px`,
                  rotate: `${pillowFloatRot.toFixed(2)}deg`,
                  scale: `${pillowPopPulse.toFixed(4)}`,
                }}
              >
                <PaperCutout
                  src={resolvedAssets.heroCutout}
                  motif={resolvedAssets.heroMotif || "book"}
                  delayFrames={4}
                  rotation={-1.5}
                  maxWidth={420}
                  maxHeight={330}
                  shadowDepth="medium"
                />
              </div>

              {/* Bold Practical Everyday Example + Live Checkmark Pop */}
              <div
                dir="rtl"
                lang="ar"
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 18,
                  backgroundColor: "rgba(20, 19, 17, 0.06)",
                  borderRight: `6px solid ${palette.crimson}`,
                  borderRadius: 4,
                  padding: "18px 22px",
                }}
              >
                <div style={{ flex: 1 }}>
                  <div
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.body,
                      fontSize: 42,
                      fontWeight: 700,
                      color: palette.ink,
                      lineHeight: 1.52,
                      wordSpacing: "0.05em",
                    }}
                  >
                    {renderArabicSafeText(fieldNoteAction)}
                  </div>
                  {actionUnderlineProg > 0.02 ? (
                    <svg
                      viewBox="0 0 360 12"
                      preserveAspectRatio="none"
                      style={{ width: "86%", height: 10, marginTop: 6 }}
                    >
                      <path
                        d="M4 7 Q180 2 356 8"
                        fill="none"
                        stroke={palette.gold}
                        strokeWidth={4.5}
                        strokeLinecap="round"
                        pathLength={1}
                        strokeDasharray={actionUnderlineProg >= 0.995 ? undefined : "1 1"}
                        strokeDashoffset={actionUnderlineProg >= 0.995 ? undefined : 1 - actionUnderlineProg}
                      />
                    </svg>
                  ) : null}
                </div>

                <LiveCheckmarkPinPop triggerFrame={pinPopFrame} />
              </div>
            </div>
          </div>

          {/* Synced Narration Subtitles (72%–77% sweet spot) */}
          <div style={CAPTION_STAGE_STYLE}>
            <LiveWordHighlighter
              displayText={scene.displayText}
              sceneWords={sceneWords}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="body"
              fontSize={58}
              surface="dark"
            />
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Archetype 4 (`hook-card`):
 * High-energy 3-second dark archival desk collage with frame-0 kinetic zoom-punch (1.08 -> 1.0),
 * bold high-contrast hero hook headline banner, archival dual cutouts, and crimson ink slash/circle
 * completing within the first 0.6s.
 */
export const HookCardScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette } = BRAND_CONFIG;

  // Immediate frame-0 kinetic zoom-punch (1.08 -> 1.0)
  const zoomPunch = interpolate(frame, [0, 4, 10], [1.08, 0.992, 1.0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const cardEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 210, mass: 0.72 },
  });
  const slowDrift = interpolate(frame, [0, Math.max(30, sceneDurationFrames)], [1.0, 1.045], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Crimson ink circle / slash finishes within the first 0.6s (18 frames @ 30fps)
  const circleTrigger = 4;
  const circleDuration = Math.max(8, Math.round(0.4 * fps));
  const slashStart = 5;
  const slashDuration = Math.max(8, Math.round(0.43 * fps));
  const slashProgress = interpolate(
    frame,
    [slashStart, slashStart + slashDuration],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );

  const timeSec = frame / Math.max(1, fps);
  const badgePulse =
    frame >= circleTrigger + circleDuration
      ? 1 + Math.sin((timeSec - (circleTrigger + circleDuration) / fps) * 5.2) * 0.04
      : 1;

  const heroHeadline = (scene.hookHeadline || scene.secondaryText || scene.stampText || "").trim();
  const ellipsisIdx = heroHeadline.indexOf("…");
  const headlineLead =
    ellipsisIdx !== -1 ? heroHeadline.slice(0, ellipsisIdx + 1).trim() : heroHeadline;
  const headlinePunch =
    ellipsisIdx !== -1 ? heroHeadline.slice(ellipsisIdx + 1).trim() : "";

  const clockLabel = scene.clockLabel;
  const strikeWord = scene.strikeWord;
  const bannerHighlightProgress = interpolate(frame, [2, Math.max(6, Math.round(0.45 * fps))], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor="rgba(185, 28, 28, 0.22)"
          spotlightY="40%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={295}
            height={740}
            rotate="-2.6deg"
            opacity={0.12}
            accentColor={palette.crimson}
          />
          <TornParchmentLayer
            top={490}
            height={420}
            rotate="2.1deg"
            opacity={0.08}
            accentColor={palette.gold}
            left={32}
            right={32}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox>
          <div style={HERO_CARD_STAGE_STYLE}>
            <div
              style={{
                position: "relative",
                width: "100%",
                maxWidth: 868,
                padding: "24px 28px 24px",
                backgroundColor: "rgba(24, 22, 19, 0.95)",
                backgroundImage: [
                  "radial-gradient(circle at 50% 48%, rgba(201, 154, 46, 0.16) 0%, rgba(24, 22, 19, 0) 72%)",
                  "repeating-linear-gradient(0deg, rgba(243,239,230,0.045) 0px, rgba(243,239,230,0.045) 1px, transparent 1px, transparent 42px)",
                ].join(", "),
                borderRadius: 6,
                border: `2.5px solid rgba(201, 154, 46, 0.56)`,
                boxShadow:
                  "0 30px 68px rgba(0,0,0,0.86), 10px 10px 0px rgba(185, 28, 28, 0.50)",
                scale: `${(zoomPunch * slowDrift).toFixed(4)}`,
                rotate: `${(-1.0 + (1 - cardEnter) * -1.4).toFixed(2)}deg`,
                opacity: Math.min(1, 0.84 + cardEnter * 0.16),
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 16,
              }}
            >
              <KraftPaperTape
                width={150}
                height={38}
                rotate={-15}
                delayFrames={0}
                style={{ top: -18, left: -20 }}
              />
              <KraftPaperTape
                width={142}
                height={36}
                rotate={14}
                delayFrames={2}
                style={{ top: -16, right: -18 }}
              />

              {/* Bold High-Contrast Hero Hook Headline Banner */}
              <div
                dir="rtl"
                lang="ar"
                style={{
                  width: "100%",
                  backgroundColor: "rgba(10, 10, 10, 0.94)",
                  border: `2px solid rgba(201, 154, 46, 0.65)`,
                  borderRight: `8px solid ${palette.crimson}`,
                  borderRadius: 6,
                  padding: "16px 24px",
                  boxShadow: "0 12px 28px rgba(0,0,0,0.62)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  textAlign: "center",
                  gap: 6,
                }}
              >
                <div
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: heroHeadline.length > 26 ? 40 : 48,
                    fontWeight: 700,
                    lineHeight: 1.36,
                    color: "#FFFFFF",
                    textShadow: "0 3px 14px rgba(0, 0, 0, 0.9)",
                  }}
                >
                  <span>{headlineLead}</span>
                  {headlinePunch ? (
                    <>
                      {" "}
                      <span
                        style={{
                          position: "relative",
                          display: "inline-block",
                          padding: "2px 14px 4px",
                          color: "#F5C451",
                          backgroundColor: "rgba(185, 28, 28, 0.88)",
                          borderRadius: 4,
                          boxShadow: "0 4px 14px rgba(185, 28, 28, 0.48)",
                          clipPath: `inset(0 0 0 ${((1 - bannerHighlightProgress) * 100).toFixed(1)}%)`,
                        }}
                      >
                        {headlinePunch}
                      </span>
                    </>
                  ) : null}
                </div>
              </div>

              {/* Archival Collage Cutouts */}
              <div
                dir="ltr"
                style={{
                  width: "100%",
                  height: 395,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 14,
                  position: "relative",
                }}
              >
                {resolvedAssets.secondaryCutout ? (
                  <div style={{ marginRight: -14, zIndex: 5 }}>
                    <PaperCutout
                      src={resolvedAssets.secondaryCutout}
                      motif="book"
                      delayFrames={2}
                      rotation={-4.5}
                      maxWidth={345}
                      maxHeight={375}
                      shadowDepth="high"
                    />
                  </div>
                ) : null}

                <div style={{ zIndex: 10 }}>
                  <PaperCutout
                    src={resolvedAssets.heroCutout}
                    motif={resolvedAssets.heroMotif || "watch"}
                    delayFrames={0}
                    rotation={3.2}
                    maxWidth={360}
                    maxHeight={385}
                    annotation={{
                      type: "circle",
                      color: "crimson",
                      startFrame: circleTrigger,
                      durationFrames: circleDuration,
                      strokeWidth: 7,
                      insetPct: 9,
                      seed: 91,
                    }}
                    shadowDepth="high"
                  />
                </div>
              </div>

              {/* Fast Crimson Strikethrough Pill (e.g. تقديم معروف) OR Pulsing Clock Pill */}
              {strikeWord ? (
                <div
                  dir="rtl"
                  lang="ar"
                  style={{
                    position: "relative",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "14px 40px",
                    backgroundColor: "rgba(243, 239, 230, 0.97)",
                    borderRadius: 8,
                    border: `2.5px solid ${palette.ink}`,
                    boxShadow: "0 12px 26px rgba(0,0,0,0.58)",
                    scale: `${badgePulse.toFixed(4)}`,
                  }}
                >
                  <span
                    style={{
                      position: "relative",
                      display: "inline-block",
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: 40,
                      fontWeight: 700,
                      color: slashProgress > 0.35 ? "rgba(20, 20, 20, 0.56)" : palette.ink,
                      lineHeight: 1.42,
                      paddingInline: 10,
                    }}
                  >
                    {strikeWord}
                    {slashProgress > 0.02 ? (
                      <svg
                        viewBox="0 0 220 64"
                        preserveAspectRatio="none"
                        style={{
                          position: "absolute",
                          inset: "-6% -8%",
                          width: "116%",
                          height: "112%",
                          pointerEvents: "none",
                          overflow: "visible",
                        }}
                      >
                        <path
                          d="M214 25 Q110 35 6 28"
                          fill="none"
                          stroke={palette.crimson}
                          strokeWidth={7}
                          strokeLinecap="round"
                          pathLength={1}
                          strokeDasharray={slashProgress >= 0.995 ? undefined : "1 1"}
                          strokeDashoffset={slashProgress >= 0.995 ? undefined : 1 - slashProgress}
                        />
                        <path
                          d="M206 39 Q110 27 14 42"
                          fill="none"
                          stroke={palette.crimson}
                          strokeWidth={4.5}
                          strokeLinecap="round"
                          opacity={0.78}
                          pathLength={1}
                          strokeDasharray={slashProgress >= 0.995 ? undefined : "1 1"}
                          strokeDashoffset={
                            slashProgress >= 0.995
                              ? undefined
                              : 1 - Math.max(0, (slashProgress - 0.22) / 0.78)
                          }
                        />
                      </svg>
                    ) : null}
                  </span>
                </div>
              ) : (
                <div
                  dir="ltr"
                  style={{
                    position: "relative",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "12px 34px",
                    backgroundColor: "rgba(243, 239, 230, 0.95)",
                    borderRadius: 8,
                    border: `2.5px solid ${palette.ink}`,
                    boxShadow: "0 12px 26px rgba(0,0,0,0.55)",
                    scale: `${badgePulse.toFixed(4)}`,
                  }}
                >
                  <span
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.body,
                      fontSize: 40,
                      fontWeight: 700,
                      color: palette.ink,
                      letterSpacing: "0.08em",
                      fontVariantNumeric: "tabular-nums",
                      lineHeight: 1.1,
                    }}
                  >
                    {clockLabel || "02:00 AM"}
                  </span>

                  <svg
                    viewBox="0 0 260 110"
                    preserveAspectRatio="none"
                    style={{
                      position: "absolute",
                      inset: "-14% -10%",
                      width: "120%",
                      height: "128%",
                      pointerEvents: "none",
                      overflow: "visible",
                    }}
                  >
                    <RoughAnnotation
                      type="circle"
                      x={12}
                      y={10}
                      width={236}
                      height={90}
                      color="crimson"
                      strokeWidth={7}
                      startFrame={circleTrigger}
                      durationFrames={circleDuration}
                      seed={202}
                      nonScalingStroke
                    />
                  </svg>
                </div>
              )}
            </div>
          </div>

          <div style={CAPTION_STAGE_STYLE}>
            <LiveWordHighlighter
              displayText={scene.displayText}
              sceneWords={sceneWords}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="display"
              fontSize={58}
              surface="dark"
            />
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Archetype 5 (`twist-card`):
 * Torn parchment brain/balance collage with an animated crimson brush strikethrough
 * slashing across the target word (`كسلك`) synced directly to its word timestamp.
 */
export const TwistCardScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette } = BRAND_CONFIG;

  const cardEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 165, mass: 0.8 },
  });

  const strikeWord = scene.strikeWord || "كسلك";
  const strikeSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        strikeWord,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.32,
        14,
      ),
    [strikeWord, sceneWords, sceneStartFrame, sceneDurationFrames],
  );
  const localStrikeStart = Math.max(8, strikeSpan.startFrame - sceneStartFrame);
  const slashProgress = interpolate(
    frame,
    [localStrikeStart, localStrikeStart + Math.max(8, Math.round(0.32 * fps))],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );
  const strikeShake =
    frame >= localStrikeStart && frame <= localStrikeStart + 5
      ? Math.sin((frame - localStrikeStart) * 2.5) * 3.5
      : 0;

  const revealSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        "استهلك مكافأتك",
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.54,
        18,
      ),
    [sceneWords, sceneStartFrame, sceneDurationFrames],
  );
  const localRevealStart = Math.max(localStrikeStart + 6, revealSpan.startFrame - sceneStartFrame - 2);
  const revealEnter = spring({
    frame: Math.max(0, frame - localRevealStart),
    fps,
    config: { damping: 13, stiffness: 190, mass: 0.75 },
  });

  const timeSec = frame / Math.max(1, fps);
  const scaleRock = Math.sin(timeSec * 2.1) * 1.4 * cardEnter;
  const headlinePrefix = scene.quoteText || "المشكلة ليست في";
  const revealSubline = scene.secondaryText || "عقلك استهلك مكافأتك قبل أن تبدأ";
  const badgeLabel = scene.stampText || "التفسير النفسي";

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor="rgba(185, 28, 28, 0.19)"
          spotlightY="42%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={300}
            height={740}
            rotate="2.3deg"
            opacity={0.13}
            accentColor={palette.crimson}
          />
          <TornParchmentLayer
            top={520}
            height={380}
            rotate="-2.0deg"
            opacity={0.09}
            accentColor={palette.gold}
            left={35}
            right={35}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox>
          <div style={HERO_CARD_STAGE_STYLE}>
            <div
              style={{
                position: "relative",
                width: "100%",
                maxWidth: 868,
                padding: "32px 36px 30px",
                backgroundColor: palette.parchment,
                backgroundImage:
                  "repeating-linear-gradient(0deg, rgba(20,20,20,0.055) 0px, rgba(20,20,20,0.055) 1px, transparent 1px, transparent 42px)",
                clipPath:
                  "polygon(1% 2%, 21% 0%, 46% 2%, 74% 0%, 98% 2%, 100% 97%, 81% 100%, 54% 97%, 26% 100%, 2% 98%, 0% 95%)",
                boxShadow:
                  "0 30px 64px rgba(0,0,0,0.82), 10px 10px 0px rgba(185, 28, 28, 0.65)",
                rotate: `${(0.8 + (1 - cardEnter) * -3).toFixed(2)}deg`,
                translate: `${strikeShake.toFixed(1)}px ${((1 - cardEnter) * 44).toFixed(1)}px`,
                scale: `${(0.92 + cardEnter * 0.08).toFixed(4)}`,
                opacity: Math.min(1, cardEnter * 1.4),
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 18,
              }}
            >
              <KraftPaperTape
                width={148}
                height={36}
                rotate={-5}
                delayFrames={2}
                style={{ top: -16, left: "39%" }}
              />

              <div
                dir="rtl"
                lang="ar"
                style={{
                  width: "100%",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  borderBottom: "2px solid rgba(20,20,20,0.14)",
                  paddingBottom: 12,
                }}
              >
                <span
                  style={{
                    padding: "6px 18px",
                    backgroundColor: palette.crimson,
                    color: palette.parchment,
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 26,
                    fontWeight: 700,
                    lineHeight: 1.4,
                    wordSpacing: "0.05em",
                    borderRadius: 4,
                  }}
                >
                  {badgeLabel}
                </span>
                <span
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 25,
                    fontWeight: 700,
                    color: "rgba(20, 20, 20, 0.68)",
                  }}
                >
                  وهم الدوبامين
                </span>
              </div>

              {/* Brain & Balance Engraving */}
              <div
                style={{
                  width: "100%",
                  height: 365,
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "center",
                  rotate: `${scaleRock.toFixed(2)}deg`,
                }}
              >
                <PaperCutout
                  src={resolvedAssets.heroCutout}
                  motif={resolvedAssets.heroMotif || "scale"}
                  delayFrames={2}
                  maxWidth={435}
                  maxHeight={355}
                  shadowDepth="medium"
                />
              </div>

              {/* Bold Crimson Strikethrough across Strike Word */}
              <div
                dir="rtl"
                lang="ar"
                style={{
                  width: "100%",
                  backgroundColor: "rgba(20, 19, 17, 0.06)",
                  borderRight: `6px solid ${palette.crimson}`,
                  borderRadius: 4,
                  padding: "18px 24px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 10,
                  textAlign: "center",
                }}
              >
                <div
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: 44,
                    fontWeight: 700,
                    color: palette.ink,
                    lineHeight: 1.5,
                    wordSpacing: "0.05em",
                  }}
                >
                  <span>{headlinePrefix} </span>
                  <span
                    style={{
                      position: "relative",
                      display: "inline-block",
                      paddingInline: 12,
                      color: slashProgress > 0.3 ? "rgba(20, 20, 20, 0.45)" : palette.ink,
                    }}
                  >
                    {strikeWord}
                    {slashProgress > 0.02 ? (
                      <svg
                        viewBox="0 0 180 60"
                        preserveAspectRatio="none"
                        style={{
                          position: "absolute",
                          inset: "-8% -10%",
                          width: "120%",
                          height: "116%",
                          pointerEvents: "none",
                          overflow: "visible",
                        }}
                      >
                        <path
                          d="M174 26 Q90 36 6 24"
                          fill="none"
                          stroke={palette.crimson}
                          strokeWidth={8.5}
                          strokeLinecap="round"
                          pathLength={1}
                          strokeDasharray={slashProgress >= 0.995 ? undefined : "1 1"}
                          strokeDashoffset={slashProgress >= 0.995 ? undefined : 1 - slashProgress}
                        />
                        <path
                          d="M168 38 Q92 24 12 37"
                          fill="none"
                          stroke={palette.crimson}
                          strokeWidth={5.5}
                          strokeLinecap="round"
                          opacity={0.78}
                          pathLength={1}
                          strokeDasharray={slashProgress >= 0.995 ? undefined : "1 1"}
                          strokeDashoffset={
                            slashProgress >= 0.995
                              ? undefined
                              : 1 - Math.max(0, (slashProgress - 0.25) / 0.75)
                          }
                        />
                      </svg>
                    ) : null}
                  </span>
                </div>

                <div
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 33,
                    fontWeight: 700,
                    color: "#7F1D1D",
                    lineHeight: 1.48,
                    opacity: frame >= localRevealStart - 1 ? Math.min(1, revealEnter * 1.4) : 0,
                    translate: `0px ${frame >= localRevealStart - 1 ? ((1 - revealEnter) * 14).toFixed(1) : "14.0"}px`,
                  }}
                >
                  {revealSubline}
                </div>
              </div>
            </div>
          </div>

          <div style={CAPTION_STAGE_STYLE}>
            <LiveWordHighlighter
              displayText={scene.displayText}
              sceneWords={sceneWords}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="body"
              fontSize={58}
              surface="dark"
            />
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Archetype 6 (`signature-outro`):
 * High-contrast dark obsidian finale with animated crimson ink brush underline beneath
 * the target punchline and the refined `أَثَر` (`@athar.doc`) stamp settling below
 * (without duplicate bottom LiveWordHighlighter captions).
 */
export const SignatureOutroScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, channelName, channelHandle } = BRAND_CONFIG;

  const statementEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 175, mass: 0.8 },
  });

  const highlightPhrase = scene.highlightPhrase || "أول خمس دقائق";
  const brushSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        highlightPhrase,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.45,
        Math.round(0.65 * fps),
      ),
    [highlightPhrase, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const brushStart = Math.max(6, brushSpan.startFrame - sceneStartFrame);
  const brushEnd = Math.max(brushStart + 10, brushSpan.endFrame - sceneStartFrame);
  const brushProgress = interpolate(frame, [brushStart, brushEnd], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });

  const stampSettleStart = Math.max(6, Math.round(sceneDurationFrames * 0.18));
  const stampEnter = spring({
    frame: Math.max(0, frame - stampSettleStart),
    fps,
    config: { damping: 13, stiffness: 195, mass: 0.78 },
  });

  const quoteSource = scene.quoteText || scene.displayText;
  const { line1Parts, line2Parts, hasLine2 } = useMemo(() => {
    const { line1, line2 } = splitQuoteIntoTwoLines(quoteSource);
    return {
      line1Parts: matchHighlightInLine(line1, highlightPhrase),
      line2Parts: line2 ? matchHighlightInLine(line2, highlightPhrase) : null,
      hasLine2: Boolean(line2),
    };
  }, [quoteSource, highlightPhrase]);

  const renderOutroLine = (parts: HighlightMatchParts) => (
    <>
      {parts.prefixWords.length > 0 ? <span>{parts.prefixWords.join(" ")} </span> : null}
      {parts.matchWords.length > 0 ? (
        <span
          style={{
            position: "relative",
            display: "inline-block",
            paddingInline: 8,
            color: brushProgress > 0.25 ? "#FFFFFF" : palette.parchment,
          }}
        >
          {parts.matchWords.join(" ")}
          {brushProgress > 0.02 ? (
            <svg
              viewBox="0 0 320 26"
              preserveAspectRatio="none"
              style={{
                position: "absolute",
                left: -6,
                right: -6,
                bottom: -10,
                width: "calc(100% + 12px)",
                height: 20,
                pointerEvents: "none",
                overflow: "visible",
              }}
            >
              <path
                d="M312 10 Q165 4 8 14"
                fill="none"
                stroke={palette.crimson}
                strokeWidth={9}
                strokeLinecap="round"
                pathLength={1}
                strokeDasharray={brushProgress >= 0.995 ? undefined : "1 1"}
                strokeDashoffset={brushProgress >= 0.995 ? undefined : 1 - brushProgress}
              />
              <path
                d="M298 18 Q160 12 22 20"
                fill="none"
                stroke={palette.gold}
                strokeWidth={3.5}
                strokeLinecap="round"
                opacity={0.8}
                pathLength={1}
                strokeDasharray={brushProgress >= 0.995 ? undefined : "1 1"}
                strokeDashoffset={
                  brushProgress >= 0.995
                    ? undefined
                    : 1 - Math.max(0, (brushProgress - 0.2) / 0.8)
                }
              />
            </svg>
          ) : null}
        </span>
      ) : null}
      {parts.suffixWords.length > 0 ? <span> {parts.suffixWords.join(" ")}</span> : null}
    </>
  );

  const eyebrowLabel = scene.stampText || "خلاصة الأثر";

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor="rgba(201, 154, 46, 0.16)"
          spotlightY="36%"
          gridOpacity={0.045}
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={310}
            height={520}
            rotate="-1.6deg"
            opacity={0.07}
            accentColor={palette.gold}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox>
          {/* Centered High-Contrast Obsidian Finale Statement */}
          <div
            style={{
              position: "absolute",
              top: 230,
              height: 590,
              left: 0,
              right: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 32,
              opacity: Math.min(1, statementEnter * 1.35),
              translate: `0px ${((1 - statementEnter) * 26).toFixed(1)}px`,
            }}
          >
            <div
              dir="rtl"
              lang="ar"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 14,
              }}
            >
              <span
                style={{
                  width: 44,
                  height: 2,
                  backgroundColor: palette.gold,
                  opacity: 0.75,
                }}
              />
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 28,
                  fontWeight: 700,
                  color: palette.gold,
                  wordSpacing: "0.06em",
                }}
              >
                {eyebrowLabel}
              </span>
              <span
                style={{
                  width: 44,
                  height: 2,
                  backgroundColor: palette.gold,
                  opacity: 0.75,
                }}
              />
            </div>

            <div
              dir="rtl"
              lang="ar"
              style={{
                maxWidth: 850,
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: 54,
                fontWeight: 700,
                lineHeight: 1.78,
                color: palette.parchment,
                textAlign: "center",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 14,
                textShadow: "0 6px 26px rgba(0, 0, 0, 0.75)",
              }}
            >
              <div>{renderOutroLine(line1Parts)}</div>
              {hasLine2 && line2Parts ? <div>{renderOutroLine(line2Parts)}</div> : null}
            </div>
          </div>

          {/* Refined Bottom Editorial Brand Stamp (`أَثَر` + `@athar.doc`) */}
          <div
            style={{
              position: "absolute",
              top: 865,
              bottom: 85,
              left: 0,
              right: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <div
              dir="rtl"
              lang="ar"
              style={{
                display: "inline-flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 8,
                padding: "22px 58px 24px",
                backgroundColor: "rgba(24, 22, 19, 0.96)",
                backgroundImage:
                  "radial-gradient(circle at 50% 45%, rgba(201, 154, 46, 0.14) 0%, rgba(24, 22, 19, 0) 75%)",
                border: `2px solid rgba(201, 154, 46, 0.82)`,
                borderTop: `4px solid ${palette.crimson}`,
                borderRadius: 8,
                boxShadow: "0 20px 52px rgba(0,0,0,0.85), 0 0 28px rgba(201, 154, 46, 0.16)",
                opacity: Math.min(1, stampEnter * 1.45),
                scale: `${(0.88 + stampEnter * 0.12).toFixed(4)}`,
                translate: `0px ${((1 - stampEnter) * 20).toFixed(1)}px`,
              }}
            >
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.accent,
                  fontSize: 58,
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
                  fontSize: 22,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  color: palette.gold,
                }}
              >
                {channelHandle || "@athar.doc"}
              </span>
            </div>
          </div>
        </SafeZoneBox>
      }
    />
  );
};
