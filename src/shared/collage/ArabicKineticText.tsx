import React, { useMemo } from "react";
import { loadFont as loadAmiri } from "@remotion/google-fonts/Amiri";
import { loadFont as loadArefRuqaa } from "@remotion/google-fonts/ArefRuqaa";
import { loadFont as loadIbmPlexSansArabic } from "@remotion/google-fonts/IBMPlexSansArabic";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import rough from "roughjs";
import { BRAND_CONFIG } from "../../config/brand";
import type { WordTiming } from "./types";

const amiri = loadAmiri("normal", {
  weights: ["400", "700"],
  subsets: ["arabic", "latin"],
});

const arefRuqaa = loadArefRuqaa("normal", {
  weights: ["400", "700"],
  subsets: ["arabic", "latin"],
});

const ibmPlexArabic = loadIbmPlexSansArabic("normal", {
  weights: ["400", "500", "600", "700"],
  subsets: ["arabic", "latin"],
});

export const ARABIC_FONT_FAMILIES = {
  display: amiri.fontFamily,
  accent: arefRuqaa.fontFamily,
  body: ibmPlexArabic.fontFamily,
} as const;

export const normalizeArabicToken = (token: string): string => {
  return token
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[.,،؛:!؟"'«»()\-—–…]/g, "")
    .trim();
};

export interface AlignedDisplayWord {
  word: string;
  startFrame: number;
  endFrame: number;
}

/**
 * Maps spoken word timings onto clean display words 1:1 without ever breaking Arabic word boundaries
 * or reordering tokens. Unmatched tokens interpolate monotonically between nearest matched anchors.
 */
export const alignDisplayWordsToTimings = (
  displayText: string,
  sceneWords: WordTiming[],
  sceneStartFrame: number,
  sceneDurationFrames: number,
): AlignedDisplayWord[] => {
  const displayWords = displayText.trim().split(/\s+/).filter(Boolean);
  if (displayWords.length === 0) return [];

  if (!sceneWords || sceneWords.length === 0) {
    const step = Math.max(1, sceneDurationFrames / displayWords.length);
    return displayWords.map((word, idx) => ({
      word,
      startFrame: Math.round(sceneStartFrame + idx * step),
      endFrame: Math.round(sceneStartFrame + (idx + 1) * step),
    }));
  }

  // Exact 1:1 token lock when displayText and spokenText produce identical word counts
  if (displayWords.length === sceneWords.length) {
    return displayWords.map((word, idx) => ({
      word,
      startFrame: sceneWords[idx].startFrame,
      endFrame: Math.max(sceneWords[idx].startFrame + 2, sceneWords[idx].endFrame),
    }));
  }

  let cursor = 0;
  const aligned: (AlignedDisplayWord | null)[] = displayWords.map((word) => {
    const targetNorm = normalizeArabicToken(word);
    const searchEnd = Math.min(sceneWords.length, cursor + 12);
    let fallbackSubIdx = -1;
    for (let j = cursor; j < searchEnd; j++) {
      const candidateNorm = normalizeArabicToken(sceneWords[j].word);
      if (!targetNorm || !candidateNorm) continue;
      if (candidateNorm === targetNorm) {
        cursor = j + 1;
        return {
          word,
          startFrame: sceneWords[j].startFrame,
          endFrame: Math.max(sceneWords[j].startFrame + 2, sceneWords[j].endFrame),
        };
      }
      if (
        fallbackSubIdx === -1 &&
        (candidateNorm.includes(targetNorm) || targetNorm.includes(candidateNorm))
      ) {
        fallbackSubIdx = j;
      }
    }
    if (fallbackSubIdx !== -1) {
      cursor = fallbackSubIdx + 1;
      return {
        word,
        startFrame: sceneWords[fallbackSubIdx].startFrame,
        endFrame: Math.max(
          sceneWords[fallbackSubIdx].startFrame + 2,
          sceneWords[fallbackSubIdx].endFrame,
        ),
      };
    }
    return null;
  });

  // Fill any unmatched gap monotonically between nearest matched left/right neighbors
  const firstFrame = sceneWords[0]?.startFrame ?? sceneStartFrame;
  const lastFrame =
    sceneWords[sceneWords.length - 1]?.endFrame ??
    sceneStartFrame + sceneDurationFrames;

  return displayWords.map((word, idx) => {
    const matched = aligned[idx];
    if (matched) return matched;

    let prevIdx = idx - 1;
    while (prevIdx >= 0 && !aligned[prevIdx]) prevIdx--;
    let nextIdx = idx + 1;
    while (nextIdx < displayWords.length && !aligned[nextIdx]) nextIdx++;

    const leftFrame = prevIdx >= 0 ? aligned[prevIdx]!.endFrame : firstFrame;
    const rightFrame =
      nextIdx < displayWords.length ? aligned[nextIdx]!.startFrame : lastFrame;
    const gapCount = nextIdx - prevIdx;
    const posInGap = idx - prevIdx;
    const span = Math.max(gapCount * 2, rightFrame - leftFrame);

    return {
      word,
      startFrame: Math.round(leftFrame + ((posInGap - 1) / gapCount) * span),
      endFrame: Math.round(leftFrame + (posInGap / gapCount) * span),
    };
  });
};

/**
 * Finds the exact global frame window [startFrame, endFrame] when a target Arabic phrase
 * (e.g. a highlighted quote segment) is spoken in sceneWords.
 */
export const findPhraseFrameSpan = (
  phrase: string | undefined,
  sceneWords: WordTiming[],
  sceneStartFrame: number,
  sceneDurationFrames: number,
  defaultStartProgress = 0.5,
  defaultSpanFrames = 24,
): { startFrame: number; endFrame: number } => {
  const fallbackStart = sceneStartFrame + Math.round(sceneDurationFrames * defaultStartProgress);
  const fallbackEnd = Math.min(
    sceneStartFrame + sceneDurationFrames - 4,
    fallbackStart + defaultSpanFrames,
  );
  if (!phrase || !sceneWords || sceneWords.length === 0) {
    return { startFrame: fallbackStart, endFrame: Math.max(fallbackStart + 10, fallbackEnd) };
  }

  const targetTokens = phrase
    .trim()
    .split(/\s+/)
    .map(normalizeArabicToken)
    .filter(Boolean);
  if (targetTokens.length === 0) {
    return { startFrame: fallbackStart, endFrame: Math.max(fallbackStart + 10, fallbackEnd) };
  }

  const spokenNorms = sceneWords.map((w) => normalizeArabicToken(w.word));

  // Search from end backward so repeated prepositions match the culminating phrase position
  for (let i = spokenNorms.length - targetTokens.length; i >= 0; i--) {
    let matched = true;
    for (let k = 0; k < targetTokens.length; k++) {
      const a = spokenNorms[i + k];
      const b = targetTokens[k];
      if (!a || !b || (a !== b && !a.includes(b) && !b.includes(a))) {
        matched = false;
        break;
      }
    }
    if (matched) {
      const startFrame = sceneWords[i].startFrame;
      const lastWord = sceneWords[i + targetTokens.length - 1];
      const endFrame = Math.max(startFrame + 14, lastWord.endFrame + 4);
      return { startFrame, endFrame };
    }
  }

  // Single-token fallback match on last content word of phrase
  const lastTarget = targetTokens[targetTokens.length - 1];
  for (let i = spokenNorms.length - 1; i >= 0; i--) {
    if (spokenNorms[i] === lastTarget || spokenNorms[i].includes(lastTarget)) {
      const startFrame = Math.max(sceneStartFrame + 6, sceneWords[i].startFrame - 8);
      const endFrame = Math.max(startFrame + 14, sceneWords[i].endFrame + 4);
      return { startFrame, endFrame };
    }
  }

  return { startFrame: fallbackStart, endFrame: Math.max(fallbackStart + 10, fallbackEnd) };
};

export interface KineticBeat {
  words: AlignedDisplayWord[];
  switchStartFrame: number;
  switchEndFrame: number;
  heroWordIndex: number;
}

const CLAUSE_END_RE = /[،,.:؛!؟]$/;

/**
 * Splits scene words into crisp 4-to-6 word visual beats aligned cleanly to clause punctuation,
 * ensuring automatic dopamine micro-reset visual shifts every ~2.0-2.5 seconds.
 */
export const buildKineticBeats = (
  alignedWords: AlignedDisplayWord[],
  highlightWords: string[],
  sceneStartFrame: number,
  sceneDurationFrames: number,
): KineticBeat[] => {
  const n = alignedWords.length;
  if (n === 0) return [];

  const normalizedKeywords = highlightWords.map(normalizeArabicToken).filter(Boolean);
  const chunks: AlignedDisplayWord[][] = [];

  if (n <= 6) {
    chunks.push(alignedWords);
  } else {
    let i = 0;
    while (i < n) {
      const remaining = n - i;
      if (remaining <= 6) {
        chunks.push(alignedWords.slice(i));
        break;
      }

      // Look for natural punctuation break keeping current chunk >= 3 (colon/comma) or >= 4 and remaining >= 3
      let splitLen = 0;
      for (let len = 3; len <= Math.min(6, remaining - 3); len++) {
        const w = alignedWords[i + len - 1].word;
        if (CLAUSE_END_RE.test(w) && (len >= 4 || /[:؛.؟!]$/.test(w))) {
          splitLen = len;
          break;
        }
      }

      if (splitLen === 0) {
        // Balance evenly into 4-6 word rolling windows (paginating 7-12 word scenes into 2 beats)
        const beatsLeft = Math.ceil(remaining / 6);
        splitLen = Math.max(4, Math.min(6, Math.ceil(remaining / beatsLeft)));
      }

      chunks.push(alignedWords.slice(i, i + splitLen));
      i += splitLen;
    }
  }

  const sceneEndFrame = sceneStartFrame + sceneDurationFrames;

  const switchStarts = chunks.map((beatWords, bIdx) => {
    if (bIdx === 0) return sceneStartFrame;
    const prevLastEnd = chunks[bIdx - 1][chunks[bIdx - 1].length - 1].endFrame;
    const currFirstStart = beatWords[0].startFrame;
    return Math.min(currFirstStart, Math.max(prevLastEnd, currFirstStart - 2));
  });

  return chunks.map((beatWords, bIdx) => {
    const switchStartFrame = switchStarts[bIdx];
    const switchEndFrame =
      bIdx === chunks.length - 1 ? sceneEndFrame + 60 : switchStarts[bIdx + 1];

    // At most ONE hero keyword per beat
    let heroWordIndex = -1;
    for (let wIdx = 0; wIdx < beatWords.length; wIdx++) {
      const norm = normalizeArabicToken(beatWords[wIdx].word);
      if (normalizedKeywords.some((kw) => kw === norm || (norm.length >= 3 && norm.includes(kw)))) {
        heroWordIndex = wIdx;
        break;
      }
    }

    return {
      words: beatWords,
      switchStartFrame,
      switchEndFrame,
      heroWordIndex,
    };
  });
};

const ThinGoldHeroUnderline: React.FC<{
  color: string;
  progress: number;
  seed: number;
}> = ({ color, progress, seed }) => {
  const paths = useMemo(() => {
    const gen = rough.generator({
      options: {
        seed,
        roughness: 1.15,
        bowing: 1.25,
        stroke: color,
        strokeWidth: 3.5,
        disableMultiStroke: true,
      },
    });
    const d = gen.line(2, 8, 98, 7, {
      seed,
      roughness: 1.2,
      stroke: color,
      strokeWidth: 3.5,
      disableMultiStroke: true,
    });
    return gen.toPaths(d);
  }, [color, seed]);

  if (progress <= 0.02) return null;

  return (
    <svg
      viewBox="0 0 100 14"
      preserveAspectRatio="none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: -6,
        width: "100%",
        height: 12,
        pointerEvents: "none",
      }}
    >
      {paths.map((p, idx) => {
        const clamped = Math.min(1, progress);
        const isDone = clamped >= 0.995;
        return (
          <path
            key={idx}
            d={p.d}
            pathLength={1}
            fill="none"
            stroke={color}
            strokeWidth={3.5}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeDasharray={isDone ? undefined : "1 1"}
            strokeDashoffset={isDone ? undefined : 1 - clamped}
          />
        );
      })}
    </svg>
  );
};

export interface LiveWordHighlighterProps {
  displayText: string;
  sceneWords: WordTiming[];
  sceneStartFrame: number;
  sceneDurationFrames: number;
  highlightWords?: string[];
  fontRole?: "display" | "accent" | "body";
  fontSize?: number;
  /** "dark" (warm charcoal) or "light" (parchment card) for figure-ground contrast */
  surface?: "dark" | "light";
  textColor?: string;
  keywordColor?: string;
  align?: "center" | "right" | "left";
  maxWidth?: number;
  style?: React.CSSProperties;
}

/**
 * Refined Vox/documentary Arabic RTL kinetic typography:
 * - Splits into 4-7 word visual beats synced 1:1 to voice timings.
 * - Unspoken words remain muted parchment/ink; active word brightens cleanly with subtle 1.04 lift.
 * - Max ONE thin 2.5px hand-drawn gold underline on 1 hero keyword per beat.
 * - Zero cheap solid red/yellow sticker boxes.
 */
export const LiveWordHighlighter: React.FC<LiveWordHighlighterProps> = ({
  displayText,
  sceneWords,
  sceneStartFrame,
  sceneDurationFrames,
  highlightWords = [],
  fontRole = "body",
  fontSize = 56,
  surface = "dark",
  textColor,
  keywordColor,
  align = "center",
  maxWidth = 860,
  style,
}) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const globalFrame = localFrame + sceneStartFrame;

  const alignedWords = useMemo(
    () =>
      alignDisplayWordsToTimings(
        displayText,
        sceneWords,
        sceneStartFrame,
        sceneDurationFrames,
      ),
    [displayText, sceneWords, sceneStartFrame, sceneDurationFrames],
  );

  const beats = useMemo(
    () =>
      buildKineticBeats(
        alignedWords,
        highlightWords,
        sceneStartFrame,
        sceneDurationFrames,
      ),
    [alignedWords, highlightWords, sceneStartFrame, sceneDurationFrames],
  );

  const activeBeatIndex = Math.max(
    0,
    beats.findIndex(
      (b, idx) =>
        globalFrame >= b.switchStartFrame &&
        (globalFrame < b.switchEndFrame || idx === beats.length - 1),
    ),
  );
  const activeBeat = beats[activeBeatIndex];
  if (!activeBeat) return null;

  const beatLocalFrame = Math.max(0, globalFrame - activeBeat.switchStartFrame);
  const fadeFrames = Math.max(4, Math.round(0.16 * fps));
  const liftFrames = Math.max(5, Math.round(0.2 * fps));
  const beatOpacity = interpolate(beatLocalFrame, [0, fadeFrames], [0.38, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const beatLiftY = interpolate(beatLocalFrame, [0, liftFrames], [10, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const isLight = surface === "light";
  const mutedColor = isLight
    ? "rgba(20, 20, 20, 0.38)"
    : "rgba(243, 239, 230, 0.42)";
  const activeBrightColor = textColor || (isLight ? "#141414" : "#FFFFFF");
  const spokenSettledColor = isLight
    ? "rgba(20, 20, 20, 0.84)"
    : "rgba(248, 245, 238, 0.85)";
  const activeHeroColor =
    keywordColor || (isLight ? "#991B1B" : "#F3C64F");
  const underlineGoldColor = isLight ? "#B45309" : BRAND_CONFIG.palette.gold;

  const fontFamily = ARABIC_FONT_FAMILIES[fontRole];

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent:
          align === "center"
            ? "center"
            : align === "right"
              ? "flex-start"
              : "flex-end",
        alignItems: "baseline",
        gap: "12px 18px",
        maxWidth,
        width: "100%",
        fontFamily,
        fontSize,
        fontWeight: 700,
        lineHeight: 1.54,
        textAlign: align,
        opacity: beatOpacity,
        translate: `0px ${beatLiftY.toFixed(1)}px`,
        ...style,
      }}
    >
      {activeBeat.words.map((item, idx) => {
        const wordSpan = Math.max(4, item.endFrame - item.startFrame);
        const nextStartFrame =
          idx < activeBeat.words.length - 1
            ? activeBeat.words[idx + 1].startFrame
            : activeBeat.switchEndFrame;
        const activeEnd = Math.max(
          item.startFrame + 1,
          Math.min(item.endFrame + 2, nextStartFrame - 1),
        );
        const isSpokenNow =
          globalFrame >= item.startFrame && globalFrame <= activeEnd;
        const hasBeenSpoken = globalFrame > activeEnd;
        const isHeroKeyword = idx === activeBeat.heroWordIndex;

        const s0 = item.startFrame - 1;
        const s1 = item.startFrame + 1;
        const s2 = Math.max(s1 + 1, activeEnd);
        const s3 = s2 + 2;
        const scaleLift = interpolate(
          globalFrame,
          [s0, s1, s2, s3],
          [1, 1.06, 1.06, 1],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        );

        const underlineSpan = Math.min(Math.round(0.38 * fps), Math.max(5, wordSpan));
        const underlineProgress = isHeroKeyword
          ? interpolate(
            globalFrame,
            [item.startFrame, item.startFrame + underlineSpan],
            [0, 1],
            { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
          )
          : 0;

        let wordColor = mutedColor;
        if (isSpokenNow) {
          wordColor = isHeroKeyword ? activeHeroColor : activeBrightColor;
        } else if (hasBeenSpoken) {
          wordColor = isHeroKeyword ? activeHeroColor : spokenSettledColor;
        }

        return (
          <span
            key={`${activeBeatIndex}-${idx}-${item.word}`}
            style={{
              position: "relative",
              display: "inline-block",
              padding: "0 3px",
              color: wordColor,
              scale: `${scaleLift.toFixed(3)}`,
              textShadow:
                !isLight && isSpokenNow
                  ? isHeroKeyword
                    ? "0 2px 18px rgba(201, 154, 46, 0.48)"
                    : "0 2px 16px rgba(255, 255, 255, 0.34)"
                  : undefined,
            }}
          >
            {item.word}
            {isHeroKeyword && underlineProgress > 0.02 ? (
              <ThinGoldHeroUnderline
                color={underlineGoldColor}
                progress={underlineProgress}
                seed={activeBeatIndex * 31 + idx * 17 + 7}
              />
            ) : null}
          </span>
        );
      })}
    </div>
  );
};

export interface ArabicKineticTextProps {
  text: string;
  mode?: "editorial" | "card" | "ransom";
  fontRole?: "display" | "accent" | "body";
  fontSize?: number;
  surface?: "dark" | "light";
  textColor?: string;
  keywordColor?: string;
  highlightWords?: string[];
  sceneWords?: WordTiming[];
  sceneStartFrame?: number;
  sceneDurationFrames?: number;
  delayFrames?: number;
  staggerFrames?: number;
  style?: React.CSSProperties;
}

/**
 * Kinetic Arabic typography preserving RTL word order and cursive shaping.
 * Uses refined Vox/documentary word-sync beats (zero chaotic sticker boxes).
 */
export const ArabicKineticText: React.FC<ArabicKineticTextProps> = ({
  text,
  mode = "editorial",
  fontRole = "display",
  fontSize = 58,
  surface = "dark",
  textColor = BRAND_CONFIG.palette.parchment,
  keywordColor = BRAND_CONFIG.palette.gold,
  highlightWords = [],
  sceneWords,
  sceneStartFrame = 0,
  sceneDurationFrames = 300,
  delayFrames = 0,
  staggerFrames = 4,
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const step = BRAND_CONFIG.canvas.stopMotionStep;
  const steppedFrame = Math.floor(frame / step) * step;

  const fontFamily = ARABIC_FONT_FAMILIES[fontRole];
  const words = useMemo(() => text.trim().split(/\s+/).filter(Boolean), [text]);
  const normalizedKeywords = useMemo(
    () => highlightWords.map(normalizeArabicToken).filter(Boolean),
    [highlightWords],
  );

  if (mode === "card") {
    const enter = spring({
      frame: Math.max(0, steppedFrame - delayFrames),
      fps,
      config: { damping: 14, stiffness: 130 },
    });

    return (
      <div
        dir="rtl"
        lang="ar"
        style={{
          fontFamily,
          fontSize,
          fontWeight: 700,
          lineHeight: 1.5,
          color: BRAND_CONFIG.palette.ink,
          backgroundColor: BRAND_CONFIG.palette.parchment,
          padding: "28px 34px",
          borderRadius: 6,
          border: `3px solid ${BRAND_CONFIG.palette.ink}`,
          boxShadow:
            "0 18px 38px rgba(0,0,0,0.65), 8px 8px 0px rgba(234, 179, 8, 0.9)",
          textAlign: "center",
          opacity: enter,
          translate: `0px ${((1 - enter) * 28).toFixed(1)}px`,
          ...style,
        }}
      >
        {words.join(" ")}
      </div>
    );
  }

  // When sceneWords timings are supplied, render full Vox-style synced beat highlighting
  if (sceneWords && sceneWords.length > 0) {
    return (
      <LiveWordHighlighter
        displayText={text}
        sceneWords={sceneWords}
        sceneStartFrame={sceneStartFrame}
        sceneDurationFrames={sceneDurationFrames}
        highlightWords={highlightWords}
        fontRole={fontRole}
        fontSize={fontSize}
        surface={surface}
        textColor={textColor}
        keywordColor={keywordColor}
        style={style}
      />
    );
  }

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "center",
        gap: "10px 16px",
        fontFamily,
        fontSize,
        fontWeight: 700,
        lineHeight: 1.48,
        ...style,
      }}
    >
      {words.map((word, idx) => {
        const wordStart = delayFrames + idx * staggerFrames;
        const pop = spring({
          frame: Math.max(0, steppedFrame - wordStart),
          fps,
          config: { damping: 12, stiffness: 160, mass: 0.85 },
        });
        const norm = normalizeArabicToken(word);
        const isKw = normalizedKeywords.some((k) => k === norm || norm.includes(k));

        return (
          <span
            key={`${idx}-${word}`}
            style={{
              display: "inline-block",
              color: isKw ? keywordColor : textColor,
              opacity: pop,
              translate: `0px ${((1 - pop) * 20).toFixed(1)}px`,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};
