import React, { createContext, useContext, useMemo } from "react";
import { loadFont as loadAmiri } from "@remotion/google-fonts/Amiri";
import { loadFont as loadArefRuqaa } from "@remotion/google-fonts/ArefRuqaa";
import { loadFont as loadIbmPlexSansArabic } from "@remotion/google-fonts/IBMPlexSansArabic";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import rough from "roughjs";
import { BRAND_CONFIG } from "../../config/brand";
import { useTheme } from "./ThemeContext";
import type { WordTiming, WordTimingEntry } from "./types";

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
    let prevStart = sceneStartFrame;
    return displayWords.map((word, idx) => {
      const sf = Math.max(prevStart, sceneWords[idx].startFrame);
      const ef = Math.max(sf + 2, sceneWords[idx].endFrame);
      prevStart = sf;
      return {
        word,
        startFrame: sf,
        endFrame: ef,
      };
    });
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
          startFrame: Math.max(sceneStartFrame, sceneWords[j].startFrame),
          endFrame: Math.max(
            Math.max(sceneStartFrame, sceneWords[j].startFrame) + 2,
            sceneWords[j].endFrame,
          ),
        };
      }
      const minLen = Math.min(candidateNorm.length, targetNorm.length);
      const maxLen = Math.max(candidateNorm.length, targetNorm.length);
      if (
        fallbackSubIdx === -1 &&
        minLen >= 3 &&
        minLen / maxLen >= 0.55 &&
        (candidateNorm.includes(targetNorm) || targetNorm.includes(candidateNorm))
      ) {
        fallbackSubIdx = j;
      }
    }
    if (fallbackSubIdx !== -1) {
      cursor = fallbackSubIdx + 1;
      const sf = Math.max(sceneStartFrame, sceneWords[fallbackSubIdx].startFrame);
      return {
        word,
        startFrame: sf,
        endFrame: Math.max(sf + 2, sceneWords[fallbackSubIdx].endFrame),
      };
    }
    return null;
  });

  // Fill any unmatched gap monotonically between nearest matched left/right neighbors
  const firstFrame = Math.max(sceneStartFrame, sceneWords[0]?.startFrame ?? sceneStartFrame);
  const lastFrame = Math.max(
    firstFrame + displayWords.length * 2,
    sceneWords[sceneWords.length - 1]?.endFrame ?? sceneStartFrame + sceneDurationFrames,
  );

  // Drop a colliding first matched anchor if it leaves < 3 frames per opening unmatched word
  const firstMatchedIdx = aligned.findIndex((a) => a !== null);
  if (firstMatchedIdx > 0 && aligned[firstMatchedIdx]!.startFrame - sceneStartFrame < firstMatchedIdx * 3) {
    for (let i = firstMatchedIdx; i < aligned.length; i++) {
      if (aligned[i] && aligned[i]!.startFrame - sceneStartFrame < i * 3) {
        aligned[i] = null;
      } else {
        break;
      }
    }
  }

  const filled = displayWords.map((word, idx) => {
    const matched = aligned[idx];
    if (matched) return matched;

    let prevIdx = idx - 1;
    while (prevIdx >= 0 && !aligned[prevIdx]) prevIdx--;
    let nextIdx = idx + 1;
    while (nextIdx < displayWords.length && !aligned[nextIdx]) nextIdx++;

    const leftFrame = prevIdx >= 0 ? aligned[prevIdx]!.endFrame : sceneStartFrame;
    const rightFrame =
      nextIdx < displayWords.length
        ? Math.max(leftFrame + (nextIdx - prevIdx) * 2, aligned[nextIdx]!.startFrame)
        : Math.max(leftFrame + (displayWords.length - prevIdx) * 2, lastFrame);
    const gapCount = nextIdx - prevIdx;
    const posInGap = idx - prevIdx;
    const span = Math.max(gapCount * 2, rightFrame - leftFrame);

    const sf = Math.round(leftFrame + ((posInGap - 1) / gapCount) * span);
    const ef = Math.max(sf + 2, Math.round(leftFrame + (posInGap / gapCount) * span));
    return {
      word,
      startFrame: sf,
      endFrame: ef,
    };
  });

  let monotonicEnd = sceneStartFrame;
  return filled.map((item) => {
    const sf = Math.max(monotonicEnd, item.startFrame);
    const ef = Math.max(sf + 2, item.endFrame);
    monotonicEnd = sf;
    return { word: item.word, startFrame: sf, endFrame: ef };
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

  // Single-token fallback match on last content word of phrase (>= 3 chars so short particles never hijack)
  const lastTarget = targetTokens[targetTokens.length - 1];
  if (lastTarget && lastTarget.length >= 3) {
    const minFallbackStart =
      defaultStartProgress >= 0.45
        ? sceneStartFrame + Math.round(sceneDurationFrames * 0.22)
        : sceneStartFrame;
    for (let i = spokenNorms.length - 1; i >= 0; i--) {
      if (
        (spokenNorms[i] === lastTarget ||
          (spokenNorms[i].length >= 3 && spokenNorms[i].includes(lastTarget))) &&
        sceneWords[i].startFrame >= minFallbackStart
      ) {
        const startFrame = Math.max(sceneStartFrame + 6, sceneWords[i].startFrame - 8);
        const endFrame = Math.max(startFrame + 14, sceneWords[i].endFrame + 4);
        return { startFrame, endFrame };
      }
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
 * Converts per-scene `word_timings` ([{ text, startMs, endMs }]) to frame-based WordTiming[]
 * (handling both global timeline ms and scene-local 0-based ms seamlessly).
 */
export const resolveSceneWordTimings = (
  sceneWords: WordTiming[] | undefined,
  wordTimings: WordTimingEntry[] | undefined,
  sceneId: string,
  sceneStartFrame: number,
  fps: number,
): WordTiming[] => {
  if (wordTimings && wordTimings.length > 0) {
    const sceneStartMs = Math.round((sceneStartFrame / Math.max(1, fps)) * 1000);
    const looksLocal = sceneStartMs > 300 && wordTimings[0].startMs < sceneStartMs - 150;
    const offsetMs = looksLocal ? sceneStartMs : 0;
    return wordTimings.map((wt) => {
      const sMs = wt.startMs + offsetMs;
      const eMs = Math.max(sMs + 50, wt.endMs + offsetMs);
      const sf = Math.max(sceneStartFrame, Math.round((sMs / 1000) * fps));
      const ef = Math.max(sf + 2, Math.round((eMs / 1000) * fps));
      return {
        word: wt.text,
        sceneId,
        startMs: sMs,
        endMs: eMs,
        startFrame: sf,
        endFrame: ef,
      };
    });
  }
  return sceneWords ?? [];
};

/**
 * Splits scene words into crisp 3-to-5 word Word-Pop visual chunks aligned cleanly to clause punctuation,
 * ensuring optimal dual-coding pacing and zero cognitive overload.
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

  if (n <= 5) {
    chunks.push(alignedWords);
  } else {
    let i = 0;
    while (i < n) {
      const remaining = n - i;
      if (remaining <= 5) {
        chunks.push(alignedWords.slice(i));
        break;
      }

      // Look for natural punctuation break keeping chunk 3..5 words and remaining >= 3
      let splitLen = 0;
      for (let len = 3; len <= Math.min(5, remaining - 3); len++) {
        const w = alignedWords[i + len - 1].word;
        if (CLAUSE_END_RE.test(w)) {
          splitLen = len;
          break;
        }
      }

      if (splitLen === 0) {
        const beatsLeft = Math.ceil(remaining / 4);
        splitLen = Math.max(3, Math.min(5, Math.ceil(remaining / beatsLeft)));
      }

      chunks.push(alignedWords.slice(i, i + splitLen));
      i += splitLen;
    }
  }

  const sceneEndFrame = Math.max(sceneStartFrame + chunks.length * 4, sceneStartFrame + sceneDurationFrames);

  const switchStarts: number[] = [];
  for (let bIdx = 0; bIdx < chunks.length; bIdx++) {
    if (bIdx === 0) {
      switchStarts.push(sceneStartFrame);
      continue;
    }
    const prevBeat = chunks[bIdx - 1];
    const prevLastEnd = prevBeat[prevBeat.length - 1].endFrame;
    const currFirstStart = chunks[bIdx][0].startFrame;
    const rawSwitch = Math.min(currFirstStart, Math.max(prevLastEnd, currFirstStart - 2));

    // Strictly guarantee Beat 0 (and every beat) stays visible long enough for all words to render
    const minBeatFrames = Math.min(
      Math.max(4, prevBeat.length * 3),
      Math.max(4, Math.floor(sceneDurationFrames / Math.max(1, chunks.length * 2))),
    );
    const minAllowed = switchStarts[bIdx - 1] + minBeatFrames;
    const remainingBeatsAfter = chunks.length - 1 - bIdx;
    const maxAllowed = Math.max(minAllowed, sceneEndFrame - remainingBeatsAfter * 4 - 2);
    switchStarts.push(Math.min(maxAllowed, Math.max(minAllowed, rawSwitch)));
  }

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
  accentColor?: string;
  progress: number;
  seed: number;
}> = ({ color, accentColor, progress, seed }) => {
  const paths = useMemo(() => {
    const gen = rough.generator({
      options: {
        seed,
        roughness: 1.2,
        stroke: color,
        strokeWidth: 3.8,
        disableMultiStroke: true,
      },
    });
    const d = gen.line(2, 8, 98, 7, {
      seed,
      roughness: 1.2,
      stroke: color,
      strokeWidth: 3.8,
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
        bottom: -7,
        width: "100%",
        height: 13,
        pointerEvents: "none",
      }}
    >
      {paths.map((p, idx) => {
        const clamped = Math.min(1, progress);
        const isDone = clamped >= 0.995;
        return (
          <React.Fragment key={idx}>
            {accentColor ? (
              <path
                d={p.d}
                pathLength={1}
                fill="none"
                stroke={accentColor}
                strokeWidth={6}
                opacity={0.78}
                vectorEffect="non-scaling-stroke"
                strokeLinecap="round"
                strokeDasharray={isDone ? undefined : "1 1"}
                strokeDashoffset={isDone ? undefined : 1 - clamped}
              />
            ) : null}
            <path
              d={p.d}
              pathLength={1}
              fill="none"
              stroke={color}
              strokeWidth={3.8}
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              strokeDasharray={isDone ? undefined : "1 1"}
              strokeDashoffset={isDone ? undefined : 1 - clamped}
            />
          </React.Fragment>
        );
      })}
    </svg>
  );
};

export interface LiveWordHighlighterProps {
  displayText: string;
  sceneWords: WordTiming[];
  wordTimings?: WordTimingEntry[];
  sceneId?: string;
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
 * Word-Pop RTL Arabic Kinetic Caption Renderer (Dual Coding & Cognitive Load):
 * - Displays 3-5 words per chunk in RTL Arabic, dynamically highlighting and popping the active spoken word
 *   in the active mood theme's accent gold/crimson/emerald.
 * - Uses `word_timings` (`WordBoundary`) or `sceneWords` with automatic word-length proportional fallback.
 */
export const LiveWordHighlighter: React.FC<LiveWordHighlighterProps> = ({
  displayText,
  sceneWords,
  wordTimings,
  sceneId = "Scene",
  sceneStartFrame,
  sceneDurationFrames,
  highlightWords = [],
  fontRole = "body",
  fontSize = 60,
  surface = "dark",
  textColor,
  keywordColor,
  align = "center",
  maxWidth = 860,
  style,
}) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const theme = useTheme();
  const globalFrame = localFrame + sceneStartFrame;

  const effectiveSceneWords = useMemo(
    () => resolveSceneWordTimings(sceneWords, wordTimings, sceneId, sceneStartFrame, fps),
    [sceneWords, wordTimings, sceneId, sceneStartFrame, fps],
  );

  const alignedWords = useMemo(
    () =>
      alignDisplayWordsToTimings(
        displayText,
        effectiveSceneWords,
        sceneStartFrame,
        sceneDurationFrames,
      ),
    [displayText, effectiveSceneWords, sceneStartFrame, sceneDurationFrames],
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

  let activeBeatIndex = 0;
  for (let b = 0; b < beats.length; b++) {
    if (globalFrame >= beats[b].switchStartFrame) {
      activeBeatIndex = b;
    }
  }
  const activeBeat = beats[activeBeatIndex];
  if (!activeBeat) return null;

  const beatLocalFrame = Math.max(0, globalFrame - activeBeat.switchStartFrame);
  const fadeFrames = Math.max(3, Math.round(0.11 * fps));
  const liftFrames = Math.max(4, Math.round(0.14 * fps));
  const beatOpacity = interpolate(beatLocalFrame, [0, fadeFrames], [0.76, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const beatLiftY = interpolate(beatLocalFrame, [0, liftFrames], [8, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const isLight = surface === "light";
  const mutedColor = isLight
    ? "rgba(20, 20, 20, 0.56)"
    : "rgba(243, 239, 230, 0.66)";
  const activeWordAccent = keywordColor || (isLight ? theme.activeWordLight : theme.activeWordDark);
  const spokenSettledColor =
    textColor ||
    (isLight ? theme.ink : theme.parchment);
  const underlineGoldColor = isLight ? theme.crimson : theme.gold;
  const underlineCrimsonAccent = theme.crimson;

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
        lineHeight: 1.5,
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
        const gapToNext = nextStartFrame - item.endFrame;
        const activeEnd =
          gapToNext <= 4
            ? Math.max(item.startFrame + 1, nextStartFrame - 1)
            : Math.max(item.startFrame + 1, item.endFrame + 2);
        const isSpokenNow =
          globalFrame >= item.startFrame && globalFrame <= activeEnd;
        const hasBeenSpoken = globalFrame > activeEnd;
        const isHeroKeyword = idx === activeBeat.heroWordIndex;

        const popSpring = isSpokenNow
          ? spring({
              frame: Math.max(0, globalFrame - item.startFrame),
              fps,
              config: { damping: 12, stiffness: 260, mass: 0.55 },
            })
          : 0;
        const scaleLift = isSpokenNow
          ? 1.0 + popSpring * 0.12
          : hasBeenSpoken
            ? 1.0
            : 0.98;
        const popY = isSpokenNow ? -3 * popSpring : 0;

        const underlineSpan = Math.min(Math.round(0.28 * fps), Math.max(3, wordSpan));
        const showUnderline = isSpokenNow || (isHeroKeyword && hasBeenSpoken);
        const underlineProgress = showUnderline
          ? interpolate(
              globalFrame,
              [item.startFrame, item.startFrame + underlineSpan],
              [0, 1],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
            )
          : 0;

        let wordColor = mutedColor;
        if (isSpokenNow) {
          wordColor = activeWordAccent;
        } else if (hasBeenSpoken) {
          wordColor = isHeroKeyword ? activeWordAccent : spokenSettledColor;
        }

        return (
          <span
            key={`${activeBeatIndex}-${idx}-${item.word}`}
            style={{
              position: "relative",
              display: "inline-block",
              padding: "0 4px",
              color: wordColor,
              scale: `${scaleLift.toFixed(3)}`,
              translate: `0px ${popY.toFixed(1)}px`,
              textShadow: !isLight
                ? isSpokenNow
                  ? `0 4px 16px rgba(0, 0, 0, 0.96), 0 0 22px ${theme.activeWordGlow}`
                  : "0 3px 12px rgba(0, 0, 0, 0.92), 0 1px 4px rgba(0, 0, 0, 0.85)"
                : undefined,
            }}
          >
            {item.word}
            {showUnderline && underlineProgress > 0.02 ? (
              <ThinGoldHeroUnderline
                color={underlineGoldColor}
                accentColor={isSpokenNow ? underlineCrimsonAccent : undefined}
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

export const CaptionLayerContext = createContext<{ suppressInSceneCaptions: boolean }>({
  suppressInSceneCaptions: false,
});

export const CaptionLayerProvider: React.FC<{
  suppressInSceneCaptions: boolean;
  children: React.ReactNode;
}> = ({ suppressInSceneCaptions, children }) => (
  <CaptionLayerContext.Provider value={{ suppressInSceneCaptions }}>
    {children}
  </CaptionLayerContext.Provider>
);

/**
 * TikTok / Reels / Shorts Safe-Zone Word-Pop Caption Strip:
 * Positioned cleanly above bottom descriptions & clear of right-side action buttons in 9:16.
 */
export const WordPopCaptionStage: React.FC<{
  displayText: string;
  sceneWords: WordTiming[];
  wordTimings?: WordTimingEntry[];
  sceneId?: string;
  sceneStartFrame: number;
  sceneDurationFrames: number;
  highlightWords?: string[];
  fontRole?: "display" | "accent" | "body";
  fontSize?: number;
  isFixedOverlay?: boolean;
  containerStyle?: React.CSSProperties;
}> = ({
  displayText,
  sceneWords,
  wordTimings,
  sceneId,
  sceneStartFrame,
  sceneDurationFrames,
  highlightWords,
  fontRole = "body",
  fontSize = 56,
  isFixedOverlay = false,
  containerStyle,
}) => {
  const theme = useTheme();
  const { suppressInSceneCaptions } = useContext(CaptionLayerContext);

  if (suppressInSceneCaptions && !isFixedOverlay) {
    return null;
  }

  return (
    <div
      style={{
        position: "absolute",
        bottom: isFixedOverlay ? BRAND_CONFIG.tiktokSafeZone.bottom + 52 : 68,
        left: isFixedOverlay ? BRAND_CONFIG.tiktokSafeZone.left + 6 : 6,
        right: isFixedOverlay ? BRAND_CONFIG.tiktokSafeZone.right + 14 : 14,
        minHeight: 156,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "14px 20px",
        borderRadius: 12,
        backgroundColor: "rgba(10, 10, 10, 0.78)",
        border: `1px solid rgba(255, 255, 255, 0.09)`,
        borderBottom: `3px solid ${theme.gold}`,
        boxShadow: "0 14px 32px rgba(0, 0, 0, 0.6)",
        zIndex: isFixedOverlay ? 420 : 60,
        pointerEvents: "none",
        ...containerStyle,
      }}
    >
      <LiveWordHighlighter
        displayText={displayText}
        sceneWords={sceneWords}
        wordTimings={wordTimings}
        sceneId={sceneId}
        sceneStartFrame={sceneStartFrame}
        sceneDurationFrames={sceneDurationFrames}
        highlightWords={highlightWords}
        fontRole={fontRole}
        fontSize={fontSize}
        surface="dark"
      />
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
