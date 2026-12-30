import React, { createContext, useContext, useMemo } from "react";
import { loadFont as loadCairo } from "@remotion/google-fonts/Cairo";
import { loadFont as loadIbmPlexSansArabic } from "@remotion/google-fonts/IBMPlexSansArabic";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import rough from "roughjs";
import { BRAND_CONFIG, getStopMotionStep } from "../../config/brand";
import { ATHAR_SAFE_ZONES, ATHAR_Z_INDEX } from "../../visual_engine/theme";
import { tokenizeBidiStatSegments } from "../../visual_engine/tokens";
import { useTheme } from "./ThemeContext";
import type { WordTiming, WordTimingEntry } from "./types";

const cairo = loadCairo("normal", {
  weights: ["400", "600", "700", "800", "900"],
  subsets: ["arabic", "latin"],
  ignoreTooManyRequestsWarning: true,
});

const ibmPlexArabic = loadIbmPlexSansArabic("normal", {
  weights: ["400", "500", "600", "700"],
  subsets: ["arabic", "latin"],
  ignoreTooManyRequestsWarning: true,
});

export const ARABIC_FONT_FAMILIES = {
  display: cairo.fontFamily,
  accent: cairo.fontFamily,
  body: ibmPlexArabic.fontFamily,
} as const;

export const normalizeArabicQuestionPunctuation = (text: string): string => {
  const raw = text || "";
  if (!raw || !raw.includes("?")) return raw;
  return /[\u0600-\u06FF]/.test(raw) ? raw.replace(/\?+/g, "؟") : raw;
};

export const normalizeArabicToken = (token: string): string => {
  return normalizeArabicQuestionPunctuation(token)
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
const POWER_IMPACT_KEYWORDS = [
  "تنتبه",
  "تخسر",
  "أول",
  "سر",
  "قوة",
  "خدعة",
  "حيلة",
  "وهم",
  "خطر",
  "دائما",
  "أبدا",
  "النفس",
  "النفسي",
  "العقل",
  "تأثير",
  "سيطرة",
  "القرار",
  "الفخ",
  "التلاعب",
  "الحقيقة",
  "صدمة",
  "قانون",
  "سلطة",
  "صمت",
  "يكرهون",
  "تتجاهل",
  "الجميع",
  "لحظة",
  "خطأ",
  "أخطر",
  "أهم",
].map(normalizeArabicToken);

export const alignDisplayWordsToTimings = (
  displayText: string,
  sceneWords: WordTiming[],
  sceneStartFrame: number,
  sceneDurationFrames: number,
  fps = 30,
): AlignedDisplayWord[] => {
  const minWordFrames = Math.max(2, Math.round(0.066 * fps));
  const minOpeningGapPerWord = Math.max(3, Math.round(0.1 * fps));
  const normalizedDisplay = normalizeArabicQuestionPunctuation(displayText);
  const displayWords = normalizedDisplay.trim().split(/\s+/).filter(Boolean);
  if (displayWords.length === 0) return [];

  if (!sceneWords || sceneWords.length === 0) {
    const step = Math.max(1, sceneDurationFrames / displayWords.length);
    return displayWords.map((word, idx) => ({
      word,
      startFrame: Math.round(sceneStartFrame + idx * step),
      endFrame: Math.round(sceneStartFrame + (idx + 1) * step),
    }));
  }

  const safeDurFrames = Math.max(displayWords.length * minWordFrames, Math.round(sceneDurationFrames));
  const sceneEndFrame = sceneStartFrame + safeDurFrames;

  // Helper to rebalance cleanly if word timings exhibit a gross single-word stall (>1.6s or >48% of a 4+ word scene)
  // or drop trailing words past sceneEndFrame.
  const repairIfStalled = (items: AlignedDisplayWord[]): AlignedDisplayWord[] => {
    if (items.length < 2) return items;
    const stallThreshold = Math.max(Math.round(1.6 * fps), Math.round(safeDurFrames * 0.48));
    const hasStalledWord =
      items.length >= 4 &&
      items.some((it, i) => {
        const effectiveSpan =
          i < items.length - 1
            ? Math.max(it.endFrame - it.startFrame, items[i + 1].startFrame - it.startFrame)
            : it.endFrame - it.startFrame;
        return effectiveSpan > stallThreshold;
      });
    const outOfBoundsCount = items.filter((it) => it.startFrame >= sceneEndFrame - minWordFrames).length;
    const tailCompressed =
      items.length >= 5 &&
      items.slice(-Math.min(3, Math.floor(items.length / 2))).every((it) => it.endFrame - it.startFrame <= minWordFrames + 1) &&
      items[0].endFrame - items[0].startFrame > minWordFrames * 6;
    if (hasStalledWord || outOfBoundsCount > 0 || tailCompressed) {
      const step = Math.max(1, safeDurFrames / items.length);
      return items.map((it, idx) => {
        const sf = Math.round(sceneStartFrame + idx * step);
        const ef = Math.max(sf + minWordFrames, Math.min(sceneEndFrame, Math.round(sceneStartFrame + (idx + 1) * step)));
        return { word: it.word, startFrame: sf, endFrame: ef };
      });
    }
    return items.map((it, idx) => {
      const maxStart = Math.max(sceneStartFrame, sceneEndFrame - (items.length - idx) * minWordFrames);
      const sf = Math.min(maxStart, Math.max(sceneStartFrame, it.startFrame));
      const nextFloor = idx < items.length - 1 ? Math.max(sf + minWordFrames, items[idx + 1].startFrame) : sceneEndFrame;
      const ef = Math.max(sf + minWordFrames, Math.min(sceneEndFrame, Math.min(it.endFrame, nextFloor)));
      return { word: it.word, startFrame: sf, endFrame: ef };
    });
  };

  // Exact 1:1 token lock when displayText and spokenText produce identical word counts
  if (displayWords.length === sceneWords.length) {
    let prevStart = sceneStartFrame;
    const exact = displayWords.map((word, idx) => {
      const sf = Math.max(prevStart, sceneWords[idx].startFrame);
      const ef = Math.max(sf + minWordFrames, sceneWords[idx].endFrame);
      prevStart = sf;
      return {
        word,
        startFrame: sf,
        endFrame: ef,
      };
    });
    return repairIfStalled(exact);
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
            Math.max(sceneStartFrame, sceneWords[j].startFrame) + minWordFrames,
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
        endFrame: Math.max(sf + minWordFrames, sceneWords[fallbackSubIdx].endFrame),
      };
    }
    return null;
  });

  // Fill any unmatched gap monotonically between nearest matched left/right neighbors
  const firstFrame = Math.max(sceneStartFrame, sceneWords[0]?.startFrame ?? sceneStartFrame);
  const lastFrame = Math.max(
    firstFrame + displayWords.length * minWordFrames,
    sceneWords[sceneWords.length - 1]?.endFrame ?? sceneStartFrame + sceneDurationFrames,
  );

  // Drop a colliding first matched anchor if it leaves < ~0.1s per opening unmatched word
  const firstMatchedIdx = aligned.findIndex((a) => a !== null);
  if (
    firstMatchedIdx > 0 &&
    aligned[firstMatchedIdx]!.startFrame - sceneStartFrame < firstMatchedIdx * minOpeningGapPerWord
  ) {
    for (let i = firstMatchedIdx; i < aligned.length; i++) {
      if (aligned[i] && aligned[i]!.startFrame - sceneStartFrame < i * minOpeningGapPerWord) {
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
        ? Math.max(leftFrame + (nextIdx - prevIdx) * minWordFrames, aligned[nextIdx]!.startFrame)
        : Math.max(leftFrame + (displayWords.length - prevIdx) * minWordFrames, lastFrame);
    const gapCount = nextIdx - prevIdx;
    const posInGap = idx - prevIdx;
    const span = Math.max(gapCount * minWordFrames, rightFrame - leftFrame);

    const sf = Math.round(leftFrame + ((posInGap - 1) / gapCount) * span);
    const ef = Math.max(sf + minWordFrames, Math.round(leftFrame + (posInGap / gapCount) * span));
    return {
      word,
      startFrame: sf,
      endFrame: ef,
    };
  });

  let monotonicEnd = sceneStartFrame;
  const monotonic = filled.map((item) => {
    const sf = Math.max(monotonicEnd, item.startFrame);
    const ef = Math.max(sf + minWordFrames, item.endFrame);
    monotonicEnd = sf;
    return { word: item.word, startFrame: sf, endFrame: ef };
  });
  return repairIfStalled(monotonic);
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
  defaultSpanFrames?: number,
  fps = 30,
): { startFrame: number; endFrame: number } => {
  const safeSpan = defaultSpanFrames ?? Math.max(12, Math.round(0.8 * fps));
  const tailPad = Math.max(3, Math.round(0.13 * fps));
  const headLead = Math.max(4, Math.round(0.26 * fps));
  const minSpan = Math.max(8, Math.round(0.45 * fps));
  const minFallback = Math.max(6, Math.round(0.33 * fps));
  const fallbackStart = sceneStartFrame + Math.round(sceneDurationFrames * defaultStartProgress);
  const fallbackEnd = Math.min(
    sceneStartFrame + sceneDurationFrames - tailPad,
    fallbackStart + safeSpan,
  );
  if (!phrase || !sceneWords || sceneWords.length === 0) {
    return { startFrame: fallbackStart, endFrame: Math.max(fallbackStart + minFallback, fallbackEnd) };
  }

  const targetTokens = phrase
    .trim()
    .split(/\s+/)
    .map(normalizeArabicToken)
    .filter(Boolean);
  if (targetTokens.length === 0) {
    return { startFrame: fallbackStart, endFrame: Math.max(fallbackStart + minFallback, fallbackEnd) };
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
      const endFrame = Math.max(startFrame + minSpan, lastWord.endFrame + tailPad);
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
        const startFrame = Math.max(sceneStartFrame + headLead, sceneWords[i].startFrame - headLead);
        const endFrame = Math.max(startFrame + minSpan, sceneWords[i].endFrame + tailPad);
        return { startFrame, endFrame };
      }
    }
  }

  return { startFrame: fallbackStart, endFrame: Math.max(fallbackStart + minFallback, fallbackEnd) };
};

export interface KineticBeat {
  words: AlignedDisplayWord[];
  switchStartFrame: number;
  switchEndFrame: number;
  heroWordIndex: number;
}

const LIVE_STOP_WORDS = new Set([
  "في", "من", "الي", "على", "عن", "ان", "او", "ام", "ثم", "بل", "لا", "ما",
  "هو", "هي", "هم", "هن", "انا", "نحن", "انت", "مع", "قد", "كان", "لم", "لن",
  "هذا", "هذه", "ذلك", "تلك", "التي", "الذي", "الذين", "كل", "بين", "بعد", "قبل",
]);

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
  sceneDurationFrames?: number,
): WordTiming[] => {
  if (wordTimings && wordTimings.length > 0) {
    const safeFps = Math.max(1, fps);
    const sceneStartMs = Math.round((sceneStartFrame / safeFps) * 1000);
    const sceneDurMs =
      typeof sceneDurationFrames === "number" && sceneDurationFrames > 0
        ? (sceneDurationFrames / safeFps) * 1000
        : null;
    const firstStartMs = Number(wordTimings[0]?.startMs ?? 0);
    const lastEndMs = Number(wordTimings[wordTimings.length - 1]?.endMs ?? firstStartMs);
    // Only treat wordTimings as scene-local when timestamps genuinely start near 0ms,
    // NOT when global timestamps slightly lead sceneStartMs (e.g. 9800ms vs 10000ms).
    const looksLocal =
      sceneStartMs > 300 &&
      Number.isFinite(firstStartMs) &&
      firstStartMs <= Math.min(sceneStartMs * 0.4, 2500) &&
      (sceneDurMs === null ? lastEndMs < sceneStartMs + 500 : lastEndMs <= sceneDurMs + 800);
    const offsetMs = looksLocal ? sceneStartMs : 0;
    const minWordFrames = Math.max(2, Math.round(0.066 * safeFps));

    const mapped = wordTimings
      .map((wt) => {
        const rawText = String(wt.text ?? (wt as unknown as { word?: string }).word ?? "").trim();
        const rawS = Number(wt.startMs);
        const rawE = Number(wt.endMs);
        if (!rawText || !Number.isFinite(rawS)) return null;
        const sMs = rawS + offsetMs;
        const eMs = Math.max(sMs + 50, (Number.isFinite(rawE) ? rawE : rawS + 120) + offsetMs);
        const sf = Math.max(sceneStartFrame, Math.round((sMs / 1000) * safeFps));
        const ef = Math.max(sf + minWordFrames, Math.round((eMs / 1000) * safeFps));
        return {
          word: rawText,
          sceneId,
          startMs: sMs,
          endMs: eMs,
          startFrame: sf,
          endFrame: ef,
        };
      })
      .filter((entry): entry is WordTiming => entry !== null);

    if (mapped.length > 0) {
      // Reject severely out-of-window timings that would push every word off the end of this scene
      const sceneEndFrame = sceneDurationFrames ? sceneStartFrame + sceneDurationFrames : null;
      const startsAfterScene =
        sceneEndFrame !== null && mapped[0].startFrame >= sceneEndFrame - minWordFrames;
      if (!startsAfterScene) {
        return mapped;
      }
    }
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

    // At most ONE hero keyword per beat (never an Arabic stop-word)
    let heroWordIndex = -1;
    for (let wIdx = 0; wIdx < beatWords.length; wIdx++) {
      const norm = normalizeArabicToken(beatWords[wIdx].word);
      if (!norm || LIVE_STOP_WORDS.has(norm)) continue;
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
  highlightedPhrase?: string;
  fontRole?: "display" | "accent" | "body";
  fontSize?: number;
  /** "dark" (warm charcoal) or "light" (obsidian card) for figure-ground contrast */
  surface?: "dark" | "light";
  /** "documentary" uses dignified clean illumination (zero bouncing orange underline); "kinetic" keeps underline highlights */
  subtitleVariant?: "documentary" | "kinetic";
  textColor?: string;
  keywordColor?: string;
  align?: "center" | "right" | "left";
  maxWidth?: number;
  style?: React.CSSProperties;
}

/**
 * Word-Pop RTL Arabic Kinetic Caption Renderer (Dual Coding & Cognitive Load):
 * - Displays crisp Arabic documentary phrasing with active spoken illumination (no bouncing orange underline in documentary mode)
 * - Uses unbroken word spans + generous ligature padding so Arabic words like `فخ` never clip into `خ`.
 */
export const LiveWordHighlighter: React.FC<LiveWordHighlighterProps> = ({
  displayText,
  sceneWords,
  wordTimings,
  sceneId = "Scene",
  sceneStartFrame,
  sceneDurationFrames,
  highlightWords = [],
  highlightedPhrase,
  fontRole = "body",
  fontSize = 60,
  surface = "dark",
  subtitleVariant = "kinetic",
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

  const phraseTokens = useMemo(
    () =>
      (highlightedPhrase ?? "")
        .trim()
        .split(/\s+/)
        .map(normalizeArabicToken)
        .filter((t) => t.length >= 2),
    [highlightedPhrase],
  );

  const mergedHighlightWords = useMemo(() => {
    const out = [...highlightWords];
    for (const token of phraseTokens) {
      if (!out.includes(token)) out.push(token);
    }
    return out;
  }, [highlightWords, phraseTokens]);

  const boostTokenSet = useMemo(() => {
    const set = new Set<string>(POWER_IMPACT_KEYWORDS);
    for (const w of mergedHighlightWords) {
      const norm = normalizeArabicToken(w);
      if (norm) set.add(norm);
    }
    return set;
  }, [mergedHighlightWords]);

  const effectiveSceneWords = useMemo(
    () => resolveSceneWordTimings(sceneWords, wordTimings, sceneId, sceneStartFrame, fps),
    [sceneWords, wordTimings, sceneId, sceneStartFrame, fps],
  );

  const alignedWords = useMemo(
    () =>
      alignDisplayWordsToTimings(
        normalizeArabicQuestionPunctuation(displayText),
        effectiveSceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        fps,
      ),
    [displayText, effectiveSceneWords, sceneStartFrame, sceneDurationFrames, fps],
  );

  const beats = useMemo(
    () =>
      buildKineticBeats(
        alignedWords,
        mergedHighlightWords,
        sceneStartFrame,
        sceneDurationFrames,
      ),
    [alignedWords, mergedHighlightWords, sceneStartFrame, sceneDurationFrames],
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

  const isDocumentaryMode = subtitleVariant === "documentary";
  const fontFamily = isDocumentaryMode ? ARABIC_FONT_FAMILIES.body : ARABIC_FONT_FAMILIES[fontRole];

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
        gap: isDocumentaryMode ? "8px 12px" : "12px 18px",
        maxWidth,
        width: "100%",
        paddingInline: 8,
        overflow: "visible",
        fontFamily,
        fontSize,
        fontWeight: isDocumentaryMode ? 600 : 700,
        lineHeight: 1.52,
        textAlign: align,
        opacity: beatOpacity,
        translate: `0px ${beatLiftY.toFixed(1)}px`,
        ...style,
      }}
    >
      {activeBeat.words.map((item, idx) => {
        const minWordSpan = Math.max(4, Math.round(0.13 * fps));
        const maxGapMerge = Math.max(3, Math.round(0.13 * fps));
        const activeTail = Math.max(2, Math.round(0.066 * fps));
        const wordSpan = Math.max(minWordSpan, item.endFrame - item.startFrame);
        const nextStartFrame =
          idx < activeBeat.words.length - 1
            ? activeBeat.words[idx + 1].startFrame
            : activeBeat.switchEndFrame;
        const gapToNext = nextStartFrame - item.endFrame;
        const activeEnd =
          gapToNext <= maxGapMerge
            ? Math.max(item.startFrame + 1, nextStartFrame - 1)
            : Math.max(item.startFrame + 1, item.endFrame + activeTail);
        const isSpokenNow =
          globalFrame >= item.startFrame && globalFrame <= activeEnd;
        const hasBeenSpoken = globalFrame > activeEnd;
        const isHeroKeyword = idx === activeBeat.heroWordIndex;
        const normWord = normalizeArabicToken(item.word);
        const isPowerBoost =
          Boolean(normWord) &&
          !LIVE_STOP_WORDS.has(normWord) &&
          (boostTokenSet.has(normWord) ||
            phraseTokens.some((pt) => normWord === pt || (pt.length >= 3 && normWord.includes(pt))));
        const isBoosted = isHeroKeyword || isPowerBoost;

        const popSpring = isSpokenNow && !isDocumentaryMode
          ? spring({
              frame: Math.max(0, globalFrame - item.startFrame),
              fps,
              config: { damping: 11, stiffness: 320, mass: 0.5 },
            })
          : 0;
        const boostExtra = isPowerBoost ? 0.14 : 0.08;
        const scaleLift = isDocumentaryMode
          ? 1.0
          : isSpokenNow
            ? 1.0 + popSpring * boostExtra
            : hasBeenSpoken
              ? isBoosted
                ? 1.03
                : 1.0
              : 0.99;
        const popY = isDocumentaryMode ? 0 : (isSpokenNow ? (isPowerBoost ? -4 : -3) * popSpring : 0);

        const underlineSpan = Math.min(Math.round(0.28 * fps), Math.max(3, wordSpan));
        const showUnderline = false;
        void wordSpan;
        void underlineSpan;
        const underlineProgress = showUnderline
          ? interpolate(
              globalFrame,
              [item.startFrame, item.startFrame + underlineSpan],
              [0, 1],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
            )
          : 0;

        const dangerBoostAccent =
          theme.crimson === "#DC2626" ? "#F87171" : theme.crimson;
        const resolvedWordAccent = isDocumentaryMode
          ? "#F5E6C4"
          : isPowerBoost && isSpokenNow
            ? dangerBoostAccent
            : activeWordAccent;

        let wordColor = isDocumentaryMode ? "#F3F0E8" : mutedColor;
        if (isSpokenNow) {
          wordColor = isDocumentaryMode ? "#F5E6C4" : resolvedWordAccent;
        } else if (hasBeenSpoken) {
          wordColor = isDocumentaryMode
            ? isBoosted
              ? "#C9A86A"
              : "#F3F0E8"
            : isBoosted
              ? activeWordAccent
              : spokenSettledColor;
        }

        const glowShadow = isDocumentaryMode
          ? isSpokenNow
            ? "0 2px 10px rgba(0, 0, 0, 0.95), 0 0 12px rgba(201, 168, 106, 0.45)"
            : "0 2px 8px rgba(0, 0, 0, 0.92)"
          : isPowerBoost
            ? `0 4px 18px rgba(0, 0, 0, 0.96), 0 0 26px rgba(220, 38, 38, 0.62), 0 0 14px ${theme.activeWordGlow}`
            : `0 4px 16px rgba(0, 0, 0, 0.96), 0 0 22px ${theme.activeWordGlow}`;

        const containsLatinDigits = /\d/.test(item.word);
        return (
          <span
            key={`${activeBeatIndex}-${idx}-${item.word}`}
            style={{
              position: "relative",
              display: "inline-block",
              padding: "0 12px",
              overflow: "visible",
              color: wordColor,
              transform:
                popY !== 0 || scaleLift !== 1
                  ? `translate3d(0px, ${popY.toFixed(1)}px, 0px) scale(${scaleLift.toFixed(3)})`
                  : undefined,
              textShadow: !isLight
                ? isSpokenNow
                  ? glowShadow
                  : "0 3px 12px rgba(0, 0, 0, 0.94), 0 1px 4px rgba(0, 0, 0, 0.88)"
                : undefined,
            }}
          >
            {containsLatinDigits
              ? tokenizeBidiStatSegments(item.word).map((seg, segIdx) =>
                  seg.isNumericLtr ? (
                    <span
                      key={`b-${segIdx}`}
                      dir="ltr"
                      style={{ unicodeBidi: "isolate", display: "inline-block" }}
                    >
                      {seg.text}
                    </span>
                  ) : (
                    <React.Fragment key={`t-${segIdx}`}>{seg.text}</React.Fragment>
                  ),
                )
              : item.word}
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

export const CaptionLayerContext = createContext<{
  suppressInSceneCaptions: boolean;
  reserveCaptionZone: boolean;
}>({
  suppressInSceneCaptions: false,
  reserveCaptionZone: false,
});

export const useCaptionLayer = () => useContext(CaptionLayerContext);

export const CaptionLayerProvider: React.FC<{
  suppressInSceneCaptions: boolean;
  reserveCaptionZone?: boolean;
  children: React.ReactNode;
}> = ({ suppressInSceneCaptions, reserveCaptionZone = suppressInSceneCaptions, children }) => (
  <CaptionLayerContext.Provider value={{ suppressInSceneCaptions, reserveCaptionZone }}>
    {children}
  </CaptionLayerContext.Provider>
);

const PROPER_NAME_BEFORE_ALA_RE =
  /(?:^|\s)(?:ابن|بن|أبو|ابو|أبي|ابي|الدكتور|د\.|الأستاذ|استاذ|الشيخ|الإمام|الامام|الملك|الأمير|الامير|السلطان|القاضي|الكاتب|الباحث|السيد|يدعى|يُدعى|اسمه|محمد|أحمد|احمد|حسين|حسن|طارق|عمر|خالد|سعيد|صلاح)\s+$/;
const PROPER_NAME_AFTER_ALA_RE =
  /^\s+(?:بن|باشا|أفندي|افندي|عزت|كلاي|آل)(?=\s|[،.؟!:؛]|$)/;

/**
 * Normalizes mistyped standalone preposition `علي` -> `على` cleanly while
 * preserving personal names (e.g., `عليّ`, `علي بن`, `الإمام علي`, `محمد علي`).
 */
export const normalizeArabicDisplayCopy = (text: string | undefined): string => {
  const raw = String(text || "");
  if (!raw) return raw;
  let out = raw;
  if (out.includes("علي")) {
    out = out.replace(
      /(?<![\u0621-\u064A])ع[\u064B-\u065F]*ل[\u064B-\u065F]*ي[\u064B-\u065F]*(?![\u0621-\u064A])/g,
      (match, offset: number, full: string) => {
        if (match.includes("\u0651")) return match;
        const before = full.slice(0, offset);
        const after = full.slice(offset + match.length);
        if (PROPER_NAME_BEFORE_ALA_RE.test(before) || PROPER_NAME_AFTER_ALA_RE.test(after)) {
          return match;
        }
        return `على${match.slice("علي".length)}`;
      },
    );
  }
  // Enforce `حوّل` shadda when used as imperative/past verb ("حوّل X إلى Y") without touching preposition `حول`
  if (out.includes("حول")) {
    out = out.replace(
      /(?<![\u0621-\u064A])حول(?=\s+(?:[\u0621-\u064A]+\s+){1,3}(?:إلى|الى)\b)/g,
      "حوّل",
    );
  }
  return out;
};

const DANGLING_ARABIC_TAIL = new Set([
  "في", "من", "على", "الى", "عن", "مع", "بين", "لا", "ما", "لم", "لن",
  "ليس", "ليست", "ان", "انها", "انه", "فان", "هذا", "هذه", "التي", "الذي",
  "الذين", "هو", "هي", "كان", "قد", "او", "ثم", "لكن", "و", "يبدو", "تبدو",
  "حتى", "عند", "بعد", "قبل", "بصدق",
]);

/**
 * Condenses card headlines WITHOUT ever stripping Arabic function/negation words
 * (`لا`, `ما`, `في`, `هذا`) or cutting mid-clause on a dangling particle.
 */
export const toConciseCardHeadline = (
  candidate: string | undefined,
  narrationText: string | undefined,
  maxWords = 6,
): string => {
  const cleanCand = normalizeArabicDisplayCopy(normalizeArabicQuestionPunctuation(candidate || ""))
    .replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const cleanNarr = normalizeArabicDisplayCopy(normalizeArabicQuestionPunctuation(narrationText || ""))
    .replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleanCand) return "";
  const candWords = cleanCand.split(/\s+/).filter(Boolean);
  const candNorm = candWords.map(normalizeArabicToken).join(" ");
  const narrNorm = cleanNarr ? cleanNarr.split(/\s+/).map(normalizeArabicToken).join(" ") : "";

  if (candWords.length <= maxWords && (!narrNorm || candNorm !== narrNorm || candWords.length <= 3)) {
    return cleanCand;
  }

  // Prefer an intact grammatical sub-clause separated by punctuation or conjunctions
  const clauses = cleanCand
    .split(/[:—–،؛.!؟\n]+|\s+(?=(?:فإن|فان|لأن|لان|حيث|لكن|بينما|عندما|ثم)\s+)/)
    .map((c) => c.replace(/^[\s:—–،؛.]+|[\s:—–،؛.]+$/g, "").trim())
    .filter(Boolean);

  for (const cl of clauses) {
    const clWords = cl.split(/\s+/).filter(Boolean);
    const tailNorm = normalizeArabicToken(clWords[clWords.length - 1] || "");
    const clNorm = clWords.map(normalizeArabicToken).join(" ");
    if (
      clWords.length >= 2 &&
      clWords.length <= maxWords &&
      clNorm !== narrNorm &&
      !DANGLING_ARABIC_TAIL.has(tailNorm)
    ) {
      return cl;
    }
  }

  // Contiguous prefix/suffix slice stopping only at a non-dangling word boundary
  const trimmed = candWords.slice(0, maxWords);
  while (trimmed.length > 2 && DANGLING_ARABIC_TAIL.has(normalizeArabicToken(trimmed[trimmed.length - 1] || ""))) {
    trimmed.pop();
  }
  if (trimmed.map(normalizeArabicToken).join(" ") === narrNorm && trimmed.length > 2) {
    trimmed.pop();
  }
  return trimmed.join(" ");
};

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
  highlightedPhrase?: string;
  fontRole?: "display" | "accent" | "body";
  fontSize?: number;
  isFixedOverlay?: boolean;
  subtitleVariant?: "documentary" | "kinetic";
  containerStyle?: React.CSSProperties;
}> = ({
  displayText,
  sceneWords,
  wordTimings,
  sceneId,
  sceneStartFrame,
  sceneDurationFrames,
  highlightWords,
  highlightedPhrase,
  fontRole = "body",
  fontSize = 56,
  isFixedOverlay = false,
  subtitleVariant,
  containerStyle,
}) => {
  const { width, height } = useVideoConfig();
  const isVertical = height > width;
  const isLandscape = width > height;
  const { suppressInSceneCaptions } = useContext(CaptionLayerContext);

  if (suppressInSceneCaptions && !isFixedOverlay) {
    return null;
  }

  const resolvedVariant = subtitleVariant ?? "documentary";
  const effectiveFontSize =
    isLandscape ? Math.min(40, Math.max(32, fontSize)) : isVertical || isFixedOverlay ? Math.max(46, Math.min(58, fontSize)) : fontSize;

  return (
    <div
      data-component="WordPopCaptionStage"
      data-subtitle-variant={resolvedVariant}
      style={{
        position: "absolute",
        ...(isLandscape && isFixedOverlay
          ? {
              bottom: 36,
              left: "50%",
              transform: "translateX(-50%)",
              width: "min(82%, 1260px)",
              minHeight: 68,
              padding: "10px 28px",
              borderRadius: 999,
              backgroundColor: "rgba(10, 11, 13, 0.80)",
              border: "1px solid rgba(201, 168, 106, 0.24)",
              boxShadow: "0 12px 30px rgba(10, 11, 13, 0.72)",
            }
          : {
              bottom: isFixedOverlay ? ATHAR_SAFE_ZONES.trackA9x16.bottom - 140 : 68,
              left: isFixedOverlay ? ATHAR_SAFE_ZONES.trackA9x16.left : 6,
              right: isFixedOverlay ? ATHAR_SAFE_ZONES.trackA9x16.right : 14,
              minHeight: 96,
              padding: "12px 22px",
              borderRadius: 16,
              backgroundColor: "rgba(10, 11, 13, 0.82)",
              border: "1px solid rgba(201, 168, 106, 0.22)",
              boxShadow: "0 14px 32px rgba(10, 11, 13, 0.72)",
            }),
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: isFixedOverlay ? ATHAR_Z_INDEX.unifiedSubtitles : 35,
        pointerEvents: "none",
        ...containerStyle,
      }}
    >
      <LiveWordHighlighter
        displayText={normalizeArabicQuestionPunctuation(displayText)}
        sceneWords={sceneWords}
        wordTimings={wordTimings}
        sceneId={sceneId}
        sceneStartFrame={sceneStartFrame}
        sceneDurationFrames={sceneDurationFrames}
        highlightWords={highlightWords}
        highlightedPhrase={highlightedPhrase}
        fontRole={fontRole}
        fontSize={effectiveFontSize}
        subtitleVariant={resolvedVariant}
        maxWidth={isLandscape ? 1200 : 860}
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
  staggerFrames,
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const step = getStopMotionStep(fps);
  const steppedFrame = Math.floor(frame / step) * step;
  const resolvedStagger = staggerFrames ?? Math.max(4, Math.round(0.133 * fps));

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
      config: { damping: 14, stiffness: 150, mass: 0.75 },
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
          color: BRAND_CONFIG.palette.parchment,
          backgroundColor: "rgba(15, 14, 13, 0.94)",
          padding: "28px 34px",
          borderRadius: 10,
          border: `2px solid rgba(212, 175, 55, 0.45)`,
          boxShadow:
            "0 22px 44px rgba(0, 0, 0, 0.78), 0 0 0 1px rgba(255,255,255,0.06)",
          textAlign: "center",
          opacity: enter,
          transform: `translate3d(0px, ${((1 - enter) * 26).toFixed(1)}px, 0px)`,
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
        const wordStart = delayFrames + idx * resolvedStagger;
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
            {tokenizeBidiStatSegments(word).map((seg, segIdx) =>
              seg.isNumericLtr ? (
                <span
                  key={`b-${segIdx}`}
                  dir="ltr"
                  style={{ unicodeBidi: "isolate", display: "inline-block" }}
                >
                  {seg.text}
                </span>
              ) : (
                <React.Fragment key={`t-${segIdx}`}>{seg.text}</React.Fragment>
              ),
            )}
          </span>
        );
      })}
    </div>
  );
};
