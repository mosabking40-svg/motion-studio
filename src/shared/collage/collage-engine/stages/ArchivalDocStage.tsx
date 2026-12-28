import React, { useMemo } from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES, normalizeArabicToken } from "../../ArabicKineticText";
import type { WordTiming } from "../../types";
import { ArchivalPushPin, DarkPaperCanvas } from "../DarkPaperCanvas";
import { HandUnderline } from "../HandDrawnMarks";
import {
  COLLAGE_PALETTE,
  filterHighlightWords,
  isCitationOrBookGrounded,
  normalizeArabicDisplayTypos,
  resolveAccentColor,
} from "../palette";
import { usePaperBoil } from "../paperBoil";

export interface ParsedQuoteAttribution {
  isQuote: boolean;
  body: string;
  author: string | null;
}

/**
 * Cleanly separates quote body from trailing author attribution (e.g. `— إيلين لانغر`),
 * even if the author was accidentally trapped inside `«...»`.
 */
export function parseQuoteAndAttribution(
  rawExcerpt: string,
  explicitAuthor?: string | null,
): ParsedQuoteAttribution {
  const raw = String(rawExcerpt || "").trim();
  const hasGuillemets = /[«»]/.test(raw);
  // Strip outer guillemets temporarily so we can separate attribution reliably
  let inner = raw.replace(/[«»]/g, "").replace(/\s+/g, " ").trim();
  let author: string | null = explicitAuthor && explicitAuthor.trim() ? explicitAuthor.trim().replace(/^[—–\-]+\s*/, "") : null;

  const dashMatch = inner.match(/^(.+?)\s+[—–\-]\s+([\u0600-\u06FFA-Za-z][^—–\-]{1,42})$/);
  if (dashMatch && dashMatch[1].trim().length >= 6) {
    inner = dashMatch[1].trim();
    if (!author) {
      author = dashMatch[2].trim().replace(/^[—–\-]+\s*/, "");
    }
  }

  return {
    isQuote: hasGuillemets || Boolean(author),
    body: inner,
    author,
  };
}

export interface ArchivalDocStageProps {
  /** Headline / dossier masthead */
  docTitle?: string;
  /** Excerpt or spoken quote printed on archival newspaper/case-file clipping */
  excerpt: string;
  /** Optional explicit author attribution rendered outside closing quote mark */
  authorName?: string | null;
  /** Target words highlighted with animated marker sweep synced to word timings */
  highlightWords?: string[];
  /** Word timings from faster-whisper (global or scene-local) */
  sceneWords?: WordTiming[];
  sceneStartFrame?: number;
  /** Accent marker tone ("gold" | "crimson") */
  accent?: "gold" | "crimson";
  /** Optional pre-rendered 2.5D blurred JPEG backdrop */
  bgBlurUrl?: string | null;
  /** Optional file/year stamp label */
  sourceStamp?: string;
  durationFrames: number;
}

/**
 * Specialized Stage 3: `ArchivalDocStage`
 * 3D-perspective tilted newspaper / book / case-file clipping where a word-synced
 * warm gold (`#D4AF37`) or archival crimson (`#C62828`) highlighter stroke sweeps
 * cleanly across non-stop-word `highlight_words` matched to `faster-whisper` timestamps.
 * Quote attribution ALWAYS renders cleanly outside `«...»` as a gold signature line.
 */
export const ArchivalDocStage: React.FC<ArchivalDocStageProps> = ({
  docTitle = "وثيقة ملف أثر",
  excerpt,
  authorName = null,
  highlightWords = [],
  sceneWords = [],
  sceneStartFrame = 0,
  accent = "gold",
  bgBlurUrl,
  sourceStamp = "أرشيف موثق",
  durationFrames,
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);
  const globalFrame = localFrame + sceneStartFrame;
  const tapeBoil = usePaperBoil(localFrame, `doc-tape-${docTitle}`, { maxRotateDeg: 0.55, maxOffsetPx: 1.0 });

  const enter = spring({
    frame: localFrame,
    fps: safeFps,
    config: { damping: 15, stiffness: 165, mass: 0.85 },
  });
  const progress = interpolate(localFrame, [0, Math.max(1, durationFrames)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const parsedQuote = useMemo(
    () => parseQuoteAndAttribution(normalizeArabicDisplayTypos(excerpt), authorName),
    [excerpt, authorName],
  );

  // Runtime safeguard: strictly strip Arabic stop-words from highlight list
  const sanitizedHighlights = useMemo(
    () => filterHighlightWords(highlightWords),
    [highlightWords],
  );

  const highlightNorms = useMemo(
    () =>
      sanitizedHighlights
        .map((w) => normalizeArabicToken(w))
        .filter((w) => w.length >= 2),
    [sanitizedHighlights],
  );

  // Resolve exact frame when each highlighted word is spoken (proclitic-aware across ALL target words!)
  const wordTriggerList = useMemo(
    () =>
      sceneWords.map((sw) => ({
        norm: normalizeArabicToken(sw.word),
        stripped: normalizeArabicToken(sw.word).replace(/^(?:و|ف|ب|ل)?ال/, "").replace(/^[وفبل]/, ""),
        startFrame: sw.startFrame,
      })),
    [sceneWords],
  );

  const tokens = useMemo(
    () =>
      String(parsedQuote.body || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean),
    [parsedQuote.body],
  );

  // Pre-compute ordered sweep start frames across ALL matching highlight_words so EVERY word finishes cleanly
  const highlightSweepStarts = useMemo(() => {
    const targetIndices: number[] = [];
    tokens.forEach((tok, idx) => {
      const norm = normalizeArabicToken(tok);
      const stripped = norm.replace(/^(?:و|ف|ب|ل)?ال/, "").replace(/^[وفبل]/, "");
      const isTarget =
        norm.length >= 2 &&
        highlightNorms.some((h) => {
          const hs = h.replace(/^(?:و|ف|ب|ل)?ال/, "").replace(/^[وفبل]/, "");
          return (
            h === norm ||
            (hs.length >= 2 && stripped.length >= 2 && hs === stripped) ||
            (norm.length >= 4 && h.length >= 4 && (norm.includes(h) || h.includes(norm)))
          );
        });
      if (isTarget) targetIndices.push(idx);
    });

    const sweepDur = Math.max(8, Math.round(0.28 * safeFps));
    const maxStartLocal = Math.max(1, durationFrames - sweepDur - 2);
    const map = new Map<number, number>();
    let searchCursor = 0;

    targetIndices.forEach((tokIdx, orderIdx) => {
      const tokNorm = normalizeArabicToken(tokens[tokIdx]);
      const tokStripped = tokNorm.replace(/^(?:و|ف|ب|ل)?ال/, "").replace(/^[وفبل]/, "");
      let matchedGlobal: number | undefined;
      for (let wi = searchCursor; wi < wordTriggerList.length; wi += 1) {
        const sw = wordTriggerList[wi];
        if (
          sw.norm === tokNorm ||
          (tokStripped.length >= 2 && sw.stripped === tokStripped) ||
          (tokNorm.length >= 4 && sw.norm.length >= 4 && (sw.norm.includes(tokNorm) || tokNorm.includes(sw.norm)))
        ) {
          matchedGlobal = sw.startFrame;
          searchCursor = wi + 1;
          break;
        }
      }
      // Evenly spread across [0.06 .. 0.64] so ALL highlight_words (not just the first 3!) finish smoothly
      const frac = targetIndices.length <= 1 ? 0.12 : 0.06 + (orderIdx / (targetIndices.length - 1)) * 0.58;
      const fallbackGlobal = sceneStartFrame + Math.min(maxStartLocal, Math.round(frac * durationFrames));
      const clampedStart =
        matchedGlobal !== undefined
          ? Math.max(sceneStartFrame, Math.min(sceneStartFrame + maxStartLocal, matchedGlobal))
          : fallbackGlobal;
      map.set(tokIdx, clampedStart);
    });
    return map;
  }, [tokens, highlightNorms, wordTriggerList, sceneStartFrame, durationFrames, safeFps]);

  const accentHex = resolveAccentColor(accent);
  const markerBg =
    accent === "crimson" ? "rgba(198, 40, 40, 0.34)" : "rgba(212, 175, 55, 0.42)";
  const rotY = -6 + progress * 10;
  const rotX = 5 - progress * 4;
  const cardW = isLandscape ? 1120 : 900;

  const sanitizedDocTitle =
    isCitationOrBookGrounded(docTitle, excerpt) || !docTitle
      ? docTitle
      : "ملف أثر الأرشيفي";
  const sanitizedStamp =
    sourceStamp && isCitationOrBookGrounded(sourceStamp, excerpt) ? sourceStamp : "";

  return (
    <DarkPaperCanvas bgBlurUrl={bgBlurUrl} accent={accent} backdropScale={1.07 + progress * 0.03}>
      <AbsoluteFill
        data-component="ArchivalDocStage"
        data-accent={accent}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          perspective: 1150,
          paddingBottom: isLandscape ? 120 : 210,
          paddingTop: isLandscape ? 82 : 130,
        }}
      >
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "relative",
            width: cardW,
            maxWidth: "88%",
            padding: isLandscape ? "38px 54px 44px" : "44px 46px 50px",
            backgroundColor: COLLAGE_PALETTE.paperLight,
            backgroundImage: [
              "repeating-linear-gradient(0deg, rgba(23,26,32,0.06) 0px, rgba(23,26,32,0.06) 1px, transparent 1px, transparent 42px)",
              "linear-gradient(145deg, #EFE9DC 0%, #DDD3BE 100%)",
            ].join(", "),
            color: COLLAGE_PALETTE.paperInk,
            borderTop: `6px solid ${COLLAGE_PALETTE.paperInk}`,
            borderBottom: `4px solid ${accentHex}`,
            boxShadow: "0 34px 72px rgba(0, 0, 0, 0.78), 10px 14px 0px rgba(0, 0, 0, 0.36)",
            transform: `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) rotateZ(-1.4deg) translate3d(0px, ${((1 - enter) * 44).toFixed(1)}px, 0px) scale(${(0.88 + enter * 0.12).toFixed(4)})`,
          }}
        >
          {/* Newspaper masthead */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              borderBottom: "2px solid rgba(23,26,32,0.72)",
              paddingBottom: 14,
              marginBottom: 26,
            }}
          >
            <span
              style={{
                position: "relative",
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape ? 28 : 30,
                fontWeight: 900,
                color: COLLAGE_PALETTE.paperInk,
              }}
            >
              {sanitizedDocTitle}
              <HandUnderline
                color={accent}
                startFrame={6}
                drawFrames={Math.round(0.38 * safeFps)}
                strokeWidth={5}
                style={{ position: "absolute", left: 0, right: 0, bottom: -8, height: 14 }}
              />
            </span>
            {sanitizedStamp ? (
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 19 : 21,
                  fontWeight: 700,
                  padding: "4px 14px",
                  border: `1.5px solid ${accentHex}`,
                  color: accent === "crimson" ? COLLAGE_PALETTE.crimson : "#6A5012",
                  backgroundColor: "rgba(255,255,255,0.45)",
                }}
              >
                {sanitizedStamp}
              </span>
            ) : null}
          </div>

          {/* Body text with word-synced highlighter sweep (quote marks strictly wrap quote body only) */}
          <p
            style={{
              margin: 0,
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: isLandscape
                ? tokens.length > 18
                  ? 38
                  : 46
                : tokens.length > 16
                  ? 44
                  : 52,
              fontWeight: 800,
              lineHeight: 1.72,
              textAlign: "right",
              overflow: "visible",
            }}
          >
            {parsedQuote.isQuote ? <span style={{ color: accentHex }}>« </span> : null}
            {tokens.map((tok, idx) => {
              const trigStart = highlightSweepStarts.get(idx);
              if (trigStart === undefined) {
                return <span key={`${idx}-${tok}`}>{tok}{idx < tokens.length - 1 ? " " : ""}</span>;
              }
              const sweepDur = Math.max(8, Math.round(0.28 * safeFps));
              const sweep = interpolate(globalFrame, [trigStart, trigStart + sweepDur], [0, 1], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: Easing.out(Easing.cubic),
              });
              return (
                <React.Fragment key={`${idx}-${tok}`}>
                  <span
                    data-highlighted="true"
                    data-highlight-sweep={sweep.toFixed(2)}
                    style={{
                      position: "relative",
                      display: "inline-block",
                      paddingInline: 8,
                      marginInline: 2,
                      zIndex: 1,
                      overflow: "visible",
                    }}
                  >
                    <span
                      aria-hidden
                      style={{
                        position: "absolute",
                        right: 0,
                        bottom: 4,
                        top: 6,
                        width: `${(sweep * 100).toFixed(1)}%`,
                        backgroundColor: markerBg,
                        borderBottom: `4px solid ${accentHex}`,
                        borderRadius: 3,
                        zIndex: -1,
                      }}
                    />
                    <span>{tok}</span>
                  </span>
                  {idx < tokens.length - 1 ? " " : ""}
                </React.Fragment>
              );
            })}
            {parsedQuote.isQuote ? <span style={{ color: accentHex }}> »</span> : null}
          </p>

          {/* Author attribution cleanly rendered BELOW the closing quote as a styled gold signature line */}
          {parsedQuote.author ? (
            <div
              data-quote-attribution="true"
              dir="rtl"
              lang="ar"
              style={{
                marginTop: 18,
                paddingRight: 16,
                borderRight: `4px solid ${COLLAGE_PALETTE.gold}`,
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: isLandscape ? 25 : 28,
                fontWeight: 800,
                color: "#8B6914",
                textAlign: "right",
              }}
            >
              {`— ${parsedQuote.author}`}
            </div>
          ) : null}

          {/* Subtle archival column lines */}
          <div
            aria-hidden
            style={{
              marginTop: 26,
              paddingTop: 12,
              borderTop: "1px solid rgba(23,26,32,0.28)",
              display: "flex",
              justifyContent: "space-between",
              fontSize: 16,
              color: "rgba(23,26,32,0.58)",
              fontFamily: ARABIC_FONT_FAMILIES.body,
              fontWeight: 600,
            }}
          >
            <span>سجل التحقيق الوثائقي</span>
            <span>أَثَر</span>
          </div>

          <ArchivalPushPin
            color={accent === "gold" ? "crimson" : "gold"}
            size={24}
            seed={`doc-pin-${docTitle}`}
            style={{ position: "absolute", top: -12, right: "48%" }}
          />
          <div
            aria-hidden
            style={{
              position: "absolute",
              top: -12,
              left: 34,
              width: 82,
              height: 22,
              backgroundColor: COLLAGE_PALETTE.tapeTint,
              transform: `rotate(${(-6 + tapeBoil.rotateDeg).toFixed(2)}deg) translate3d(${tapeBoil.offsetX.toFixed(2)}px, ${tapeBoil.offsetY.toFixed(2)}px, 0px)`,
            }}
          />
        </div>
      </AbsoluteFill>
    </DarkPaperCanvas>
  );
};
