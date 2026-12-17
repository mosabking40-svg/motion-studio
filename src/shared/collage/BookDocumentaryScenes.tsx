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
  WordPopCaptionStage,
  findPhraseFrameSpan,
  normalizeArabicDisplayCopy,
  normalizeArabicToken,
  toConciseCardHeadline,
  useCaptionLayer,
} from "./ArabicKineticText";
import { BookCoverFrame, KraftPaperTape, PaperCutout } from "./PaperCutout";
import { ParallaxStage } from "./ParallaxStage";
import { BrushStrokeHighlight, InkStrike, InkUnderline } from "./RedInkMarks";
import { RoughAnnotation } from "./RoughAnnotation";
import { SafeZoneBox } from "./SafeZoneBox";
import { useMicroPulse } from "./timingUtils";
import { useChannelHandle, useTheme } from "./ThemeContext";
import type { SceneTemplateProps } from "./SceneArchetypes";
import {
  EditorialBackdrop,
  TornParchmentLayer,
  resolveHeroCutoutAnnotation,
} from "./SceneArchetypes";

export { KraftPaperTape };

/**
 * Distressed ink rubber-stamp badge with kinetic thud overshoot.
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
  color,
  fontSize = 30,
  style,
}) => {
    const frame = useCurrentFrame();
    const { fps } = useVideoConfig();
    const theme = useTheme();
    const stampColor = color ?? theme.crimson;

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

    const badgeTextColor =
      stampColor === theme.crimson ? "#FCA5A5" : stampColor;

    return (
      <div
        dir="rtl"
        lang="ar"
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "8px 24px",
          border: `3px solid ${stampColor}`,
          borderRadius: 6,
          backgroundColor: "rgba(15, 14, 13, 0.94)",
          boxShadow: `inset 0 0 0 1.5px rgba(212, 175, 55, 0.28), 0 10px 24px rgba(0,0,0,0.68)`,
          transform: `rotate(${rotate}deg) scale(${impactScale.toFixed(4)})`,
          opacity: Math.min(0.96, slam * 1.4),
          pointerEvents: "none",
          ...style,
        }}
      >
        <span
          style={{
            fontFamily: ARABIC_FONT_FAMILIES.body,
            fontSize,
            fontWeight: 700,
            color: badgeTextColor,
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
 * Hand-drawn ink connector linking author portrait card directly to torn book-page quote card.
 */
const AnimatedInkConnector: React.FC<{
  startFrame: number;
  durationFrames?: number;
  color?: string;
}> = ({
  startFrame,
  durationFrames,
  color,
}) => {
    const frame = useCurrentFrame();
    const { fps } = useVideoConfig();
    const theme = useTheme();
    const inkColor = color ?? theme.crimson;
    const minDur = Math.max(6, durationFrames ?? Math.round(0.52 * fps));
    const progress = interpolate(
      frame,
      [startFrame, startFrame + minDur],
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
          stroke: inkColor,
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
        { seed: 404, stroke: inkColor, strokeWidth: 5.5, disableMultiStroke: true },
      );
      const arrowLeft = gen.line(400, 96, 384, 79, {
        seed: 405,
        stroke: inkColor,
        strokeWidth: 5,
        disableMultiStroke: true,
      });
      const arrowRight = gen.line(400, 96, 417, 81, {
        seed: 406,
        stroke: inkColor,
        strokeWidth: 5,
        disableMultiStroke: true,
      });
      return {
        main: gen.toPaths(curve),
        tips: [...gen.toPaths(arrowLeft), ...gen.toPaths(arrowRight)],
      };
    }, [inkColor]);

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
          <circle cx={520} cy={4} r={7} fill={inkColor} opacity={0.95} />
        ) : null}
        {pathInfos.main.map((p, idx) => {
          const done = progress >= 0.995;
          return (
            <path
              key={idx}
              d={p.d}
              pathLength={1}
              fill="none"
              stroke={inkColor}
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
                stroke={inkColor}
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
 * - Top >= 86 inside SafeZoneBox (`y >= 236px` from top edge, cleanly clear of the 114px dossier badge & 155px progress bar)
 * - Word-Pop fixed caption overlay sits cleanly below `bottom: 245` inside SafeZoneBox
 */
const HERO_CARD_STAGE_STYLE: React.CSSProperties = {
  position: "absolute",
  top: 196,
  bottom: 24,
  left: 0,
  right: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
};

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const PROMPT_NOISE_RE =
  /\b(archival|engraving|vintage|19th[- ]century|hardcover|book cover|illustration|prompt|placeholder|fallback|monochrome|halftone|portrait)\b/i;

const hasArabicLetters = (text: string): boolean => ARABIC_CHAR_RE.test(text);

const normalizeArabicCardTypos = (text: string): string =>
  normalizeArabicDisplayCopy(text)
    .replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/(^|\s)تطبيق\s+العملي(?=\s|$)/g, "$1التطبيق العملي")
    .replace(/\s+/g, " ")
    .trim();

const sanitizeArabicCardLabel = (
  raw: string | undefined,
  fallback: string,
  allowNumericFormula = false,
): string => {
  const cleaned = normalizeArabicCardTypos(raw || "");
  if (!cleaned) return fallback;
  if (PROMPT_NOISE_RE.test(cleaned)) return fallback;
  if (hasArabicLetters(cleaned)) return cleaned;
  if (allowNumericFormula && /^[0-9A-Za-z:%→+\-.\s/]+$/.test(cleaned)) {
    return cleaned;
  }
  return fallback;
};

const resolveArabicBookTitle = (scene: SceneTemplateProps["scene"]): string => {
  const direct = sanitizeArabicCardLabel(scene.bookTitle, "");
  if (direct) return direct;

  const display = normalizeArabicCardTypos(scene.displayText || "");
  const bookMatch = /(?:في\s+)?كتاب\s+([^\s،.؛:!؟]+(?:\s+[^\s،.؛:!؟]+){0,3})/.exec(display);
  if (bookMatch?.[1] && hasArabicLetters(bookMatch[1])) {
    return `كتاب ${bookMatch[1].trim()}`;
  }

  const secondary = sanitizeArabicCardLabel(scene.secondaryText, "");
  if (secondary) return secondary;

  return "ملف الكتاب";
};

/** Renders Arabic lines while keeping ASCII numbers/Latin formulas inside dir="ltr" spans. */
const renderArabicSafeText = (text: string): React.ReactNode => {
  const parts = text.split(/([A-Za-z0-9]+(?:[:.%→x-][A-Za-z0-9]+)*)/g);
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

const splitQuoteIntoBullets = (quoteText: string, explicitSteps?: string[]): string[] => {
  if (explicitSteps && explicitSteps.length >= 2) {
    const cleaned = explicitSteps
      .map((s) => normalizeArabicCardTypos(s))
      .filter(Boolean)
      .slice(0, 3);
    if (cleaned.length >= 2) return cleaned;
  }

  const clean = quoteText.trim();
  if (clean.includes("\n")) {
    const lines = clean
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length >= 2) {
      return lines.slice(0, 3);
    }
  }

  // Split multi-clause quotes at natural Arabic punctuation boundaries
  const clauses = clean
    .split(/(?<=[،؛.!؟])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length >= 2) {
    return clauses.slice(0, 3);
  }

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= 5) {
    return [clean];
  }
  const mid = Math.ceil(words.length / 2);
  return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")];
};

const splitQuoteIntoTwoLines = (quoteText: string): { line1: string; line2: string } => {
  const bullets = splitQuoteIntoBullets(quoteText);
  if (bullets.length <= 1) return { line1: bullets[0] || "", line2: "" };
  return { line1: bullets[0], line2: bullets.slice(1).join(" ") };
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
 * Progressively reveals 2–3 quote/analysis bullets synced to narration, ensuring the final
 * warning/key quote bullet animates onto the card during the second half of the scene with
 * a sweeping crimson/gold RTL highlighter.
 */
const AnimatedHighlighterSweep: React.FC<{
  bullets: string[];
  highlightPhrase?: string;
  bulletStartFrames: number[];
  startFrame: number;
  endFrame: number;
  colorVariant?: "crimson" | "gold";
}> = ({
  bullets,
  highlightPhrase,
  bulletStartFrames,
  startFrame,
  endFrame,
  colorVariant = "crimson",
}) => {
    const frame = useCurrentFrame();
    const { fps } = useVideoConfig();
    const palette = useTheme();

    const minSweepFrames = Math.max(8, Math.round(0.32 * fps));
    const sweepProgress = interpolate(
      frame,
      [startFrame, Math.max(startFrame + minSweepFrames, endFrame)],
      [0, 1],
      {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.out(Easing.cubic),
      },
    );

    const { parsedBullets, quoteFontSize } = useMemo(() => {
      const cleanBullets = bullets.filter(Boolean);
      const maxLen = Math.max(12, ...cleanBullets.map((b) => b.length));
      let matchedAny = false;
      const items = cleanBullets.map((line) => {
        const parts = matchHighlightInLine(line, highlightPhrase);
        if (parts.matchWords.length > 0) matchedAny = true;
        return parts;
      });

      // Guarantee the warning/key quote highlight always lands on the final bullet if no explicit match succeeded
      if (!matchedAny && items.length > 0) {
        const lastIdx = items.length - 1;
        const lastWords = cleanBullets[lastIdx].trim().split(/\s+/).filter(Boolean);
        const highlightCount = lastWords.length >= 4 ? 3 : Math.min(2, lastWords.length);
        items[lastIdx] = {
          prefixWords: lastWords.slice(0, Math.max(0, lastWords.length - highlightCount)),
          matchWords: lastWords.slice(Math.max(0, lastWords.length - highlightCount)),
          suffixWords: [],
        };
      }

      return {
        parsedBullets: items,
        quoteFontSize: cleanBullets.length >= 3 ? (maxLen > 34 ? 34 : 38) : maxLen > 32 ? 40 : 44,
      };
    }, [bullets, highlightPhrase]);

    const markerGradient =
      colorVariant === "gold"
        ? "linear-gradient(95deg, rgba(212,175,55,0.28) 0%, rgba(245,158,11,0.42) 100%)"
        : "linear-gradient(95deg, rgba(220,38,38,0.34) 0%, rgba(220,38,38,0.48) 55%, rgba(212,175,55,0.34) 100%)";
    const accentStroke = colorVariant === "gold" ? palette.gold : palette.crimson;

    const renderLine = (parts: HighlightMatchParts) => (
      <>
        {parts.prefixWords.length > 0 ? <span>{parts.prefixWords.join(" ")} </span> : null}
        {parts.matchWords.length > 0 ? (
          <span
            style={{
              position: "relative",
              display: "inline-block",
              padding: "2px 8px",
              marginInline: 2,
            }}
          >
            {/* RTL sweeping highlighter wash behind parchment text */}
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
                color: sweepProgress > 0.35 ? "#FDE68A" : palette.parchment,
              }}
            >
              {parts.matchWords.join(" ")}
            </span>
          </span>
        ) : null}
        {parts.suffixWords.length > 0 ? <span> {parts.suffixWords.join(" ")}</span> : null}
      </>
    );

    return (
      <div
        dir="rtl"
        lang="ar"
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.display,
          fontSize: quoteFontSize,
          fontWeight: 700,
          lineHeight: 1.68,
          wordSpacing: "0.04em",
          color: palette.parchment,
          textAlign: "center",
          paddingBlock: 4,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: parsedBullets.length >= 3 ? 10 : 8,
        }}
      >
        {parsedBullets.map((parts, idx) => {
          const trigger = bulletStartFrames[idx] ?? (idx === 0 ? Math.round(0.26 * fps) : Math.max(Math.round(0.6 * fps), idx * Math.round(1.5 * fps)));
          const enter = spring({
            frame: Math.max(0, frame - trigger),
            fps,
            config: { damping: 12, stiffness: 200, mass: 0.75 },
          });
          const visible = idx === 0 || frame >= Math.max(0, trigger - 1);
          const itemScale = idx === 0 ? 1 : 0.92 + enter * 0.08;
          const isLast = idx === parsedBullets.length - 1 && parsedBullets.length > 1;
          const hasHighlight = parts.matchWords.length > 0;
          const bulletAccentColor = isLast || hasHighlight ? palette.crimson : palette.gold;

          return (
            <div
              key={idx}
              style={{
                display: "inline-flex",
                alignItems: "baseline",
                justifyContent: "center",
                gap: 10,
                opacity: visible ? Math.min(1, enter * 1.45) : 0,
                translate: `0px ${visible ? ((1 - enter) * 16).toFixed(1) : "16.0"}px`,
                scale: `${visible ? itemScale.toFixed(4) : "0.9200"}`,
              }}
            >
              {parsedBullets.length > 1 ? (
                <span
                  aria-hidden
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: "50%",
                    backgroundColor: bulletAccentColor,
                    flexShrink: 0,
                    transform: "translateY(-4px)",
                    opacity: 0.85,
                  }}
                />
              ) : null}
              <span>{renderLine(parts)}</span>
            </div>
          );
        })}
      </div>
    );
  };

/**
 * Live checkmark & pin pop badge for practical real-world action cards.
 */
const LiveCheckmarkPinPop: React.FC<{ triggerFrame: number }> = ({ triggerFrame }) => {
  const frame = useCurrentFrame();
  const palette = useTheme();
  const { fps } = useVideoConfig();

  const pop = spring({
    frame: Math.max(0, frame - triggerFrame),
    fps,
    config: { damping: 10, stiffness: 220, mass: 0.7 },
  });
  const checkStart = triggerFrame + Math.max(2, Math.round(0.1 * fps));
  const checkEnd = triggerFrame + Math.max(6, Math.round(0.46 * fps));
  const checkDraw = interpolate(frame, [checkStart, checkEnd], [0, 1], {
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
  const palette = useTheme();
  const microPulse = useMicroPulse(sceneDurationFrames, 1);
  const timeSec = frame / Math.max(1, fps);
  const tiltX = 2.0 + Math.sin(timeSec * 0.62) * 1.1;
  const tiltY = -1.8 + Math.cos(timeSec * 0.5) * 1.3;

  const slideEnter = spring({
    frame,
    fps,
    config: { damping: 13, stiffness: 150, mass: 0.85 },
  });

  const stampFrame = Math.min(Math.round(0.32 * fps), Math.round(sceneDurationFrames * 0.16));
  const stampElapsed = frame - stampFrame;
  const stampWindow = Math.max(3, Math.round(0.16 * fps));
  const stampThudShakeX =
    stampElapsed >= 0 && stampElapsed <= stampWindow
      ? Math.sin((stampElapsed / stampWindow) * Math.PI * 3.8) * (1 - stampElapsed / stampWindow) * 4.5
      : 0;

  const arabicBookTitle = useMemo(() => resolveArabicBookTitle(scene), [scene]);
  const stampLabel = sanitizeArabicCardLabel(scene.stampText, "المصدر");
  const dossierSubtitle = sanitizeArabicCardLabel(
    scene.bookSubtitle || scene.secondaryText,
    "ملف الكتاب",
  );

  const titleSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        arabicBookTitle,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.38,
        undefined,
        fps,
      ),
    [arabicBookTitle, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const titleHighlightStart = Math.max(Math.round(0.2 * fps), Math.min(Math.round(sceneDurationFrames * 0.45), titleSpan.startFrame - sceneStartFrame));
  const titleHighlightProgress = interpolate(
    frame,
    [titleHighlightStart, titleHighlightStart + Math.max(10, Math.round(0.45 * fps))],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );
  const underlineStart = Math.max(Math.round(0.32 * fps), titleSpan.startFrame - sceneStartFrame);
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

  const slowDrift = interpolate(frame, [0, Math.max(Math.round(fps), sceneDurationFrames)], [1.0, 1.055], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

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
          focalPoint={scene.focalPoint ?? scene.focal_point}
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
          <div
            style={{
              ...HERO_CARD_STAGE_STYLE,
              top: 64,
              bottom: 215,
            }}
          >
            {/* 3D Tilted Obsidian Book Collector Case (~15% larger, crisp full-color 2:3 cover) */}
            <div
              style={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: "26px 34px 24px",
                backgroundColor: "rgba(15, 14, 13, 0.95)",
                backgroundImage: [
                  "radial-gradient(circle at 50% 34%, rgba(212, 175, 55, 0.16) 0%, rgba(15, 14, 13, 0) 64%)",
                  "repeating-linear-gradient(0deg, rgba(243,239,230,0.035) 0px, rgba(243,239,230,0.035) 1px, transparent 1px, transparent 36px)",
                ].join(", "),
                borderRadius: 12,
                border: `1.5px solid rgba(212, 175, 55, 0.48)`,
                boxShadow:
                  "0 34px 74px rgba(0,0,0,0.88), 0 0 36px rgba(212, 175, 55, 0.18)",
                transform: `perspective(1200px) rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg) rotate(${(-2.0 + (1 - slideEnter) * -3.5).toFixed(2)}deg) translate3d(${(stampThudShakeX + (1 - slideEnter) * 90).toFixed(1)}px, ${((1 - slideEnter) * 44).toFixed(1)}px, 0px) scale(${(slowDrift * lateZoomPulse * microPulse.scale * (0.9 + slideEnter * 0.1)).toFixed(4)})`,
                opacity: Math.min(1, slideEnter * 1.4),
              }}
            >
              {/* Kraft tape strips pinning top corners */}
              <KraftPaperTape
                width={154}
                height={40}
                rotate={-19}
                delayFrames={Math.round(0.07 * fps)}
                style={{ top: -20, left: -26 }}
              />
              <KraftPaperTape
                width={142}
                height={38}
                rotate={17}
                delayFrames={Math.round(0.16 * fps)}
                style={{ top: -18, right: -24 }}
              />

              {/* Crimson Ink Stamp Badge — positioned cleanly in dedicated top header row above cover */}
              {stampLabel ? (
                <div
                  style={{
                    width: "100%",
                    display: "flex",
                    justifyContent: "flex-start",
                    marginBottom: 14,
                    zIndex: 30,
                  }}
                >
                  <InkStampBadge
                    text={stampLabel}
                    triggerFrame={stampFrame}
                    rotate={-4}
                    fontSize={32}
                  />
                </div>
              ) : null}

              {/* Book Cover Graphic: elevated cleanly above bottom caption zone with ZERO duplicated text */}
              <BookCoverFrame
                bookCoverSrc={resolvedAssets.bookCoverPath}
                fallbackCutoutSrc={resolvedAssets.heroCutout}
                bookTitle={arabicBookTitle}
                bookSubtitle={dossierSubtitle}
                width={resolvedAssets.bookCoverPath ? 336 : 368}
                height={resolvedAssets.bookCoverPath ? 504 : 552}
                delayFrames={0}
                annotation={heroAnnotation}
              />

              {/* Show below-cover metadata ONLY when using an image cover (never duplicate the typographic cover's own text) */}
              {resolvedAssets.bookCoverPath ? (
                <>
                  <div
                    dir="rtl"
                    lang="ar"
                    style={{
                      position: "relative",
                      marginTop: 14,
                      padding: "7px 26px 9px",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      textAlign: "center",
                    }}
                  >
                    <span
                      aria-hidden
                      style={{
                        position: "absolute",
                        inset: 0,
                        backgroundImage:
                          "linear-gradient(95deg, rgba(220,38,38,0.34) 0%, rgba(212,175,55,0.42) 52%, rgba(220,38,38,0.28) 100%)",
                        borderRadius: 6,
                        borderBottom: `3px solid ${palette.gold}`,
                        clipPath: `inset(0 0 0 ${((1 - titleHighlightProgress) * 100).toFixed(1)}%)`,
                        pointerEvents: "none",
                      }}
                    />
                    <span
                      style={{
                        position: "relative",
                        fontFamily: ARABIC_FONT_FAMILIES.display,
                        fontSize: arabicBookTitle.length > 22 ? 32 : 36,
                        fontWeight: 700,
                        color: "#FFFFFF",
                        lineHeight: 1.38,
                        textShadow: "0 4px 16px rgba(0, 0, 0, 0.9)",
                      }}
                    >
                      {arabicBookTitle}
                    </span>
                  </div>

                  {dossierSubtitle && dossierSubtitle !== arabicBookTitle ? (
                    <div
                      dir="rtl"
                      lang="ar"
                      style={{
                        position: "relative",
                        marginTop: 4,
                        padding: "4px 20px 8px",
                        display: "inline-flex",
                        flexDirection: "column",
                        alignItems: "center",
                      }}
                    >
                      <span
                        style={{
                          fontFamily: ARABIC_FONT_FAMILIES.body,
                          fontSize: 27,
                          fontWeight: 700,
                          color: "rgba(243, 239, 230, 0.9)",
                          lineHeight: 1.4,
                          wordSpacing: "0.06em",
                        }}
                      >
                        {dossierSubtitle}
                      </span>
                      <InkUnderline
                        progress={underlineProgress}
                        variant="double"
                        color={palette.crimson}
                        style={{ width: "100%", height: 14, marginTop: 4 }}
                      />
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>

          {/* Live Synced Word-Pop Arabic Narration Beat (Safe Zone) */}
          <WordPopCaptionStage
            displayText={scene.displayText}
            sceneWords={sceneWords}
            wordTimings={scene.word_timings}
            sceneId={scene.id}
            sceneStartFrame={sceneStartFrame}
            sceneDurationFrames={sceneDurationFrames}
            highlightWords={scene.highlightWords}
            fontRole="display"
            fontSize={scene.displayText.trim().split(/\s+/).length > 6 ? 54 : 60}
          />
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
  const palette = useTheme();
  const microPulse = useMicroPulse(sceneDurationFrames, 2);

  const portraitEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 155, mass: 0.85 },
  });

  const quoteCardEnter = spring({
    frame: Math.max(0, frame - Math.round(0.2 * fps)),
    fps,
    config: { damping: 14, stiffness: 155, mass: 0.85 },
  });

  const { suppressInSceneCaptions } = useCaptionLayer();
  const rawQuoteText = scene.quoteText || scene.displayText;
  const quoteText =
    suppressInSceneCaptions && (!scene.steps || scene.steps.length === 0)
      ? toConciseCardHeadline(scene.quoteText || scene.displayText, scene.displayText, 6) ||
        rawQuoteText
      : rawQuoteText;
  const bullets = useMemo(
    () => splitQuoteIntoBullets(quoteText, scene.steps),
    [quoteText, scene.steps],
  );
  const lastBulletText = bullets[bullets.length - 1] || quoteText;

  // Reveal second/final bullet progressively during the second half of the scene (synced to narration)
  const line2Cue = scene.line2CuePhrase || (bullets.length > 1 ? bullets[1] : quoteText);
  const line2Span = useMemo(
    () =>
      findPhraseFrameSpan(
        line2Cue,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.52,
        undefined,
        fps,
      ),
    [line2Cue, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );

  // Sync highlighter sweep directly to the faster-whisper word timestamp for the target warning/key phrase
  const highlightTargetPhrase = scene.highlightPhrase || lastBulletText;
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
        0.64,
        undefined,
        fps,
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
        undefined,
        fps,
      ),
    [highlightLastWord, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );

  const bulletStartFrames = useMemo(() => {
    const b1Start = Math.round(0.26 * fps);
    if (bullets.length <= 1) return [b1Start];
    const halfMin = Math.max(Math.round(0.6 * fps), Math.round(sceneDurationFrames * 0.48));
    const halfMax = Math.max(halfMin + Math.round(0.2 * fps), Math.round(sceneDurationFrames * 0.72));
    const rawCueStart = Math.max(Math.round(0.52 * fps), line2Span.startFrame - sceneStartFrame - Math.round(0.07 * fps));
    const secondHalfStart = Math.max(halfMin, Math.min(halfMax, rawCueStart));

    if (bullets.length === 2) {
      return [b1Start, secondHalfStart];
    }
    const midStart = Math.max(
      Math.round(0.46 * fps),
      Math.min(secondHalfStart - Math.round(0.4 * fps), Math.round(sceneDurationFrames * 0.31)),
    );
    return [b1Start, midStart, secondHalfStart];
  }, [bullets.length, line2Span.startFrame, sceneStartFrame, sceneDurationFrames, fps]);

  const finalBulletStart = bulletStartFrames[bulletStartFrames.length - 1] ?? Math.round(0.26 * fps);
  const sweepMinStart = Math.max(
    finalBulletStart + Math.round(0.14 * fps),
    Math.round(sceneDurationFrames * 0.54),
  );
  const sweepMaxStart = Math.max(
    sweepMinStart + Math.round(0.14 * fps),
    Math.round(sceneDurationFrames * 0.78),
  );
  const localSweepStart = Math.max(
    sweepMinStart,
    Math.min(sweepMaxStart, phraseSpan.startFrame - sceneStartFrame),
  );
  const localSweepEnd = Math.min(
    Math.max(localSweepStart + Math.round(0.46 * fps), sceneDurationFrames - Math.round(0.26 * fps)),
    Math.max(localSweepStart + Math.round(0.52 * fps), Math.max(phraseSpan.endFrame, targetWordSpan.endFrame) - sceneStartFrame),
  );

  const sweepPulse =
    frame >= localSweepStart
      ? 1 +
      Math.sin(
        Math.min(
          Math.PI,
          ((frame - localSweepStart) / Math.max(Math.round(0.4 * fps), localSweepEnd - localSweepStart)) * Math.PI,
        ),
      ) *
      0.028
      : 1;
  const continuousPush = interpolate(
    frame,
    [0, Math.max(Math.round(fps), sceneDurationFrames)],
    [1.0, 1.045],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const timeSec = frame / Math.max(1, fps);
  const portraitBreathRot = Math.sin(timeSec * 1.8) * 1.15 * portraitEnter;

  const authorName = sanitizeArabicCardLabel(scene.authorName, "المؤلف");
  const authorRole =
    scene.authorRole !== undefined
      ? sanitizeArabicCardLabel(scene.authorRole, "")
      : sanitizeArabicCardLabel(scene.secondaryText, "مقتبس من كتاب");

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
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
          <div
            style={{
              ...HERO_CARD_STAGE_STYLE,
              top: 64,
              bottom: 215,
            }}
          >
            {/* Grouped Author Portrait -> Ink Connector -> Torn Book-Page Quote Cluster */}
            <div
              style={{
                width: "100%",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 0,
                scale: `${continuousPush.toFixed(4)}`,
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
                {/* Archival Monochrome Portrait Card (Dark Obsidian Collector Plate) */}
                <div
                  style={{
                    position: "relative",
                    width: 316,
                    padding: "16px 16px 18px",
                    backgroundColor: "rgba(15, 14, 13, 0.96)",
                    border: `2px solid rgba(212, 175, 55, 0.45)`,
                    borderRadius: 10,
                    boxShadow: "0 24px 52px rgba(0,0,0,0.84)",
                    transform: `rotate(${(2.2 + (1 - portraitEnter) * -5 + portraitBreathRot).toFixed(2)}deg) translate3d(0px, ${((1 - portraitEnter) * -28).toFixed(1)}px, 0px)`,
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
                    delayFrames={Math.round(0.07 * fps)}
                    style={{ top: -16, left: "28%" }}
                  />
                  <div
                    style={{
                      width: 280,
                      height: 280,
                      backgroundColor: "#141311",
                      border: "1.5px solid rgba(212, 175, 55, 0.25)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      overflow: "hidden",
                    }}
                  >
                    <PaperCutout
                      src={resolvedAssets.heroCutout}
                      motif="bust"
                      focalPoint={scene.focalPoint ?? scene.focal_point}
                      sceneDurationFrames={sceneDurationFrames}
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
                      color: palette.parchment,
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
                    {sanitizeArabicCardLabel(scene.dossierTag, "مقتبس موثوق")}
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
                startFrame={Math.round(0.26 * fps)}
                durationFrames={Math.max(12, Math.round(0.45 * fps))}
                color={palette.crimson}
              />

              {/* Row 3: Torn Obsidian Manuscript Excerpt Card + Synced Crimson Highlighter Sweep */}
              <div
                style={{
                  position: "relative",
                  width: "100%",
                  maxWidth: 868,
                  padding: "36px 38px 34px",
                  backgroundColor: "rgba(15, 14, 13, 0.95)",
                  backgroundImage: [
                    "radial-gradient(circle at 18% 22%, rgba(220, 38, 38, 0.14) 0%, rgba(15, 14, 13, 0) 60%)",
                    "repeating-linear-gradient(0deg, rgba(243,239,230,0.038) 0px, rgba(243,239,230,0.038) 1px, transparent 1px, transparent 44px)",
                  ].join(", "),
                  clipPath:
                    "polygon(1% 3%, 18% 0%, 41% 3%, 66% 0%, 89% 3%, 99% 1%, 100% 96%, 82% 100%, 58% 96%, 32% 100%, 10% 97%, 0% 99%)",
                  boxShadow: "0 28px 60px rgba(0,0,0,0.85)",
                  borderTop: `3.5px solid ${palette.crimson}`,
                  transform: `translate3d(0px, ${((1 - quoteCardEnter) * 28).toFixed(1)}px, 0px) scale(${(sweepPulse * microPulse.scale * (0.92 + quoteCardEnter * 0.08)).toFixed(4)})`,
                  opacity: Math.min(1, quoteCardEnter * 1.4),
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
                    color: "rgba(220, 38, 38, 0.32)",
                    lineHeight: 1,
                    pointerEvents: "none",
                  }}
                >
                  «
                </div>

                <AnimatedHighlighterSweep
                  bullets={bullets}
                  highlightPhrase={scene.highlightPhrase}
                  bulletStartFrames={bulletStartFrames}
                  startFrame={localSweepStart}
                  endFrame={localSweepEnd}
                  colorVariant={scene.highlighterColor || "crimson"}
                />
              </div>
            </div>
          </div>

          {/* Row 4: Synced Word-Pop Narration Subtitles (Safe Zone) */}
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
  const palette = useTheme();
  const microPulse = useMicroPulse(sceneDurationFrames, 3);

  const flipEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 165, mass: 0.8 },
  });

  const { suppressInSceneCaptions } = useCaptionLayer();
  const stampText = sanitizeArabicCardLabel(scene.stampText, "على أرض الواقع");
  const rawFieldAction = sanitizeArabicCardLabel(
    scene.fieldNoteAction || scene.secondaryText,
    "",
    true,
  );
  const fieldNoteAction = suppressInSceneCaptions
    ? toConciseCardHeadline(
        rawFieldAction || scene.displayText,
        scene.displayText,
        5,
      ) ||
      sanitizeArabicCardLabel(rawFieldAction, "تطبيق واقعي", true)
    : rawFieldAction ||
      sanitizeArabicCardLabel(
        scene.displayText || "",
        normalizeArabicCardTypos(scene.displayText || ""),
        true,
      );
  const fieldNoteLabel = sanitizeArabicCardLabel(
    scene.fieldNoteLabel,
    "خطوة التطبيق العملي",
  );

  // Pop the red stamp early as the first words hit
  const stampSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        stampText,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.05,
        undefined,
        fps,
      ),
    [stampText, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const stampFrame = Math.max(
    Math.round(0.066 * fps),
    Math.min(Math.round(0.32 * fps), stampSpan.startFrame - sceneStartFrame),
  );
  const stampElapsed = frame - stampFrame;
  const stampShakeWin = Math.max(3, Math.round(0.16 * fps));
  const stampShakeY =
    stampElapsed >= 0 && stampElapsed <= stampShakeWin
      ? Math.sin((stampElapsed / stampShakeWin) * Math.PI * 3.8) * (1 - stampElapsed / stampShakeWin) * 4.5
      : 0;

  // Sync illustration pop + gold underline to narration cue
  const illustrationCue =
    scene.illustrationCuePhrase ||
    scene.displayText.split(/[،؛:.]/)[0]?.trim() ||
    scene.displayText;
  const pillowSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        illustrationCue,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.34,
        undefined,
        fps,
      ),
    [illustrationCue, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const pillowPopStart = Math.max(Math.round(0.26 * fps), pillowSpan.startFrame - sceneStartFrame);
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
    return scene.displayText.split(/\s+/).slice(-3).join(" ");
  }, [scene.checkmarkCuePhrase, scene.displayText]);

  const pinSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        finalClauseTrigger,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.58,
        undefined,
        fps,
      ),
    [finalClauseTrigger, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const pinPopFrame = Math.max(Math.round(0.45 * fps), pinSpan.startFrame - sceneStartFrame);

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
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
          <div
            style={{
              ...HERO_CARD_STAGE_STYLE,
              top: 64,
              bottom: 215,
            }}
          >
            {/* Dark Obsidian Field Note Case (centered in sweet spot, zero beige slab) */}
            <div
              style={{
                position: "relative",
                width: "100%",
                maxWidth: 868,
                padding: "34px 36px 26px",
                backgroundColor: "rgba(15, 14, 13, 0.95)",
                backgroundImage: [
                  "radial-gradient(circle at 22% 18%, rgba(212, 175, 55, 0.14) 0%, rgba(15, 14, 13, 0) 60%)",
                  "repeating-linear-gradient(0deg, rgba(243,239,230,0.038) 0px, rgba(243,239,230,0.038) 1px, transparent 1px, transparent 42px)",
                  "linear-gradient(90deg, transparent 58px, rgba(220,38,38,0.28) 58px, rgba(220,38,38,0.28) 60px, transparent 60px)",
                ].join(", "),
                borderRadius: 10,
                border: `1.5px solid rgba(212, 175, 55, 0.44)`,
                boxShadow:
                  "0 32px 68px rgba(0,0,0,0.88), 0 0 32px rgba(212, 175, 55, 0.14)",
                transform: `perspective(1200px) rotateY(${((1 - flipEnter) * 26).toFixed(2)}deg) rotate(${(1.1 + (1 - flipEnter) * -3).toFixed(2)}deg) translate3d(0px, ${((1 - flipEnter) * 52 + stampShakeY).toFixed(1)}px, 0px) scale(${microPulse.scale.toFixed(4)})`,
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
                delayFrames={Math.round(0.07 * fps)}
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
                  borderBottom: `1.5px solid rgba(212, 175, 55, 0.25)`,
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
                    color: palette.gold,
                    lineHeight: 1.4,
                    wordSpacing: "0.06em",
                  }}
                >
                  {fieldNoteLabel}
                </span>
              </div>

              {/* Practical Illustration Cutout (hidden cleanly when absent — zero blank boxes) */}
              {resolvedAssets.heroCutout ? (
                <div
                  style={{
                    width: "100%",
                    height: 360,
                    display: "flex",
                    justifyContent: "center",
                    alignItems: "center",
                    transform: `translate3d(0px, ${pillowFloatY.toFixed(1)}px, 0px) rotate(${pillowFloatRot.toFixed(2)}deg) scale(${pillowPopPulse.toFixed(4)})`,
                  }}
                >
                  <PaperCutout
                    src={resolvedAssets.heroCutout}
                    alt={fieldNoteAction || fieldNoteLabel}
                    motif={resolvedAssets.heroMotif || "book"}
                    focalPoint={scene.focalPoint ?? scene.focal_point}
                    sceneDurationFrames={sceneDurationFrames}
                    delayFrames={Math.round(0.13 * fps)}
                    rotation={-1.5}
                    maxWidth={440}
                    maxHeight={350}
                    shadowDepth="medium"
                  />
                </div>
              ) : null}

              {/* Bold Practical Everyday Example + Live Checkmark Pop (hidden if empty) */}
              {fieldNoteAction ? (
                <div
                  dir="rtl"
                  lang="ar"
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 18,
                    backgroundColor: "rgba(255, 255, 255, 0.045)",
                    borderRight: `6px solid ${palette.crimson}`,
                    borderRadius: 6,
                    padding: "20px 24px",
                  }}
                >
                  <div style={{ flex: 1 }}>
                    <div
                      style={{
                        fontFamily: ARABIC_FONT_FAMILIES.body,
                        fontSize: 42,
                        fontWeight: 700,
                        color: palette.parchment,
                        lineHeight: 1.52,
                        wordSpacing: "0.05em",
                      }}
                    >
                      {renderArabicSafeText(fieldNoteAction)}
                    </div>
                    <InkUnderline
                      progress={actionUnderlineProg}
                      color={palette.gold}
                      variant="single"
                      style={{ width: "86%", height: 12, marginTop: 6 }}
                    />
                  </div>

                  <LiveCheckmarkPinPop triggerFrame={pinPopFrame} />
                </div>
              ) : null}
            </div>
          </div>

          {/* Synced Word-Pop Narration Subtitles (Safe Zone) */}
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
  const palette = useTheme();
  const microPulse = useMicroPulse(sceneDurationFrames, 4);

  // Scroll-Stopper 0.0s-0.5s punchy spring impact zoom (stiffness: 190, scale 1.45 -> 1.0) paired with gentle camera push
  const impactSpring = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 190, mass: 0.6 },
  });
  const zoomPunch = 1.18 - impactSpring * 0.18;
  const stampRingScale = interpolate(impactSpring, [0, 1], [1.45, 1.0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const cardEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.68 },
  });
  const cameraPush = interpolate(frame, [0, Math.max(Math.round(fps), sceneDurationFrames)], [1.0, 1.06], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Crimson brush-stroke & ink circle slash completing within the first 0.45s (frames 4..16 @ 60fps)
  const brushTrigger = Math.max(2, Math.round(0.065 * fps));
  const circleTrigger = Math.max(2, Math.round(0.12 * fps));
  const circleDuration = Math.max(8, Math.round(0.38 * fps));
  const slashStart = Math.max(3, Math.round(0.15 * fps));
  const slashDuration = Math.max(8, Math.round(0.42 * fps));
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

  // Continuous kinetic float & subtle breath so cutouts never freeze static after 1.5s
  const heroFloatY = Math.sin(timeSec * 2.4) * 8.0 * cardEnter;
  const heroTilt = Math.cos(timeSec * 1.8) * 1.45 * cardEnter;
  const heroBreath = 1 + Math.sin(timeSec * 1.9) * 0.025 * cardEnter;
  const secondaryFloatY = Math.cos(timeSec * 2.1) * 6.5 * cardEnter;
  const secondaryTilt = Math.sin(timeSec * 1.6) * 1.2 * cardEnter;
  const borderGlowAlpha = 0.45 + 0.25 * (0.5 + 0.5 * Math.sin(timeSec * 2.6));

  const { suppressInSceneCaptions } = useCaptionLayer();
  const rawHeroHeadline = sanitizeArabicCardLabel(
    scene.hookHeadline || scene.secondaryText || scene.stampText,
    "",
  );
  const heroHeadline = suppressInSceneCaptions
    ? toConciseCardHeadline(
        rawHeroHeadline || scene.displayText,
        scene.displayText,
        4,
      ) || rawHeroHeadline
    : rawHeroHeadline;
  const { headlineLead, headlinePunch } = useMemo(() => {
    if (!heroHeadline) return { headlineLead: "", headlinePunch: "" };
    const punctSplit = /^(.+?[…:؟!])\s+(.+)$/.exec(heroHeadline);
    if (punctSplit) {
      return {
        headlineLead: punctSplit[1].trim(),
        headlinePunch: punctSplit[2].trim(),
      };
    }
    const words = heroHeadline.split(/\s+/).filter(Boolean);
    if (words.length >= 3) {
      const punchCount = words.length >= 5 ? 2 : 1;
      return {
        headlineLead: words.slice(0, words.length - punchCount).join(" "),
        headlinePunch: words.slice(words.length - punchCount).join(" "),
      };
    }
    return { headlineLead: heroHeadline, headlinePunch: "" };
  }, [heroHeadline]);

  const strikeWord = sanitizeArabicCardLabel(scene.strikeWord, "");
  const hookPillLabel = (
    sanitizeArabicCardLabel(scene.hookKeyword, "") ||
    (scene.clockLabel || "").trim()
  ).trim();
  const isHookPillArabic = hasArabicLetters(hookPillLabel);
  const emphasisDelaySec = 0.42;
  const headlineEmphasisPulse =
    timeSec >= emphasisDelaySec
      ? 1 + Math.max(0, Math.sin((timeSec - emphasisDelaySec) * 3.1)) * 0.036
      : 1;

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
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
          <div
            style={{
              ...HERO_CARD_STAGE_STYLE,
              top: 64,
              bottom: 215,
            }}
          >
            {/* Scroll-Stopper Dark Obsidian Impact Card (1.18 -> 1.0 entrance) */}
            <div
              style={{
                position: "relative",
                width: "100%",
                maxWidth: 940,
                padding: "24px 28px 24px",
                backgroundColor: "rgba(14, 13, 12, 0.95)",
                backgroundImage: [
                  `radial-gradient(circle at 50% 42%, rgba(220, 38, 38, ${(0.18 + 0.08 * Math.sin(timeSec * 2.4)).toFixed(3)}) 0%, rgba(14, 13, 12, 0) 68%)`,
                  "repeating-linear-gradient(0deg, rgba(243,239,230,0.038) 0px, rgba(243,239,230,0.038) 1px, transparent 1px, transparent 42px)",
                ].join(", "),
                borderRadius: 12,
                border: `2px solid rgba(212, 175, 55, ${borderGlowAlpha.toFixed(2)})`,
                boxShadow:
                  "0 34px 72px rgba(0,0,0,0.9), 0 0 38px rgba(220, 38, 38, 0.22)",
                transform: `rotate(${(-0.9 + (1 - cardEnter) * -1.2).toFixed(2)}deg) scale(${(zoomPunch * cameraPush * microPulse.scale).toFixed(4)})`,
                opacity: Math.min(1, 0.86 + cardEnter * 0.14),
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
                delayFrames={Math.round(0.066 * fps)}
                style={{ top: -16, right: -18 }}
              />

              {/* Huge Upper-Center Scroll-Stopper Headline + Signature Crimson Brush-Stroke Sweep (Frames 4-16) */}
              {heroHeadline ? (
                <div
                  dir="rtl"
                  lang="ar"
                  style={{
                    width: "100%",
                    backgroundColor: "rgba(9, 9, 8, 0.92)",
                    border: `1.5px solid rgba(212, 175, 55, ${(0.55 + 0.25 * Math.sin(timeSec * 2.8)).toFixed(2)})`,
                    borderRight: `8px solid ${palette.crimson}`,
                    borderRadius: 10,
                    padding: "18px 24px",
                    boxShadow: "0 14px 32px rgba(0,0,0,0.72)",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    textAlign: "center",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: suppressInSceneCaptions
                        ? 78
                        : heroHeadline.length > 26
                          ? 62
                          : heroHeadline.length > 15
                            ? 72
                            : 80,
                      fontWeight: 800,
                      lineHeight: 1.28,
                      color: "#FFFFFF",
                      textShadow: "0 4px 18px rgba(0, 0, 0, 0.94)",
                    }}
                  >
                    {headlinePunch ? (
                      <>
                        <span>{headlineLead} </span>
                        <span
                          style={{
                            position: "relative",
                            display: "inline-block",
                            padding: "6px 28px 8px",
                            overflow: "visible",
                            transform: `scale(${headlineEmphasisPulse.toFixed(4)})`,
                          }}
                        >
                          <BrushStrokeHighlight
                            triggerFrame={brushTrigger}
                            color={palette.crimson}
                          />
                          <span
                            style={{
                              position: "relative",
                              zIndex: 2,
                              color: "#FDE68A",
                              textShadow: "0 3px 16px rgba(0, 0, 0, 0.96)",
                            }}
                          >
                            {headlinePunch}
                          </span>
                        </span>
                      </>
                    ) : (
                      <span
                        style={{
                          position: "relative",
                          display: "inline-block",
                          padding: "6px 28px 8px",
                          overflow: "visible",
                        }}
                      >
                        <BrushStrokeHighlight
                          triggerFrame={brushTrigger}
                          color={palette.crimson}
                        />
                        <span style={{ position: "relative", zIndex: 2 }}>
                          {headlineLead}
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              ) : null}

              {/* Archival Collage Cutouts (only rendered when image/copy exists) */}
              {resolvedAssets.heroCutout || resolvedAssets.secondaryCutout ? (
                <div
                  dir="ltr"
                  style={{
                    width: "100%",
                    height: 320,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 14,
                    position: "relative",
                  }}
                >
                  {resolvedAssets.secondaryCutout ? (
                    <div
                      style={{
                        marginRight: -14,
                        zIndex: 5,
                        transform: `translate3d(0px, ${secondaryFloatY.toFixed(1)}px, 0px) rotate(${secondaryTilt.toFixed(2)}deg)`,
                      }}
                    >
                      <PaperCutout
                        src={resolvedAssets.secondaryCutout}
                        alt={heroHeadline || hookPillLabel}
                        motif="book"
                        focalPoint={scene.focalPoint ?? scene.focal_point}
                        sceneDurationFrames={sceneDurationFrames}
                        delayFrames={Math.round(0.066 * fps)}
                        rotation={-4.5}
                        maxWidth={290}
                        maxHeight={310}
                        shadowDepth="high"
                      />
                    </div>
                  ) : null}

                  {resolvedAssets.heroCutout ? (
                    <div
                      style={{
                        zIndex: 10,
                        transform: `translate3d(0px, ${heroFloatY.toFixed(1)}px, 0px) rotate(${heroTilt.toFixed(2)}deg) scale(${heroBreath.toFixed(4)})`,
                      }}
                    >
                      <div
                        aria-hidden
                        style={{
                          position: "absolute",
                          inset: -16,
                          borderRadius: "50%",
                          border: `3.5px solid ${palette.crimson}`,
                          transform: `scale(${stampRingScale.toFixed(4)})`,
                          opacity: Math.min(0.85, 0.4 + impactSpring * 0.45),
                          pointerEvents: "none",
                        }}
                      />
                      <PaperCutout
                        src={resolvedAssets.heroCutout}
                        alt={heroHeadline || hookPillLabel}
                        motif={resolvedAssets.heroMotif || "watch"}
                        focalPoint={scene.focalPoint ?? scene.focal_point}
                        sceneDurationFrames={sceneDurationFrames}
                        delayFrames={0}
                        rotation={2.8}
                        maxWidth={375}
                        maxHeight={330}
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
                  ) : null}
                </div>
              ) : null}

              {/* Fast Crimson Strikethrough Pill OR Dynamic Hook Keyword Pill (Obsidian pill) */}
              {strikeWord ? (
                <div
                  dir="rtl"
                  lang="ar"
                  style={{
                    position: "relative",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "12px 36px",
                    backgroundColor: "rgba(15, 14, 13, 0.94)",
                    borderRadius: 8,
                    border: `2px solid ${palette.crimson}`,
                    boxShadow: "0 14px 30px rgba(0,0,0,0.75)",
                    transform: `scale(${badgePulse.toFixed(4)})`,
                  }}
                >
                  <span
                    style={{
                      position: "relative",
                      display: "inline-block",
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: 40,
                      fontWeight: 700,
                      color: slashProgress > 0.35 ? "rgba(243, 239, 230, 0.5)" : palette.parchment,
                      lineHeight: 1.25,
                      paddingInline: 8,
                    }}
                  >
                    {strikeWord}
                    <InkStrike
                      progress={slashProgress}
                      color={palette.crimson}
                      strokeWidth={7.5}
                    />
                  </span>
                </div>
              ) : hookPillLabel ? (
                <div
                  dir={isHookPillArabic ? "rtl" : "ltr"}
                  lang={isHookPillArabic ? "ar" : undefined}
                  style={{
                    position: "relative",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "12px 34px",
                    backgroundColor: "rgba(15, 14, 13, 0.94)",
                    borderRadius: 8,
                    border: `2px solid ${palette.gold}`,
                    boxShadow: "0 14px 28px rgba(0,0,0,0.72)",
                    transform: `scale(${badgePulse.toFixed(4)})`,
                  }}
                >
                  <span
                    style={{
                      fontFamily: isHookPillArabic
                        ? ARABIC_FONT_FAMILIES.display
                        : ARABIC_FONT_FAMILIES.body,
                      fontSize: isHookPillArabic ? 38 : 40,
                      fontWeight: 700,
                      color: palette.parchment,
                      letterSpacing: isHookPillArabic ? undefined : "0.08em",
                      fontVariantNumeric: isHookPillArabic ? undefined : "tabular-nums",
                      lineHeight: isHookPillArabic ? 1.38 : 1.1,
                    }}
                  >
                    {hookPillLabel}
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
              ) : null}
            </div>
          </div>

          <WordPopCaptionStage
            displayText={scene.displayText}
            sceneWords={sceneWords}
            wordTimings={scene.word_timings}
            sceneId={scene.id}
            sceneStartFrame={sceneStartFrame}
            sceneDurationFrames={sceneDurationFrames}
            highlightWords={scene.highlightWords}
            fontRole="display"
            fontSize={54}
          />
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
  const palette = useTheme();
  const microPulse = useMicroPulse(sceneDurationFrames, 5);

  const cardEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 165, mass: 0.8 },
  });

  const strikeWord = sanitizeArabicCardLabel(
    scene.strikeWord,
    scene.displayText.split(/\s+/)[0] || "الوهم",
  );
  const strikeSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        strikeWord,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.32,
        undefined,
        fps,
      ),
    [strikeWord, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const localStrikeStart = Math.max(Math.round(0.26 * fps), strikeSpan.startFrame - sceneStartFrame);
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
  const shakeWin = Math.max(3, Math.round(0.16 * fps));
  const strikeShake =
    frame >= localStrikeStart && frame <= localStrikeStart + shakeWin
      ? Math.sin(((frame - localStrikeStart) / shakeWin) * Math.PI * 3.8) * 3.5
      : 0;

  const { suppressInSceneCaptions } = useCaptionLayer();
  const rawRevealSubline = sanitizeArabicCardLabel(scene.secondaryText, "");
  const revealSubline = suppressInSceneCaptions
    ? toConciseCardHeadline(
        rawRevealSubline || scene.displayText,
        scene.displayText,
        5,
      )
    : sanitizeArabicCardLabel(
        scene.secondaryText,
        normalizeArabicCardTypos(scene.displayText || ""),
      );
  const revealSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        revealSubline,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.54,
        undefined,
        fps,
      ),
    [revealSubline, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const localRevealStart = Math.max(
    localStrikeStart + Math.round(0.2 * fps),
    revealSpan.startFrame - sceneStartFrame - Math.round(0.066 * fps),
  );
  const revealEnter = spring({
    frame: Math.max(0, frame - localRevealStart),
    fps,
    config: { damping: 13, stiffness: 190, mass: 0.75 },
  });

  const timeSec = frame / Math.max(1, fps);
  const scaleRock = Math.sin(timeSec * 2.1) * 1.4 * cardEnter;
  const headlinePrefix = sanitizeArabicCardLabel(scene.quoteText, "المشكلة ليست في");
  const badgeLabel = sanitizeArabicCardLabel(scene.stampText, "التفسير النفسي");
  const twistHeaderTag = sanitizeArabicCardLabel(
    scene.dossierTag || scene.fieldNoteLabel || scene.bookTitle,
    "تحليل الفكرة",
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
          focalPoint={scene.focalPoint ?? scene.focal_point}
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
          <div
            style={{
              ...HERO_CARD_STAGE_STYLE,
              top: 64,
              bottom: 215,
            }}
          >
            <div
              style={{
                position: "relative",
                width: "100%",
                maxWidth: 928,
                padding: "34px 38px 32px",
                backgroundColor: "rgba(15, 14, 13, 0.95)",
                backgroundImage: [
                  "radial-gradient(circle at 20% 24%, rgba(220, 38, 38, 0.16) 0%, rgba(15, 14, 13, 0) 62%)",
                  "repeating-linear-gradient(0deg, rgba(243,239,230,0.035) 0px, rgba(243,239,230,0.035) 1px, transparent 1px, transparent 42px)",
                ].join(", "),
                clipPath:
                  "polygon(1% 2%, 21% 0%, 46% 2%, 74% 0%, 98% 2%, 100% 97%, 81% 100%, 54% 97%, 26% 100%, 2% 98%, 0% 95%)",
                borderTop: `2.5px solid ${palette.crimson}`,
                boxShadow:
                  "0 34px 72px rgba(0,0,0,0.88), 0 0 36px rgba(220, 38, 38, 0.18)",
                transform: `rotate(${(0.8 + (1 - cardEnter) * -3).toFixed(2)}deg) translate3d(${strikeShake.toFixed(1)}px, ${((1 - cardEnter) * 44).toFixed(1)}px, 0px) scale(${((0.92 + cardEnter * 0.08) * microPulse.scale).toFixed(4)})`,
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
                delayFrames={Math.round(0.066 * fps)}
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
                  borderBottom: "1.5px solid rgba(212, 175, 55, 0.25)",
                  paddingBottom: 12,
                }}
              >
                <span
                  style={{
                    padding: "6px 18px",
                    backgroundColor: palette.crimson,
                    color: "#FFFFFF",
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
                    color: palette.gold,
                  }}
                >
                  {twistHeaderTag}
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
                  transform: `rotate(${scaleRock.toFixed(2)}deg)`,
                }}
              >
                <PaperCutout
                  src={resolvedAssets.heroCutout}
                  motif={resolvedAssets.heroMotif || "scale"}
                  focalPoint={scene.focalPoint ?? scene.focal_point}
                  sceneDurationFrames={sceneDurationFrames}
                  delayFrames={Math.round(0.066 * fps)}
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
                  backgroundColor: "rgba(255, 255, 255, 0.045)",
                  borderRight: `6px solid ${palette.crimson}`,
                  borderRadius: 6,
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
                    color: palette.parchment,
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
                      color: slashProgress > 0.3 ? "rgba(243, 239, 230, 0.45)" : palette.parchment,
                    }}
                  >
                    {strikeWord}
                    <InkStrike
                      progress={slashProgress}
                      color={palette.crimson}
                      strokeWidth={7.5}
                    />
                  </span>
                </div>

                <div
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 33,
                    fontWeight: 700,
                    color: "#FDE68A",
                    lineHeight: 1.48,
                    opacity: frame >= localRevealStart - 1 ? Math.min(1, revealEnter * 1.4) : 0,
                    transform: `translate3d(0px, ${frame >= localRevealStart - 1 ? ((1 - revealEnter) * 14).toFixed(1) : "14.0"}px, 0px)`,
                  }}
                >
                  {revealSubline}
                </div>
              </div>
            </div>
          </div>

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
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Archetype 6 (`signature-outro`):
 * High-contrast dark obsidian finale with animated crimson ink brush underline beneath
 * the target punchline and the refined `أَثَر` (`@.athar953`) stamp settling below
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
  const palette = useTheme();
  const { channelName } = BRAND_CONFIG;
  const channelHandle = useChannelHandle();

  const statementEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 175, mass: 0.8 },
  });

  const quoteSource = sanitizeArabicCardLabel(
    scene.quoteText || scene.displayText,
    normalizeArabicCardTypos(scene.displayText || ""),
  );
  const highlightPhrase =
    sanitizeArabicCardLabel(scene.highlightPhrase, "") ||
    quoteSource.split(/\s+/).filter(Boolean).slice(-3).join(" ");
  const brushSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        highlightPhrase,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.45,
        undefined,
        fps,
      ),
    [highlightPhrase, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const brushStart = Math.max(Math.round(0.2 * fps), brushSpan.startFrame - sceneStartFrame);
  const brushEnd = Math.max(brushStart + Math.round(0.32 * fps), brushSpan.endFrame - sceneStartFrame);
  const brushProgress = interpolate(frame, [brushStart, brushEnd], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });

  const stampSettleStart = Math.max(Math.round(0.2 * fps), Math.round(sceneDurationFrames * 0.18));
  const stampEnter = spring({
    frame: Math.max(0, frame - stampSettleStart),
    fps,
    config: { damping: 13, stiffness: 195, mass: 0.78 },
  });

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
          focalPoint={scene.focalPoint ?? scene.focal_point}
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
              top: 76,
              height: 470,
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

          {/* Refined Bottom Editorial Brand Stamp (`أَثَر` + dynamic channel handle) */}
          <div
            style={{
              position: "absolute",
              top: 565,
              bottom: 16,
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
                {channelHandle || "@.athar953"}
              </span>
            </div>
          </div>
        </SafeZoneBox>
      }
    />
  );
};
