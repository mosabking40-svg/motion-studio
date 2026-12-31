import React, { useMemo } from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import {
  ARABIC_FONT_FAMILIES,
  alignDisplayWordsToTimings,
  normalizeArabicQuestionPunctuation,
  normalizeArabicToken,
  resolveSceneWordTimings,
  type AlignedDisplayWord,
} from "../ArabicKineticText";
import type { SceneTiming, VideoSceneSpec, WordTiming, WordTimingEntry } from "../types";
import {
  COLLAGE_PALETTE,
  filterHighlightWords,
  isArabicHighlightStopWord,
  normalizeArabicDisplayTypos,
  resolveAccentColor,
  stripCaptionQuoteMarks,
} from "./palette";

export interface KaraokePhraseChunk {
  words: AlignedDisplayWord[];
  switchStartFrame: number;
  switchEndFrame: number;
}

/**
 * Splits word-aligned Arabic speech into crisp 3–5 word RTL karaoke phrases.
 * Strictly caps every chunk's display span at `<= 2.2s` so subtitles never freeze for 4+ seconds.
 */
export function chunkKaraokeCaptionPhrases(
  alignedWords: ReadonlyArray<AlignedDisplayWord>,
  fps: number,
  options: { maxWords?: number; minWords?: number; maxDurationSec?: number } = {},
): KaraokePhraseChunk[] {
  if (!alignedWords || alignedWords.length === 0) return [];
  const safeFps = Math.max(1, fps);
  const maxWords = Math.max(2, Math.min(5, options.maxWords ?? 5));
  const minWords = Math.max(1, Math.min(maxWords, options.minWords ?? 3));
  const maxDurFrames = Math.max(12, Math.floor((options.maxDurationSec ?? 2.2) * safeFps));

  const chunks: AlignedDisplayWord[][] = [];
  let bucket: AlignedDisplayWord[] = [];

  for (let i = 0; i < alignedWords.length; i += 1) {
    const w = alignedWords[i];
    if (bucket.length === 0) {
      bucket.push(w);
      continue;
    }
    const candidateSpan = w.endFrame - bucket[0].startFrame;
    const prevEndedClause = /[،,.:؛!؟…]$/.test(bucket[bucket.length - 1].word);
    const shouldBreak =
      bucket.length >= maxWords ||
      (candidateSpan > maxDurFrames && bucket.length >= 1) ||
      (prevEndedClause && bucket.length >= minWords);

    if (shouldBreak) {
      chunks.push(bucket);
      bucket = [w];
    } else {
      bucket.push(w);
    }
  }
  if (bucket.length > 0) {
    // Merge single trailing orphan word if span stays <= maxDurFrames and <= maxWords
    if (chunks.length > 0 && bucket.length === 1) {
      const prev = chunks[chunks.length - 1];
      const mergedSpan = bucket[0].endFrame - prev[0].startFrame;
      if (prev.length < maxWords && mergedSpan <= maxDurFrames) {
        prev.push(bucket[0]);
      } else {
        chunks.push(bucket);
      }
    } else {
      chunks.push(bucket);
    }
  }

  // Never leave a lonely 1-word chunk (like "في") when it can safely merge or rebalance
  for (let i = 0; i < chunks.length; i += 1) {
    if (chunks[i].length === 1 && i + 1 < chunks.length && chunks[i + 1].length > 2) {
      chunks[i].push(chunks[i + 1].shift()!);
    } else if (chunks[i].length === 1 && i > 0 && chunks[i - 1].length > 2) {
      chunks[i].unshift(chunks[i - 1].pop()!);
    }
  }

  return chunks.map((words, idx) => {
    const start = words[0].startFrame;
    const naturalEnd =
      idx < chunks.length - 1
        ? chunks[idx + 1][0].startFrame
        : words[words.length - 1].endFrame + Math.round(0.25 * safeFps);
    const cappedEnd = Math.min(Math.max(start + 1, naturalEnd), start + maxDurFrames);
    return {
      words,
      switchStartFrame: start,
      switchEndFrame: cappedEnd,
    };
  });
}

export interface KineticArabicCalloutProps {
  displayText: string;
  sceneWords?: WordTiming[];
  wordTimings?: WordTimingEntry[];
  sceneId?: string;
  sceneStartFrame: number;
  sceneDurationFrames: number;
  highlightWords?: string[];
  accent?: "gold" | "crimson";
  /** True on Scene 0 (frames 0..105) for oversized immediate hook typography */
  isHookScene?: boolean;
}

/**
 * Bold RTL Word-Synced Active Karaoke Callout Typography:
 * - Chunks Arabic speech into crisp 3–5 word RTL phrases (<= 2.2s span; never frozen 4+ sec)
 * - Pops the actively spoken word in warm gold (`#D4AF37`) with subtle scale (`1.04`)
 * - Strictly filters Arabic stop-words out of `highlightWords`
 * - Preserves full Arabic cursive shaping (`paddingInline: "0.24em"`, zero letter-spacing distortion)
 */
export const KineticArabicCallout: React.FC<KineticArabicCalloutProps> = ({
  displayText,
  sceneWords = [],
  wordTimings,
  sceneId = "Scene",
  sceneStartFrame,
  sceneDurationFrames,
  highlightWords = [],
  accent = "gold",
  isHookScene = false,
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);
  const globalFrame = localFrame + sceneStartFrame;

  const effectiveSceneWords = useMemo(
    () =>
      resolveSceneWordTimings(
        sceneWords,
        wordTimings,
        sceneId,
        sceneStartFrame,
        safeFps,
        sceneDurationFrames,
      ),
    [sceneWords, wordTimings, sceneId, sceneStartFrame, safeFps, sceneDurationFrames],
  );

  const sanitizedDisplayText = useMemo(
    () => stripCaptionQuoteMarks(normalizeArabicQuestionPunctuation(normalizeArabicDisplayTypos(displayText))),
    [displayText],
  );

  const alignedWords = useMemo(
    () =>
      alignDisplayWordsToTimings(
        sanitizedDisplayText,
        effectiveSceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        safeFps,
      ),
    [sanitizedDisplayText, effectiveSceneWords, sceneStartFrame, sceneDurationFrames, safeFps],
  );

  const beats = useMemo(
    () =>
      chunkKaraokeCaptionPhrases(
        alignedWords,
        safeFps,
        isLandscape
          ? { maxWords: 5, minWords: 3, maxDurationSec: 2.2 }
          : { maxWords: 3, minWords: 2, maxDurationSec: 1.8 },
      ),
    [alignedWords, safeFps, isLandscape],
  );

  // Runtime safeguard: strictly strip Arabic stop-words from highlighter
  const highlightNormSet = useMemo(
    () =>
      new Set(
        filterHighlightWords(highlightWords)
          .map(normalizeArabicToken)
          .filter((w) => w.length >= 2),
      ),
    [highlightWords],
  );

  let activeBeatIdx = 0;
  for (let i = 0; i < beats.length; i += 1) {
    if (globalFrame >= beats[i].switchStartFrame) {
      activeBeatIdx = i;
    } else if (i > 0 && globalFrame >= beats[i - 1].switchEndFrame) {
      // Never freeze a previous chunk past its 2.2s switchEndFrame cap during a silence gap
      activeBeatIdx = i;
    }
  }
  const activeBeat = beats[activeBeatIdx];
  if (!activeBeat) return null;

  const beatLocal = Math.max(0, globalFrame - activeBeat.switchStartFrame);
  const enter = isHookScene && activeBeatIdx === 0
    ? 1
    : spring({
        frame: beatLocal,
        fps: safeFps,
        config: { damping: 14, stiffness: 260, mass: 0.55 },
      });
  const accentHex = resolveAccentColor(accent);
  const sweepTint =
    accent === "crimson" ? "rgba(198, 40, 40, 0.72)" : "rgba(212, 175, 55, 0.48)";
  const fontSize = isHookScene
    ? isLandscape
      ? 52
      : 66
    : isLandscape
      ? 42
      : 62;

  return (
    <div
      data-component="KineticArabicCallout"
      data-accent={accent}
      data-power-hook={isHookScene ? "true" : "false"}
      data-safe-zone={isLandscape ? "bottom-px" : "tiktok-24pct"}
      dir="rtl"
      lang="ar"
      style={{
        position: "absolute",
        bottom: isLandscape ? 42 : "24%",
        left: "50%",
        transform: `translate(-50%, ${((1 - enter) * 14).toFixed(1)}px)`,
        maxWidth: isLandscape ? "82%" : "88%",
        width: "max-content",
        pointerEvents: "none",
        zIndex: 41,
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "baseline",
        gap: isLandscape ? "6px 14px" : "8px 18px",
        paddingInline: isLandscape ? 18 : 26,
        paddingBlock: isLandscape ? 8 : 12,
        borderRadius: isLandscape ? 0 : 14,
        backgroundColor: isLandscape ? undefined : "rgba(14, 16, 20, 0.72)",
        overflow: "visible",
        textAlign: "center",
      }}
    >
      {activeBeat.words.map((item, idx) => {
        const isStopWord = isArabicHighlightStopWord(item.word);
        const norm = normalizeArabicToken(item.word);
        const isHighlighted =
          !isStopWord &&
          norm.length >= 2 &&
          (highlightNormSet.has(norm) ||
            Array.from(highlightNormSet).some((h) => norm.length >= 4 && h.length >= 4 && (norm.includes(h) || h.includes(norm))));
        const nextWordStart =
          idx < activeBeat.words.length - 1
            ? activeBeat.words[idx + 1].startFrame
            : activeBeat.switchEndFrame;
        const activeWordEnd = Math.min(
          Math.max(item.startFrame + 1, item.endFrame + Math.round(0.08 * safeFps)),
          Math.max(item.startFrame + 1, nextWordStart - 1),
        );
        const isSpokenNow = globalFrame >= item.startFrame && globalFrame <= activeWordEnd;
        const hasBeenSpoken = globalFrame > item.startFrame;
        const sweepProgress = isHighlighted
          ? interpolate(
              globalFrame,
              [item.startFrame - 2, item.startFrame + Math.max(7, Math.round(0.24 * safeFps))],
              [0, 1],
              {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: Easing.out(Easing.cubic),
              },
            )
          : 0;
        const popScale = isSpokenNow && !isStopWord ? 1.04 : 1.0;

        return (
          <span
            key={`${activeBeatIdx}-${idx}-${item.word}`}
            data-highlight-word={isHighlighted ? "true" : "false"}
            data-active-word={isSpokenNow ? "true" : "false"}
            style={{
              position: "relative",
              display: "inline-block",
              paddingInline: "0.24em",
              paddingBlock: "0.06em",
              overflow: "visible",
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize,
              fontWeight: 900,
              lineHeight: 1.4,
              color: isSpokenNow && !isStopWord
                ? COLLAGE_PALETTE.gold
                : hasBeenSpoken
                  ? isHighlighted && accent === "gold" && sweepProgress > 0.55
                    ? "#FFF8DF"
                    : COLLAGE_PALETTE.textPrimary
                  : isHookScene && activeBeatIdx === 0
                    ? COLLAGE_PALETTE.textPrimary
                    : "rgba(242, 239, 233, 0.62)",
              transform: `scale(${popScale.toFixed(3)})`,
              textShadow: isSpokenNow && !isStopWord
                ? "0 3px 10px rgba(0, 0, 0, 0.96), 0 8px 26px rgba(0, 0, 0, 0.84), 0 0 18px rgba(242, 201, 76, 0.28)"
                : "0 4px 18px rgba(0, 0, 0, 0.96), 0 1px 6px rgba(0, 0, 0, 0.92), 0 10px 28px rgba(0, 0, 0, 0.72)",
              zIndex: 1,
            }}
          >
            {isHighlighted && sweepProgress > 0.01 ? (
              <span
                aria-hidden
                style={{
                  position: "absolute",
                  right: 0,
                  top: "14%",
                  bottom: "10%",
                  width: `${(sweepProgress * 100).toFixed(1)}%`,
                  backgroundColor: sweepTint,
                  borderBottom: `3px solid ${accentHex}`,
                  borderRadius: 4,
                  zIndex: -1,
                }}
              />
            ) : null}
            <span
              dir={/\d/.test(item.word) && !/[\u0600-\u06FF]/.test(item.word) ? "ltr" : undefined}
              style={{ unicodeBidi: "isolate" }}
            >
              {item.word}
            </span>
          </span>
        );
      })}
    </div>
  );
};

/**
 * Global Continuous Word-Exact Timeline Builder (Module 5.2).
 * Flattens 100% of spoken words across EVERY scene into ONE monotonic global stream
 * preserving exact Arabic hamzas from `display_text` so beat cuts NEVER drop a word.
 */
export function buildGlobalWordTimeline(
  scenes: ReadonlyArray<Pick<VideoSceneSpec, "id" | "display_text" | "displayText" | "narration" | "word_timings">>,
  sceneTimings: ReadonlyArray<Pick<SceneTiming, "sceneId" | "startFrame" | "endFrame" | "durationFrames" | "word_timings">>,
  allWords: ReadonlyArray<WordTiming>,
  fps: number,
  durationInFrames: number,
): AlignedDisplayWord[] {
  const safeFps = Math.max(1, fps);
  const out: AlignedDisplayWord[] = [];

  for (let idx = 0; idx < scenes.length; idx += 1) {
    const sc = scenes[idx];
    const st = sceneTimings.find((t) => t.sceneId === sc.id) ?? sceneTimings[idx];
    const startFrame = st ? Math.max(0, Math.round(st.startFrame)) : 0;
    const endFrame = st
      ? Math.max(startFrame + 1, Math.round(st.endFrame))
      : Math.max(startFrame + 1, Math.round(durationInFrames));
    const durFrames = Math.max(1, endFrame - startFrame);

    const rawText = String(sc.display_text || sc.displayText || sc.narration || "").trim();
    const cleanedText = stripCaptionQuoteMarks(
      normalizeArabicQuestionPunctuation(normalizeArabicDisplayTypos(rawText)),
    );
    if (!cleanedText) continue;

    const sceneWords = allWords.filter((w) => w.sceneId === sc.id);
    const effective = resolveSceneWordTimings(
      sceneWords,
      sc.word_timings ?? st?.word_timings,
      sc.id,
      startFrame,
      safeFps,
      durFrames,
    );
    const aligned = alignDisplayWordsToTimings(cleanedText, effective, startFrame, durFrames, safeFps);
    const clampedEndLimit = Math.max(startFrame + aligned.length, endFrame);
    for (const w of aligned) {
      // Prevent drifted word timings inside one scene from overflowing into the next scene
      const clampedStart = Math.max(startFrame, Math.min(clampedEndLimit - 1, w.startFrame));
      const clampedEnd = Math.max(clampedStart + 1, Math.min(clampedEndLimit, w.endFrame));
      out.push({ word: w.word, startFrame: clampedStart, endFrame: clampedEnd });
    }
  }

  // Enforce strict global monotonic ordering clamped inside each scene boundary
  // so a drifted word in Scene N NEVER freezes or swallows Scene N+1's spoken words!
  let prevStart = 0;
  return out.map((w) => {
    const sf = Math.max(prevStart, Math.min(Math.max(0, durationInFrames - 1), Math.round(w.startFrame)));
    const ef = Math.max(sf + 1, Math.min(Math.max(sf + 1, durationInFrames), Math.round(w.endFrame)));
    prevStart = sf;
    return { word: w.word, startFrame: sf, endFrame: ef };
  });
}

export interface GlobalKaraokeCaptionsProps {
  globalWords: ReadonlyArray<AlignedDisplayWord>;
  highlightWords?: ReadonlyArray<string>;
  accent?: "gold" | "crimson";
}

/**
 * Single Global Continuous Word-Exact Karaoke Caption Stream.
 * Driven strictly by global Remotion `frame` (never fragile per-scene `<Sequence>` slicing).
 * Renders 3-5 word RTL chunks with active `#D4AF37` gold highlighting and intact Arabic hamzas.
 */
export const GlobalKaraokeCaptions: React.FC<GlobalKaraokeCaptionsProps> = ({
  globalWords,
  highlightWords = [],
  accent = "gold",
}) => {
  const globalFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);

  const chunks = useMemo(
    () =>
      chunkKaraokeCaptionPhrases(
        globalWords,
        safeFps,
        isLandscape
          ? { maxWords: 5, minWords: 3, maxDurationSec: 2.2 }
          : { maxWords: 3, minWords: 2, maxDurationSec: 1.8 },
      ),
    [globalWords, safeFps, isLandscape],
  );

  const highlightNormSet = useMemo(
    () =>
      new Set(
        filterHighlightWords(highlightWords)
          .map(normalizeArabicToken)
          .filter((w) => w.length >= 2),
      ),
    [highlightWords],
  );

  if (chunks.length === 0) return null;

  let activeIdx = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    if (globalFrame >= chunks[i].switchStartFrame) {
      activeIdx = i;
    } else if (i > 0 && globalFrame >= chunks[i - 1].switchEndFrame) {
      // Root-cause fix (00:17-00:21 freeze): NEVER stick on a previous chunk past its 2.2s cap during gaps!
      activeIdx = i;
    } else {
      break;
    }
  }
  const activeChunk = chunks[activeIdx];
  if (!activeChunk) return null;

  const accentHex = resolveAccentColor(accent);
  const fontSize = isLandscape ? 42 : 62;

  return (
    <div
      data-component="GlobalKaraokeCaptions"
      data-word-count={String(globalWords.length)}
      data-chunk-index={String(activeIdx)}
      data-accent={accent}
      data-safe-zone={isLandscape ? "bottom-px" : "tiktok-24pct"}
      dir="rtl"
      lang="ar"
      style={{
        position: "absolute",
        bottom: isLandscape ? 42 : "24%",
        left: "50%",
        transform: "translate3d(-50%, 0px, 0px)",
        maxWidth: isLandscape ? "82%" : "88%",
        width: "max-content",
        pointerEvents: "none",
        zIndex: 41,
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "baseline",
        gap: isLandscape ? "6px 14px" : "8px 18px",
        paddingInline: isLandscape ? 18 : 26,
        paddingBlock: isLandscape ? 8 : 12,
        borderRadius: isLandscape ? 0 : 14,
        backgroundColor: isLandscape ? undefined : "rgba(14, 16, 20, 0.74)",
        overflow: "visible",
        textAlign: "center",
      }}
    >
      {activeChunk.words.map((item, idx) => {
        const isStopWord = isArabicHighlightStopWord(item.word);
        const norm = normalizeArabicToken(item.word);
        const isHighlighted = !isStopWord && norm.length >= 2 && highlightNormSet.has(norm);
        const nextWordStart =
          idx < activeChunk.words.length - 1
            ? activeChunk.words[idx + 1].startFrame
            : activeChunk.switchEndFrame;
        const activeWordEnd = Math.min(
          Math.max(item.startFrame + 1, item.endFrame + Math.round(0.08 * safeFps)),
          Math.max(item.startFrame + 1, nextWordStart - 1),
        );
        const isSpokenNow = globalFrame >= item.startFrame && globalFrame <= activeWordEnd;
        const hasBeenSpoken = globalFrame > item.startFrame;

        return (
          <span
            key={`${activeIdx}-${idx}-${item.word}`}
            data-highlight-word={isHighlighted ? "true" : "false"}
            data-active-word={isSpokenNow ? "true" : "false"}
            style={{
              position: "relative",
              display: "inline-block",
              paddingInline: "0.24em",
              paddingBlock: "0.06em",
              overflow: "visible",
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize,
              fontWeight: 900,
              lineHeight: 1.4,
              color:
                isSpokenNow && !isStopWord
                  ? COLLAGE_PALETTE.gold
                  : hasBeenSpoken
                    ? COLLAGE_PALETTE.textPrimary
                    : "rgba(242, 239, 233, 0.62)",
              borderBottom: isHighlighted ? `3px solid ${accentHex}` : undefined,
              WebkitTextStroke: isLandscape ? undefined : "1.5px rgba(14, 16, 20, 0.90)",
              paintOrder: isLandscape ? undefined : "stroke fill",
              textShadow: isSpokenNow && !isStopWord
                ? "0 2px 8px rgba(0, 0, 0, 0.95), 0 8px 24px rgba(0, 0, 0, 0.82), 0 0 20px rgba(242, 201, 76, 0.30)"
                : "0 2px 8px rgba(0, 0, 0, 0.94), 0 8px 24px rgba(0, 0, 0, 0.78), 0 14px 36px rgba(0, 0, 0, 0.56)",
              transform: isSpokenNow && !isStopWord ? "scale(1.04)" : "scale(1)",
              zIndex: 1,
            }}
          >
            <span
              dir={/\d/.test(item.word) && !/[\u0600-\u06FF]/.test(item.word) ? "ltr" : undefined}
              style={{ unicodeBidi: "isolate" }}
            >
              {item.word}
            </span>
          </span>
        );
      })}
    </div>
  );
};
