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
        padding: "7px 20px",
        border: `3.5px solid ${color}`,
        borderRadius: 6,
        backgroundColor: "rgba(243, 239, 230, 0.92)",
        boxShadow: `inset 0 0 0 2px rgba(185, 28, 28, 0.32), 0 8px 20px rgba(0,0,0,0.38)`,
        rotate: `${rotate}deg`,
        scale: `${impactScale.toFixed(4)}`,
        opacity: Math.min(0.94, slam * 1.4),
        pointerEvents: "none",
        ...style,
      }}
    >
      <span
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.body,
          fontSize,
          fontWeight: 800,
          color,
          lineHeight: 1.2,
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
 * Splits Arabic quote text cleanly on whole-word boundaries so cursive ligatures remain intact,
 * sweeping an RTL crimson/gold highlighter marker smoothly across the target phrase.
 */
const AnimatedHighlighterSweep: React.FC<{
  quoteText: string;
  highlightPhrase?: string;
  startFrame: number;
  endFrame: number;
  colorVariant?: "crimson" | "gold";
}> = ({
  quoteText,
  highlightPhrase,
  startFrame,
  endFrame,
  colorVariant = "crimson",
}) => {
  const frame = useCurrentFrame();
  const { palette } = BRAND_CONFIG;

  const sweepProgress = interpolate(
    frame,
    [startFrame, Math.max(startFrame + 10, endFrame)],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );

  const { prefixWords, matchWords, suffixWords } = useMemo(() => {
    const words = quoteText.trim().split(/\s+/).filter(Boolean);
    if (!highlightPhrase || words.length === 0) {
      return { prefixWords: words, matchWords: [] as string[], suffixWords: [] as string[] };
    }
    const targetTokens = highlightPhrase
      .trim()
      .split(/\s+/)
      .map(normalizeArabicToken)
      .filter(Boolean);
    if (targetTokens.length === 0) {
      return { prefixWords: words, matchWords: [] as string[], suffixWords: [] as string[] };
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
      return { prefixWords: words, matchWords: [] as string[], suffixWords: [] as string[] };
    }
    return {
      prefixWords: words.slice(0, matchStart),
      matchWords: words.slice(matchStart, matchStart + targetTokens.length),
      suffixWords: words.slice(matchStart + targetTokens.length),
    };
  }, [quoteText, highlightPhrase]);

  const markerGradient =
    colorVariant === "gold"
      ? "linear-gradient(95deg, rgba(201,154,46,0.44) 0%, rgba(234,179,8,0.52) 100%)"
      : "linear-gradient(95deg, rgba(185,28,28,0.26) 0%, rgba(220,38,38,0.34) 55%, rgba(201,154,46,0.32) 100%)";
  const accentStroke = colorVariant === "gold" ? palette.gold : palette.crimson;

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        fontFamily: ARABIC_FONT_FAMILIES.display,
        fontSize: 42,
        fontWeight: 700,
        lineHeight: 1.65,
        color: palette.ink,
        textAlign: "center",
        paddingBlock: 6,
      }}
    >
      {prefixWords.length > 0 ? <span>{prefixWords.join(" ")} </span> : null}
      {matchWords.length > 0 ? (
        <span
          style={{
            position: "relative",
            display: "inline-block",
            padding: "2px 10px",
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
              color: sweepProgress > 0.45 ? "#7F1D1D" : palette.ink,
            }}
          >
            {matchWords.join(" ")}
          </span>
        </span>
      ) : null}
      {suffixWords.length > 0 ? <span> {suffixWords.join(" ")}</span> : null}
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
        width: 56,
        height: 56,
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
      <svg viewBox="0 0 36 36" width={32} height={32}>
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

  const stampFrame = Math.round(sceneDurationFrames * 0.28);
  const stampElapsed = frame - stampFrame;
  const stampThudShakeX =
    stampElapsed >= 0 && stampElapsed <= 5
      ? Math.sin(stampElapsed * 2.4) * (1 - stampElapsed / 5) * 4.5
      : 0;

  const underlineStart = Math.round(sceneDurationFrames * 0.62);
  const underlineProgress = interpolate(
    frame,
    [underlineStart, underlineStart + Math.max(10, Math.round(0.45 * fps))],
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

  const stampLabel = scene.stampText || "مِنْ كِتَاب";
  const dossierSubtitle = scene.bookSubtitle || scene.secondaryText || "مَلَفُّ الكِتَاب";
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
          spotlightY="36%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={225}
            height={660}
            rotate="-3.2deg"
            opacity={0.14}
            accentColor={palette.gold}
          />
          <TornParchmentLayer
            top={360}
            height={360}
            rotate="2.4deg"
            opacity={0.09}
            accentColor={palette.crimson}
            left={35}
            right={35}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox style={{ justifyContent: "space-evenly", paddingTop: 62, paddingBottom: 32 }}>
          {/* Taped Editorial Book Dossier Card */}
          <div
            style={{
              position: "relative",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "24px 28px 22px",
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
              width={138}
              height={36}
              rotate={-19}
              delayFrames={2}
              style={{ top: -18, left: -24 }}
            />
            <KraftPaperTape
              width={126}
              height={34}
              rotate={17}
              delayFrames={5}
              style={{ top: -16, right: -22 }}
            />

            {/* Crimson Ink Stamp Badge */}
            <InkStampBadge
              text={stampLabel}
              triggerFrame={stampFrame}
              rotate={-8}
              fontSize={32}
              style={{ position: "absolute", top: 52, right: -26, zIndex: 30 }}
            />

            {/* Book Cover Graphic PNG (zero white-box artifacts) */}
            <PaperCutout
              src={resolvedAssets.heroCutout}
              motif={resolvedAssets.heroMotif || "book"}
              delayFrames={0}
              rotation={0}
              maxWidth={430}
              maxHeight={560}
              annotation={heroAnnotation}
              shadowDepth="high"
            />

            {/* Editorial Dossier Ribbon + Animated Red Ink Underline Micro-Beat */}
            <div
              dir="rtl"
              lang="ar"
              style={{
                position: "relative",
                marginTop: 14,
                padding: "6px 18px",
                display: "inline-flex",
                flexDirection: "column",
                alignItems: "center",
              }}
            >
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 28,
                  fontWeight: 700,
                  color: palette.ink,
                }}
              >
                {dossierSubtitle}
              </span>
              {underlineProgress > 0.02 ? (
                <svg
                  viewBox="0 0 260 16"
                  preserveAspectRatio="none"
                  style={{ width: "100%", height: 14, marginTop: 2 }}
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

          {/* Live Synced Arabic Narration Beat */}
          <div
            style={{
              width: "100%",
              minHeight: 180,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "8px 12px",
            }}
          >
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
 * Archetype 2 (`author-quote`):
 * Archival monochrome/halftone portrait card connected by an animated crimson ink line
 * to a torn book-page excerpt card with a smooth RTL highlighter sweep synced to narration.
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

  const phraseSpan = useMemo(
    () =>
      findPhraseFrameSpan(
        scene.highlightPhrase,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        0.55,
        Math.round(0.75 * fps),
      ),
    [scene.highlightPhrase, sceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );
  const localSweepStart = Math.max(12, phraseSpan.startFrame - sceneStartFrame);
  const localSweepEnd = Math.max(localSweepStart + 14, phraseSpan.endFrame - sceneStartFrame);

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

  const quoteText = scene.quoteText || scene.displayText;
  const authorName = scene.authorName || "المُؤَلِّف";
  const authorRole = scene.authorRole || scene.secondaryText || "مُقْتَبَسٌ مِنْ كِتَاب";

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
          spotlightY="34%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={210}
            height={380}
            rotate="2.2deg"
            opacity={0.12}
            accentColor={palette.crimson}
          />
          <TornParchmentLayer
            top={640}
            height={420}
            rotate="-2.1deg"
            opacity={0.1}
            accentColor={palette.gold}
            left={30}
            right={30}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox style={{ justifyContent: "space-evenly", paddingTop: 68, paddingBottom: 28 }}>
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
            {/* Row 1: Author Portrait Card on Right + Editorial Dossier Plate on Left (leaves top-left watermark clear) */}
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
              {/* Archival Monochrome Portrait Card */}
              <div
                style={{
                  position: "relative",
                  width: 280,
                  padding: "14px 14px 16px",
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
                  gap: 8,
                  zIndex: 10,
                }}
              >
                <KraftPaperTape
                  width={108}
                  height={28}
                  rotate={-8}
                  delayFrames={2}
                  style={{ top: -15, left: "28%" }}
                />
                <div
                  style={{
                    width: 248,
                    height: 248,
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
                    maxWidth={240}
                    maxHeight={240}
                    bottomFeather
                    shadowDepth="low"
                  />
                </div>
                <div
                  dir="rtl"
                  lang="ar"
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: 30,
                    fontWeight: 700,
                    color: palette.ink,
                    lineHeight: 1.2,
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
                  maxWidth: 440,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  gap: 12,
                  opacity: Math.min(1, portraitEnter * 1.25),
                  translate: `${((1 - portraitEnter) * -32).toFixed(1)}px 0px`,
                }}
              >
                <div
                  style={{
                    padding: "6px 16px",
                    backgroundColor: palette.crimson,
                    color: palette.parchment,
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 24,
                    fontWeight: 700,
                    borderRadius: 4,
                    boxShadow: "0 8px 18px rgba(0,0,0,0.45)",
                  }}
                >
                  {scene.dossierTag || "مُقْتَبَسٌ مَوْثُوق"}
                </div>
                <div
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 30,
                    fontWeight: 600,
                    color: palette.parchment,
                    lineHeight: 1.45,
                    borderRight: `4px solid ${palette.gold}`,
                    paddingRight: 14,
                  }}
                >
                  {authorRole}
                </div>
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
                maxWidth: 830,
                padding: "30px 34px 28px",
                backgroundColor: palette.parchment,
                backgroundImage:
                  "repeating-linear-gradient(0deg, rgba(20,20,20,0.055) 0px, rgba(20,20,20,0.055) 1px, transparent 1px, transparent 42px)",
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
                  fontSize: 52,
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
                startFrame={localSweepStart}
                endFrame={localSweepEnd}
                colorVariant={scene.highlighterColor || "crimson"}
              />
            </div>
          </div>

          {/* Row 4: Synced Narration Subtitles */}
          <div
            style={{
              width: "100%",
              minHeight: 165,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "8px 10px",
            }}
          >
            <LiveWordHighlighter
              displayText={scene.displayText}
              sceneWords={sceneWords}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="body"
              fontSize={48}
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
 * Snappy paper-flip/slide into a warm parchment Field Note card stamped with
 * crimson `عَلَى أَرْضِ الوَاقِع`, minimalist practical illustration, live checkmark/pin pop,
 * and subtle `أَثَر` archival signature.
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
  const { palette, showWatermark, channelName, channelHandle } = BRAND_CONFIG;

  const flipEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 165, mass: 0.8 },
  });

  const stampFrame = Math.min(18, Math.round(sceneDurationFrames * 0.09));
  const stampElapsed = frame - stampFrame;
  const stampShakeY =
    stampElapsed >= 0 && stampElapsed <= 5
      ? Math.sin(stampElapsed * 2.5) * (1 - stampElapsed / 5) * 4.5
      : 0;

  const actionUnderlineStart = Math.round(sceneDurationFrames * 0.44);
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
  const pinPopFrame = Math.round(sceneDurationFrames * 0.58);

  const stampText = scene.stampText || "عَلَى أَرْضِ الوَاقِع";
  const fieldNoteAction =
    scene.fieldNoteAction || scene.secondaryText || scene.displayText;
  const fieldNoteLabel = scene.fieldNoteLabel || "خُطْوَةُ التَّطْبِيقِ العَمَلِيّ";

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
          spotlightY="36%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={220}
            height={680}
            rotate="-2.1deg"
            opacity={0.13}
            accentColor={palette.gold}
          />
          <TornParchmentLayer
            top={460}
            height={360}
            rotate="2.6deg"
            opacity={0.08}
            accentColor={palette.crimson}
            left={30}
            right={30}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox style={{ justifyContent: "space-evenly", paddingTop: 64, paddingBottom: 28 }}>
          {/* Warm Parchment Field Note Card with Paper-Flip Entrance */}
          <div
            style={{
              position: "relative",
              width: "100%",
              maxWidth: 830,
              padding: "30px 32px 24px",
              backgroundColor: palette.parchment,
              backgroundImage: [
                "repeating-linear-gradient(0deg, rgba(20,20,20,0.06) 0px, rgba(20,20,20,0.06) 1px, transparent 1px, transparent 40px)",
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
              gap: 18,
            }}
          >
            {/* Top Kraft Tape */}
            <KraftPaperTape
              width={142}
              height={34}
              rotate={-4}
              delayFrames={2}
              style={{ top: -18, left: "38%" }}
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
                paddingBottom: 12,
              }}
            >
              <InkStampBadge
                text={stampText}
                triggerFrame={stampFrame}
                rotate={-4.5}
                fontSize={30}
              />
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 25,
                  fontWeight: 700,
                  color: "rgba(20, 20, 20, 0.72)",
                }}
              >
                {fieldNoteLabel}
              </span>
            </div>

            {/* Minimalist Practical Illustration Cutout */}
            <div
              style={{
                width: "100%",
                height: 290,
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <PaperCutout
                src={resolvedAssets.heroCutout}
                motif={resolvedAssets.heroMotif || "book"}
                delayFrames={4}
                rotation={-1.5}
                maxWidth={360}
                maxHeight={280}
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
                padding: "16px 20px",
              }}
            >
              <div style={{ flex: 1 }}>
                <div
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 38,
                    fontWeight: 700,
                    color: palette.ink,
                    lineHeight: 1.45,
                  }}
                >
                  {fieldNoteAction}
                </div>
                {actionUnderlineProg > 0.02 ? (
                  <svg
                    viewBox="0 0 360 12"
                    preserveAspectRatio="none"
                    style={{ width: "86%", height: 10, marginTop: 4 }}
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

            {/* Subtle Brand Signature on the Field Note Footer */}
            {showWatermark && channelName.trim() ? (
              <div
                dir="rtl"
                lang="ar"
                style={{
                  width: "100%",
                  display: "flex",
                  justifyContent: "flex-end",
                  alignItems: "center",
                  gap: 10,
                  opacity: 0.55,
                  paddingTop: 2,
                }}
              >
                <span
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.accent,
                    fontSize: 24,
                    fontWeight: 700,
                    color: palette.ink,
                  }}
                >
                  {channelName}
                </span>
                {channelHandle.trim() ? (
                  <span
                    dir="ltr"
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.body,
                      fontSize: 15,
                      fontWeight: 600,
                      color: palette.crimson,
                    }}
                  >
                    {channelHandle}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Synced Narration Subtitles */}
          <div
            style={{
              width: "100%",
              minHeight: 185,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "8px 10px",
            }}
          >
            <LiveWordHighlighter
              displayText={scene.displayText}
              sceneWords={sceneWords}
              sceneStartFrame={sceneStartFrame}
              sceneDurationFrames={sceneDurationFrames}
              highlightWords={scene.highlightWords}
              fontRole="body"
              fontSize={48}
              surface="dark"
            />
          </div>
        </SafeZoneBox>
      }
    />
  );
};
