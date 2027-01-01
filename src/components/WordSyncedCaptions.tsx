import React, { useMemo } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES, type AlignedDisplayWord } from "../shared/collage/ArabicKineticText";

const ACTIVE_GOLD = "#F2C94C";
const INACTIVE_IVORY = "#F4F1EA";
const SENTENCE_END_RE = /[.!؟?،؛…—–]$/;

export interface WordSyncedCaptionChunk {
  words: AlignedDisplayWord[];
  startFrame: number;
  endFrame: number;
}

/**
 * Pure deterministic chunker splitting global word timings into crisp 2–4 word Arabic chunks
 * respecting sentence punctuation boundaries while maintaining 100% word coverage.
 */
export function chunkWordSyncedCaptions(
  words: ReadonlyArray<AlignedDisplayWord>,
  fps = 30,
  options: { minWords?: number; maxWords?: number; maxGapSec?: number } = {},
): WordSyncedCaptionChunk[] {
  if (!Array.isArray(words) || words.length === 0) return [];
  const safeFps = Math.max(1, fps);
  const minW = Math.max(2, options.minWords ?? 2);
  const maxW = Math.max(minW, options.maxWords ?? 4);
  const maxGapFrames = Math.round((options.maxGapSec ?? 0.55) * safeFps);

  const chunks: WordSyncedCaptionChunk[] = [];
  let buf: AlignedDisplayWord[] = [];

  const flush = () => {
    if (buf.length === 0) return;
    chunks.push({
      words: buf,
      startFrame: buf[0].startFrame,
      endFrame: buf[buf.length - 1].endFrame,
    });
    buf = [];
  };

  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (!w || !String(w.word || "").trim()) continue;
    const prev = buf.length > 0 ? buf[buf.length - 1] : null;
    if (prev && w.startFrame - prev.endFrame >= maxGapFrames && buf.length >= minW) {
      flush();
    }
    buf.push(w);

    const endsPunct = SENTENCE_END_RE.test(String(w.word || "").trim());
    const remaining = words.length - (i + 1);
    if (buf.length >= maxW || (endsPunct && buf.length >= minW)) {
      // Avoid leaving a lonely 1-word orphan chunk when possible
      if (remaining === 1 && buf.length < maxW) {
        continue;
      }
      flush();
    }
  }
  flush();
  return chunks;
}

export interface WordSyncedCaptionsProps {
  globalWords?: ReadonlyArray<AlignedDisplayWord> | null;
  highlightWords?: ReadonlyArray<string>;
  accent?: "gold" | "crimson";
}

/**
 * Word-Synced RTL Editorial Captions (`src/components/WordSyncedCaptions.tsx`).
 * - Pure HTML `dir="rtl"` with each complete space-separated word wrapped in its own
 *   `<span style={{ display: "inline-block", margin: "0 6px" }}>` (ZERO intra-word splitting!).
 * - Active spoken word: warm gold `#F2C94C` + `transform: scale(1.06)` ONLY
 *   (NEVER changing `fontSize` or `fontWeight` so zero line jitter/reflow!).
 * - Inactive words: `#F4F1EA` at `0.86` opacity.
 * - Fixed strictly at `bottom: "24%"`, `maxWidth: "86%"`.
 * - Graceful `null` fallback when `word_timings` are missing/empty.
 */
export const WordSyncedCaptions: React.FC<WordSyncedCaptionsProps> = ({
  globalWords,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const safeFps = Math.max(1, fps);

  const chunks = useMemo(
    () =>
      globalWords && globalWords.length > 0
        ? chunkWordSyncedCaptions(globalWords, safeFps, { minWords: 2, maxWords: 4 })
        : [],
    [globalWords, safeFps],
  );

  if (chunks.length === 0) return null;

  let activeIdx = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    if (frame >= chunks[i].startFrame) {
      activeIdx = i;
    } else {
      break;
    }
  }
  const activeChunk = chunks[activeIdx];
  if (!activeChunk) return null;

  return (
    <div
      data-component="WordSyncedCaptions"
      data-word-count={String(globalWords?.length ?? 0)}
      data-chunk-index={String(activeIdx)}
      data-safe-zone="tiktok-24pct"
      dir="rtl"
      lang="ar"
      style={{
        position: "absolute",
        bottom: "24%",
        left: "50%",
        transform: "translate3d(-50%, 0px, 0px)",
        maxWidth: "86%",
        width: "max-content",
        pointerEvents: "none",
        zIndex: 41,
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "baseline",
        rowGap: 8,
        paddingInline: 22,
        paddingBlock: 10,
        borderRadius: 12,
        backgroundColor: "rgba(10, 12, 16, 0.56)",
        textAlign: "center",
        overflow: "visible",
      }}
    >
      {activeChunk.words.map((item, idx) => {
        const nextStart =
          idx < activeChunk.words.length - 1
            ? activeChunk.words[idx + 1].startFrame
            : activeChunk.endFrame + 4;
        const wordEnd = Math.min(
          Math.max(item.startFrame + 1, item.endFrame + 2),
          Math.max(item.startFrame + 1, nextStart - 1),
        );
        const isActive = frame >= item.startFrame && frame <= wordEnd;

        return (
          <span
            key={`${activeIdx}-${idx}-${item.word}`}
            data-caption-word="true"
            data-active-word={isActive ? "true" : "false"}
            style={{
              display: "inline-block",
              margin: "0 6px",
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: 58,
              fontWeight: 900,
              lineHeight: 1.38,
              color: isActive ? ACTIVE_GOLD : INACTIVE_IVORY,
              opacity: isActive ? 1 : 0.86,
              transform: isActive ? "scale(1.06)" : "scale(1)",
              transformOrigin: "center center",
              WebkitTextStroke: "1.4px rgba(10, 12, 16, 0.90)",
              paintOrder: "stroke fill",
              textShadow: isActive
                ? "0 2px 8px rgba(0, 0, 0, 0.94), 0 6px 20px rgba(0, 0, 0, 0.78), 0 0 18px rgba(242, 201, 76, 0.34)"
                : "0 2px 8px rgba(0, 0, 0, 0.92), 0 6px 18px rgba(0, 0, 0, 0.72)",
              unicodeBidi: "plaintext",
            }}
          >
            {item.word}
          </span>
        );
      })}
    </div>
  );
};
