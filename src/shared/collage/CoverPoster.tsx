import React from "react";
import type { CalculateMetadataFunction } from "remotion";
import { AbsoluteFill, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { resolveTheme } from "../../config/themes";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { BookCoverFrame } from "./PaperCutout";
import { SafeImg, resolvePublicStaticFile } from "./SafeImg";
import { ThemeProvider } from "./ThemeContext";
import type { CoverPosterProps, TestAndCompareConcept } from "./types";

const GOLD_SHOCK = "#F5C451";
const RED_SHOCK = "#E04F33";
const OBSIDIAN_BG = "#0A0B0D";
const HEAVY_TEXT_SHADOW =
  "0 14px 40px rgba(0, 0, 0, 0.98), 0 4px 16px rgba(0, 0, 0, 0.95), 0 0 2px rgba(0, 0, 0, 0.95)";

export const YOUTUBE_TIMESTAMP_SAFE_ZONE = {
  widthPx: 180,
  heightPx: 70,
} as const;

const stripHeavyDiacritics = (text: string): string =>
  (text || "").replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "").trim();

const stripClutterTokens = (text: string): string =>
  stripHeavyDiacritics(text)
    .replace(/ملف\s*أثر\s*#?\s*\d*/gi, " ")
    .replace(/ملف\s*#?\s*\d+/gi, " ")
    .replace(/#+\s*\d+/g, " ")
    .replace(/[«»"'`()،؛:!؟—–\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Strictly extracts 2-3 punchy Arabic hook words and removes banned clutter tokens (`ملف #XX`).
 */
export const extractHighCtrHookWords = (
  raw: string,
  fallback = "السر الصامت",
  maxWords = 3,
): string => {
  const cleaned = stripClutterTokens(raw);
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return fallback;
  return words.slice(0, Math.max(1, maxWords)).join(" ");
};

const extractMeaningfulNumericCue = (
  explicitCue: string | undefined,
  concept: TestAndCompareConcept | undefined,
  fallbackBadge: string | undefined,
  title: string,
): string | null => {
  const raw = (explicitCue || concept?.numeric_cue || fallbackBadge || "").trim();
  if (raw) {
    // Reject meaningless file IDs like "#26" or "ملف #04"
    if (/ملف|^#\d+$/i.test(raw)) return null;
    if (/[0-9£$€¥%]/.test(raw)) return raw;
    return null;
  }
  // Optional auto-extract only strong year/value contrast pairs or 4-digit year from title
  const vsMatch = title.match(/(?:[£$€¥]\s*\d+(?:\.\d+)?[KMB]?)\s*(?:vs|مقابل)\s*(?:[£$€¥]\s*\d+(?:\.\d+)?[KMB]?)/i);
  if (vsMatch) return vsMatch[0].replace(/مقابل/g, "vs").trim();
  const yearMatch = title.match(/\b(1[4-9]\d{2}|20[0-2]\d)\b/);
  return yearMatch ? yearMatch[1] : null;
};

export const calculateCoverMetadata: CalculateMetadataFunction<
  CoverPosterProps
> = ({ props }) => {
  const platform = props.platform ?? props.script?.platform ?? "tiktok";
  const isYoutube = platform === "youtube";
  return {
    width: isYoutube ? 1280 : 1080,
    height: isYoutube ? 720 : 1920,
    defaultOutName: `${props.slug}-cover`,
  };
};

export const calculateThumbnailMetadata: CalculateMetadataFunction<
  CoverPosterProps
> = ({ props }) => {
  const platform = props.platform ?? props.script?.platform ?? "youtube";
  const isTiktok = platform === "tiktok";
  const variant = props.variant ?? "A";
  const suffix = variant === "C" ? "cover_c" : variant === "B" ? "cover_b" : "cover_a";
  return {
    width: isTiktok ? 1080 : 1280,
    height: isTiktok ? 1920 : 720,
    defaultOutName: suffix,
  };
};

const keepIfPresent = (cand?: string | null): string | undefined => {
  if (!cand || typeof cand !== "string") return undefined;
  return resolvePublicStaticFile(cand) ? cand : undefined;
};

const resolveCoverHeroSrc = (
  slug: string,
  script: CoverPosterProps["script"],
  heroImagePath?: string,
  sceneOffset = 0,
): string | undefined => {
  const h = keepIfPresent(heroImagePath);
  if (h) return h;
  if (sceneOffset === 0) {
    const ah = keepIfPresent(script.coverAHeroPath);
    if (ah) return ah;
  }

  const candidateMedia: string[] = [];
  for (const sc of script.scenes ?? []) {
    const arch = (sc.archetype ?? sc.type ?? "").toLowerCase();
    if (arch !== "book-card" && arch !== "bookcardscene") {
      const m =
        keepIfPresent(sc.mediaPath) ||
        keepIfPresent(sc.imageUrl) ||
        keepIfPresent(sc.mediaUrl) ||
        keepIfPresent(sc.photoUrl);
      if (m && !candidateMedia.includes(m)) candidateMedia.push(m);
    }
  }
  if (candidateMedia.length > 0) {
    return candidateMedia[sceneOffset % candidateMedia.length];
  }

  if (script.coverAsset) {
    const ca = keepIfPresent(
      script.coverAsset.includes("/") ? script.coverAsset : `assets/${slug}/${script.coverAsset}`,
    );
    if (ca) return ca;
  }
  const firstScene = script.scenes?.[0];
  const cutout = firstScene?.assets?.find((a) => a.type === "cutout");
  if (cutout && cutout.localPath !== null) {
    const cPath = keepIfPresent(
      cutout.localPath || (cutout.filename ? `assets/${slug}/${cutout.filename}` : undefined),
    );
    if (cPath) return cPath;
  }
  return undefined;
};

const resolveBookCoverInfo = (
  slug: string,
  script: CoverPosterProps["script"],
  explicitBookCoverPath?: string,
) => {
  const bookScene = (script.scenes ?? []).find((s) => {
    const kind = (s.archetype ?? s.type ?? "").toLowerCase();
    return kind === "book-card" || kind === "bookcardscene" || Boolean(s.bookTitle || s.bookCoverPath);
  });

  const realCoverPath =
    keepIfPresent(explicitBookCoverPath) ||
    keepIfPresent(script.bookCoverPath) ||
    keepIfPresent(bookScene?.bookCoverPath);

  return {
    realCoverPath,
    bookTitle: stripClutterTokens(bookScene?.bookTitle || script.book_title_ar || script.title || ""),
    bookSubtitle: stripHeavyDiacritics(bookScene?.bookSubtitle || script.author_en || ""),
  };
};

export const resolveConceptForVariant = (
  script: CoverPosterProps["script"],
  variant: "A" | "B" | "C",
): TestAndCompareConcept | undefined => {
  const concepts = script.test_and_compare_concepts;
  if (!Array.isArray(concepts) || concepts.length === 0) return undefined;
  const explicit = concepts.find((c) => c.variant === variant);
  if (explicit) return explicit;
  const idx = variant === "A" ? 0 : variant === "B" ? 1 : 2;
  return concepts[idx] ?? concepts[idx % concepts.length];
};

const resolveShockWordIndex = (words: string[], preferred?: string): number => {
  if (words.length === 0) return -1;
  if (preferred) {
    const normPref = stripClutterTokens(preferred);
    const matchIdx = words.findIndex((w) => normPref && w.includes(normPref));
    if (matchIdx >= 0) return matchIdx;
  }
  return words.length - 1;
};

const computeYoutubeHookFontSize = (hookText: string, variant: "A" | "B" | "C"): number => {
  const wordCount = hookText.split(/\s+/).filter(Boolean).length;
  const charLen = hookText.length;
  // Strictly inside 115-140px High-CTR YouTube Dark Mode band
  if (variant === "B") {
    if (wordCount <= 2 && charLen <= 11) return 134;
    if (charLen <= 15) return 124;
    return 116;
  }
  if (wordCount <= 2 && charLen <= 11) return 138;
  if (charLen <= 15) return 126;
  return 118;
};

const NumericContrastCue: React.FC<{
  cue: string;
  accentHex: string;
  fontSize?: number;
}> = ({ cue, accentHex, fontSize = 36 }) => (
  <div
    data-element="numeric-contrast-cue"
    dir="ltr"
    style={{
      unicodeBidi: "isolate",
      display: "inline-flex",
      alignItems: "center",
      padding: "6px 20px 8px",
      borderRadius: 999,
      backgroundColor: "rgba(10, 11, 13, 0.78)",
      border: `2px solid ${accentHex}`,
      color: accentHex === RED_SHOCK ? "#FBE8E2" : "#FDF1CE",
      fontFamily: ARABIC_FONT_FAMILIES.display,
      fontSize,
      fontWeight: 900,
      letterSpacing: "0.02em",
      lineHeight: 1.08,
      fontVariantNumeric: "tabular-nums",
      textShadow: "0 4px 16px rgba(0, 0, 0, 0.9)",
      boxShadow: `0 10px 28px rgba(0,0,0,0.82), 0 0 24px ${accentHex}40`,
    }}
  >
    {cue}
  </div>
);

const GiantArabicHook: React.FC<{
  hookText: string;
  preferredHighlight?: string;
  accentHex: string;
  fontSize: number;
  align?: "right" | "center";
  maxWidth?: string | number;
}> = ({
  hookText,
  preferredHighlight,
  accentHex,
  fontSize,
  align = "right",
  maxWidth = "100%",
}) => {
  const words = hookText.split(/\s+/).filter(Boolean);
  const shockIdx = resolveShockWordIndex(words, preferredHighlight);

  return (
    <div
      data-element="giant-arabic-hook"
      dir="rtl"
      lang="ar"
      style={{
        maxWidth,
        display: "flex",
        flexWrap: "wrap",
        justifyContent: align === "center" ? "center" : "flex-start",
        alignItems: "baseline",
        gap: "4px 22px",
        fontFamily: ARABIC_FONT_FAMILIES.display,
        fontSize,
        fontWeight: 900,
        lineHeight: 1.1,
        textAlign: align,
        textShadow: HEAVY_TEXT_SHADOW,
      }}
    >
      {words.map((word, idx) => {
        const isShock = idx === shockIdx;
        return (
          <span
            key={`${word}-${idx}`}
            data-shock-word={isShock ? "true" : undefined}
            style={{
              display: "inline-block",
              color: isShock ? accentHex : "#FFFFFF",
              filter: isShock ? `drop-shadow(0 0 26px ${accentHex}66)` : undefined,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

/**
 * High-CTR `Test & Compare` Cover Generator:
 * - YouTube 1280x720 (`platform="youtube"`): 3 distinct full-bleed dark-mode-popping archetypes (A/B/C)
 *   enforcing the Strict Max-3-Element Rule, 2-3 word giant Arabic hook (115-140px),
 *   ZERO `ملف #XX` clutter, ZERO meaningless arrows, and an empty 180x70px bottom-right timestamp corner.
 * - TikTok 1080x1920 (`platform="tiktok"`): Clean full-bleed vertical cover with zero clutter stamps.
 */
export const CoverPoster: React.FC<CoverPosterProps> = ({
  slug,
  theme,
  channel_handle,
  variant = "A",
  coverHeadline,
  coverHeadlineA,
  coverHeadlineB,
  coverHeadlineC,
  thumbnail_hook,
  thumbnail_concept,
  numericCue,
  secondaryImagePath,
  bookCoverPath,
  script,
  heroImagePath,
}) => {
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;
  const palette = resolveTheme(theme ?? script?.theme);
  const resolvedHandle = channel_handle ?? script?.channel_handle ?? BRAND_CONFIG.channelHandle;
  const resolvedVariant: "A" | "B" | "C" = variant === "C" ? "C" : variant === "B" ? "B" : "A";

  const pairedConcept = resolveConceptForVariant(script, resolvedVariant);
  const legacyBlueprint = thumbnail_concept ?? script.thumbnail_concept ?? script.thumbnail_blueprint;
  const bookInfo = resolveBookCoverInfo(slug, script, bookCoverPath);

  const primaryHeroSrc =
    keepIfPresent(pairedConcept?.hero_image_path) ||
    resolveCoverHeroSrc(
      slug,
      script,
      heroImagePath,
      resolvedVariant === "C" ? 2 : resolvedVariant === "B" ? 1 : 0,
    );
  const splitSecondarySrc =
    keepIfPresent(secondaryImagePath) ||
    keepIfPresent(pairedConcept?.secondary_image_path) ||
    resolveCoverHeroSrc(slug, script, undefined, 2) ||
    primaryHeroSrc;

  const variantHeadlineOverride =
    resolvedVariant === "C"
      ? coverHeadlineC
      : resolvedVariant === "B"
        ? coverHeadlineB || script.cover_b_headline
        : coverHeadlineA || coverHeadline || script.cover_a_headline || script.coverHeadline;

  const rawHook =
    thumbnail_hook ||
    pairedConcept?.thumbnail_hook ||
    variantHeadlineOverride ||
    script.thumbnail_hook ||
    legacyBlueprint?.thumbnail_hook ||
    script.title ||
    "";
  const hookText = extractHighCtrHookWords(rawHook, "السر الصامت", 3);
  const preferredHighlight = pairedConcept?.highlight_word || legacyBlueprint?.highlight_word;

  const isRedAccent =
    pairedConcept?.accent_tone === "red" ||
    pairedConcept?.angle_type === "paradox_number_shock" ||
    (resolvedVariant === "B" && pairedConcept?.accent_tone !== "gold") ||
    legacyBlueprint?.emotional_contrast_cue === "collapse" ||
    legacyBlueprint?.emotional_contrast_cue === "shock";
  const accentHex = isRedAccent ? RED_SHOCK : GOLD_SHOCK;

  const resolvedNumericCue = extractMeaningfulNumericCue(
    numericCue,
    pairedConcept,
    legacyBlueprint?.numeric_badge,
    pairedConcept?.title || script.title || "",
  );

  // Focal crop safety for portraits / classical art
  const s0Focal = script?.scenes?.[0]?.focalPoint || script?.scenes?.[0]?.focal_point;
  const subjectObjectPos =
    s0Focal && Number.isFinite(s0Focal.x) && Number.isFinite(s0Focal.y)
      ? `${Math.min(88, Math.max(12, s0Focal.x))}% ${Math.min(82, Math.max(14, s0Focal.y))}%`
      : "32% 28%";

  // ========================================================================
  // 16:9 YouTube `Test & Compare` 3-Thumbnail Generator (1280x720)
  // ========================================================================
  if (isLandscape) {
    const ytFontSize = computeYoutubeHookFontSize(hookText, resolvedVariant);

    // VARIANT B — Dramatic Split-Contrast Before/After or Vs.
    if (resolvedVariant === "B") {
      return (
        <ThemeProvider themeId={palette.id} channelHandle={resolvedHandle}>
          <AbsoluteFill
            data-thumbnail-layout="youtube-high-ctr-fullbleed"
            data-thumbnail-variant="B"
            data-layout-archetype="split-contrast"
            data-safe-zone-bottom-right="clear"
            data-timestamp-clearance={`${YOUTUBE_TIMESTAMP_SAFE_ZONE.widthPx}x${YOUTUBE_TIMESTAMP_SAFE_ZONE.heightPx}`}
            style={{
              width: 1280,
              height: 720,
              backgroundColor: OBSIDIAN_BG,
              overflow: "hidden",
            }}
          >
            {/* Full-bleed Left Contrast Half (Tension / Crimson) */}
            <div
              style={{
                position: "absolute",
                inset: 0,
                clipPath: "polygon(0 0, 56% 0, 44% 100%, 0 100%)",
                backgroundColor: "#140D0C",
                overflow: "hidden",
              }}
            >
              {primaryHeroSrc ? (
                <SafeImg
                  src={primaryHeroSrc}
                  alt={hookText}
                  fallback={null}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    objectPosition: "28% 34%",
                    filter: "contrast(1.24) saturate(0.75) brightness(0.76)",
                  }}
                />
              ) : null}
              <AbsoluteFill
                style={{
                  background:
                    "radial-gradient(circle at 26% 48%, rgba(224,79,51,0.44) 0%, rgba(16,10,9,0.58) 58%, rgba(10,11,13,0.88) 100%)",
                }}
              />
            </div>

            {/* Full-bleed Right Contrast Half (Gold / Insight) */}
            <div
              style={{
                position: "absolute",
                inset: 0,
                clipPath: "polygon(56% 0, 100% 0, 100% 100%, 44% 100%)",
                backgroundColor: "#12110E",
                overflow: "hidden",
              }}
            >
              {splitSecondarySrc ? (
                <SafeImg
                  src={splitSecondarySrc}
                  alt={hookText}
                  fallback={null}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    objectPosition: "74% 34%",
                    filter: "contrast(1.18) saturate(0.65) sepia(0.35) brightness(0.46)",
                  }}
                />
              ) : null}
              <AbsoluteFill
                style={{
                  background:
                    "linear-gradient(270deg, rgba(10,11,13,0.92) 0%, rgba(18,16,12,0.72) 55%, rgba(245,196,81,0.22) 100%)",
                }}
              />
            </div>

            {/* Diagonal Light Slash separating the two worlds */}
            <svg
              viewBox="0 0 1280 720"
              style={{ position: "absolute", inset: 0, width: 1280, height: 720, pointerEvents: "none" }}
              aria-hidden
            >
              <line
                x1="716"
                y1="0"
                x2="564"
                y2="720"
                stroke={accentHex}
                strokeWidth="6"
                opacity="0.92"
              />
              <line
                x1="716"
                y1="0"
                x2="564"
                y2="720"
                stroke="#FFFFFF"
                strokeWidth="1.5"
                opacity="0.55"
              />
            </svg>

            {/* Max-3-Element Copy Block (clears bottom-right 180x70 timestamp zone) */}
            <div
              dir="rtl"
              lang="ar"
              style={{
                position: "absolute",
                top: 56,
                right: 68,
                left: 68,
                bottom: 108,
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                alignItems: "center",
                gap: 24,
              }}
            >
              {resolvedNumericCue ? (
                <NumericContrastCue cue={resolvedNumericCue} accentHex={accentHex} fontSize={40} />
              ) : null}
              <GiantArabicHook
                hookText={hookText}
                preferredHighlight={preferredHighlight}
                accentHex={accentHex}
                fontSize={ytFontSize}
                align="center"
                maxWidth="92%"
              />
            </div>
          </AbsoluteFill>
        </ThemeProvider>
      );
    }

    // VARIANT C — Spotlight Archival Object + Red/Gold Impact Accent
    if (resolvedVariant === "C") {
      const spotlightAccent = pairedConcept?.accent_tone === "red" ? RED_SHOCK : GOLD_SHOCK;
      return (
        <ThemeProvider themeId={palette.id} channelHandle={resolvedHandle}>
          <AbsoluteFill
            data-thumbnail-layout="youtube-high-ctr-fullbleed"
            data-thumbnail-variant="C"
            data-layout-archetype="spotlight-archival"
            data-safe-zone-bottom-right="clear"
            data-timestamp-clearance={`${YOUTUBE_TIMESTAMP_SAFE_ZONE.widthPx}x${YOUTUBE_TIMESTAMP_SAFE_ZONE.heightPx}`}
            style={{
              width: 1280,
              height: 720,
              backgroundColor: OBSIDIAN_BG,
              overflow: "hidden",
            }}
          >
            {/* Full-bleed dark textured archival backdrop */}
            {primaryHeroSrc ? (
              <SafeImg
                src={primaryHeroSrc}
                alt={hookText}
                fallback={null}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  objectPosition: "28% 42%",
                  filter: "contrast(1.22) saturate(0.42) brightness(0.48)",
                }}
              />
            ) : null}

            {/* Overhead Museum Spotlight Cone on Left Archival Subject */}
            <AbsoluteFill
              style={{
                background: [
                  `radial-gradient(ellipse 46% 78% at 27% 46%, ${spotlightAccent}3D 0%, rgba(10,11,13,0.18) 46%, rgba(10,11,13,0.92) 86%)`,
                  "linear-gradient(270deg, rgba(10,11,13,0.96) 0%, rgba(10,11,13,0.84) 44%, rgba(10,11,13,0.18) 76%, rgba(10,11,13,0.34) 100%)",
                ].join(", "),
              }}
            />

            {/* Element 1: Spotlighted Archival Object / Book on Left (zero empty box void) */}
            <div
              style={{
                position: "absolute",
                left: 66,
                top: 0,
                bottom: 0,
                width: 440,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {bookInfo.realCoverPath ? (
                <BookCoverFrame
                  bookCoverSrc={bookInfo.realCoverPath}
                  bookTitle={bookInfo.bookTitle}
                  bookSubtitle={bookInfo.bookSubtitle}
                  width={310}
                  height={465}
                  delayFrames={0}
                  tiltDeg={-7}
                />
              ) : primaryHeroSrc ? (
                <div
                  style={{
                    width: 390,
                    height: 500,
                    borderRadius: 16,
                    overflow: "hidden",
                    border: `3px solid ${spotlightAccent}`,
                    boxShadow: `0 30px 70px rgba(0,0,0,0.95), 0 0 64px ${spotlightAccent}45`,
                  }}
                >
                  <SafeImg
                    src={primaryHeroSrc}
                    alt={hookText}
                    fallback={null}
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      objectPosition: subjectObjectPos,
                      filter: "contrast(1.22) saturate(0.92) brightness(1.04)",
                    }}
                  />
                </div>
              ) : (
                <div
                  style={{
                    width: 340,
                    height: 340,
                    borderRadius: "50%",
                    background: `radial-gradient(circle, ${spotlightAccent}55 0%, ${spotlightAccent}14 48%, transparent 72%)`,
                    border: `2px solid ${spotlightAccent}99`,
                    boxShadow: `0 0 80px ${spotlightAccent}40`,
                  }}
                />
              )}
            </div>

            {/* Elements 2 & 3: Right-Aligned Giant Hook + Optional Single Impact Cue (bottom-right clear) */}
            <div
              dir="rtl"
              lang="ar"
              style={{
                position: "absolute",
                top: 56,
                right: 68,
                bottom: 112,
                width: 660,
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                alignItems: "flex-start",
                gap: 24,
                borderInlineStart: `8px solid ${spotlightAccent}`,
                paddingInlineStart: 28,
              }}
            >
              {resolvedNumericCue ? (
                <NumericContrastCue cue={resolvedNumericCue} accentHex={spotlightAccent} />
              ) : null}
              <GiantArabicHook
                hookText={hookText}
                preferredHighlight={preferredHighlight}
                accentHex={spotlightAccent}
                fontSize={ytFontSize}
                align="right"
              />
            </div>
          </AbsoluteFill>
        </ThemeProvider>
      );
    }

    // VARIANT A — Full-Bleed Hero Subject + Right-Aligned Giant Hook (default)
    return (
      <ThemeProvider themeId={palette.id} channelHandle={resolvedHandle}>
        <AbsoluteFill
          data-thumbnail-layout="youtube-high-ctr-fullbleed"
          data-thumbnail-variant="A"
          data-layout-archetype="hero-right-hook"
          data-safe-zone-bottom-right="clear"
          data-timestamp-clearance={`${YOUTUBE_TIMESTAMP_SAFE_ZONE.widthPx}x${YOUTUBE_TIMESTAMP_SAFE_ZONE.heightPx}`}
          style={{
            width: 1280,
            height: 720,
            backgroundColor: OBSIDIAN_BG,
            overflow: "hidden",
          }}
        >
          {/* Element 1: 100% Full-Bleed Dominant Hero Visual */}
          {primaryHeroSrc ? (
            <SafeImg
              src={primaryHeroSrc}
              alt={hookText}
              fallback={null}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                objectPosition: subjectObjectPos,
                filter: "contrast(1.18) saturate(1.06) brightness(0.94)",
              }}
            />
          ) : (
            <AbsoluteFill
              style={{
                backgroundImage: [
                  `radial-gradient(circle 52% at 24% 48%, ${accentHex}4D 0%, rgba(28, 22, 18, 0.35) 48%, transparent 78%)`,
                  "linear-gradient(125deg, #16181C 0%, #0D0F12 52%, #0A0B0D 100%)",
                ].join(", "),
              }}
            />
          )}

          {/* Directional Right-Side Dark Vignette for Razor-Sharp RTL Contrast */}
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(270deg, rgba(10,11,13,0.96) 0%, rgba(10,11,13,0.84) 38%, rgba(10,11,13,0.28) 68%, rgba(10,11,13,0.08) 100%)",
            }}
          />
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(10,11,13,0.34) 0%, transparent 24%, transparent 74%, rgba(10,11,13,0.58) 100%)",
            }}
          />

          {/* Elements 2 & 3: Right-Aligned Giant Hook + Optional Single Numeric Cue (clears 180x70 timestamp zone) */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              position: "absolute",
              top: 52,
              right: 68,
              bottom: 112,
              width: "60%",
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              alignItems: "flex-start",
              gap: 24,
            }}
          >
            {resolvedNumericCue ? (
              <NumericContrastCue cue={resolvedNumericCue} accentHex={accentHex} />
            ) : null}
            <GiantArabicHook
              hookText={hookText}
              preferredHighlight={preferredHighlight}
              accentHex={accentHex}
              fontSize={ytFontSize}
              align="right"
            />
          </div>
        </AbsoluteFill>
      </ThemeProvider>
    );
  }

  // ========================================================================
  // 9:16 TikTok High-CTR Full-Bleed Vertical Cover (1080x1920)
  // Zero `ملف #XX` clutter stamp, zero arrows, zero heavy boxes.
  // ========================================================================
  return (
    <ThemeProvider themeId={palette.id} channelHandle={resolvedHandle}>
      <AbsoluteFill
        data-thumbnail-layout="tiktok-high-ctr-fullbleed"
        data-thumbnail-variant={resolvedVariant}
        style={{
          width: 1080,
          height: 1920,
          backgroundColor: OBSIDIAN_BG,
          overflow: "hidden",
        }}
      >
        {primaryHeroSrc ? (
          <SafeImg
            src={primaryHeroSrc}
            alt={hookText}
            fallback={null}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: subjectObjectPos,
              filter: "contrast(1.18) saturate(1.04) brightness(0.9)",
            }}
          />
        ) : (
          <AbsoluteFill
            style={{
              backgroundImage: [
                `radial-gradient(circle at 50% 34%, ${accentHex}44 0%, #14161A 52%, #0A0B0D 88%)`,
              ].join(", "),
            }}
          />
        )}

        <AbsoluteFill
          style={{
            background:
              "linear-gradient(180deg, rgba(10,11,13,0.92) 0%, rgba(10,11,13,0.42) 34%, rgba(10,11,13,0.28) 62%, rgba(10,11,13,0.95) 100%)",
          }}
        />

        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "absolute",
            top: 190,
            left: 72,
            right: 72,
            bottom: 300,
            display: "flex",
            flexDirection: "column",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: 28,
            textAlign: "center",
          }}
        >
          {resolvedNumericCue ? (
            <NumericContrastCue cue={resolvedNumericCue} accentHex={accentHex} fontSize={44} />
          ) : null}
          <GiantArabicHook
            hookText={hookText}
            preferredHighlight={preferredHighlight}
            accentHex={accentHex}
            fontSize={hookText.length > 14 ? 112 : 128}
            align="center"
            maxWidth="100%"
          />
        </div>
      </AbsoluteFill>
    </ThemeProvider>
  );
};

export const ThumbnailA: React.FC<CoverPosterProps> = (props) => (
  <CoverPoster {...props} variant="A" />
);

export const ThumbnailB: React.FC<CoverPosterProps> = (props) => (
  <CoverPoster {...props} variant="B" />
);

export const ThumbnailC: React.FC<CoverPosterProps> = (props) => (
  <CoverPoster {...props} variant="C" />
);
