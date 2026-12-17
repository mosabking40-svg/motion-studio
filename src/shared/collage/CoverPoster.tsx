import React from "react";
import type { CalculateMetadataFunction } from "remotion";
import { AbsoluteFill, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { resolveTheme, type ThemeTokens } from "../../config/themes";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { BookCoverFrame } from "./PaperCutout";
import { SafeImg, resolvePublicStaticFile } from "./SafeImg";
import { SafeZoneBox } from "./SafeZoneBox";
import { ThemeProvider } from "./ThemeContext";
import type { CoverPosterProps } from "./types";

const stripHeavyDiacritics = (text: string): string =>
  (text || "").replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "").trim();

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
  const suffix = props.variant === "B" ? "cover_b" : "cover_a";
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
): string | undefined => {
  const h = keepIfPresent(heroImagePath);
  if (h) return h;
  const ah = keepIfPresent(script.coverAHeroPath);
  if (ah) return ah;

  for (const sc of script.scenes ?? []) {
    const arch = (sc.archetype ?? sc.type ?? "").toLowerCase();
    if (arch !== "book-card" && arch !== "bookcardscene") {
      const m = keepIfPresent(sc.mediaPath);
      if (m) return m;
    }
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
  if (firstScene?.visualPrompt && firstScene.assetType !== "backdrop") {
    return keepIfPresent(`assets/${slug}/${firstScene.id}-hero.png`);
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

  const fallbackAsset = bookScene?.assets?.find((a) => a.type === "cutout");
  const fallbackCutoutPath =
    fallbackAsset && fallbackAsset.localPath !== null
      ? keepIfPresent(
        fallbackAsset.localPath ||
        (fallbackAsset.filename ? `assets/${slug}/${fallbackAsset.filename}` : undefined),
      )
      : script.coverAsset
        ? keepIfPresent(
          script.coverAsset.includes("/") ? script.coverAsset : `assets/${slug}/${script.coverAsset}`,
        )
        : undefined;

  const bookTitle = stripHeavyDiacritics(
    bookScene?.bookTitle || script.book_title_ar || script.title || "ملف الكتاب",
  );
  const bookSubtitle = stripHeavyDiacritics(
    bookScene?.bookSubtitle || script.author_en || "",
  );

  return {
    realCoverPath,
    fallbackCutoutPath,
    bookTitle,
    bookSubtitle,
  };
};

const extractHighCtrHookWords = (raw: string, fallback = "السر الذي أخفوه!", maxWords = 4): string => {
  const cleaned = stripHeavyDiacritics(raw)
    .replace(/[«»"'`()،؛]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return fallback;
  if (words.length <= maxWords) return words.join(" ");
  return words.slice(0, maxWords).join(" ");
};

const renderPsychologicalHook = (
  hookText: string,
  accentWord: string | undefined,
  contrastCue: string,
  palette: ThemeTokens,
  fontSize: number,
) => {
  const words = hookText.split(/\s+/).filter(Boolean);
  if (words.length < 2) {
    return (
      <div
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.display,
          fontSize,
          fontWeight: 900,
          color: palette.parchment,
          lineHeight: 1.18,
          textShadow: "0 8px 28px rgba(0,0,0,0.96), 0 2px 8px rgba(0,0,0,0.9)",
        }}
      >
        {hookText}
      </div>
    );
  }
  const targetAccent =
    (accentWord && words.find((w) => w.includes(accentWord))) || words[words.length - 1];
  const isDangerAccent = contrastCue === "collapse" || contrastCue === "shock";
  const accentColor = isDangerAccent ? "#E04F33" : "#F5C451";
  const accentBg = isDangerAccent ? "rgba(224, 79, 51, 0.22)" : "rgba(245, 196, 81, 0.16)";

  return (
    <div
      style={{
        fontFamily: ARABIC_FONT_FAMILIES.display,
        fontSize,
        fontWeight: 900,
        color: "#F3F0E8",
        lineHeight: 1.18,
        letterSpacing: "-0.01em",
        textShadow: "0 10px 30px rgba(0,0,0,0.98), 0 3px 10px rgba(0,0,0,0.92)",
        display: "flex",
        flexWrap: "wrap",
        gap: "12px 16px",
        alignItems: "center",
      }}
    >
      {words.map((word, idx) => {
        const isHit = word === targetAccent && idx > 0;
        if (!isHit) {
          return <span key={`${word}-${idx}`}>{word}</span>;
        }
        return (
          <span
            key={`${word}-${idx}`}
            style={{
              display: "inline-block",
              padding: "4px 16px 6px",
              borderRadius: 10,
              backgroundColor: accentBg,
              border: `2.5px solid ${accentColor}`,
              color: isDangerAccent ? "#F5E6C4" : accentColor,
              boxShadow: `0 10px 26px rgba(0,0,0,0.72), 0 0 24px ${accentBg}`,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

const DirectionalTriggerVisual: React.FC<{
  mode: "arrow_red" | "arrow_gold" | "marker_circle" | "value_contrast";
  badgeText?: string | null;
  pointTowardLeft?: boolean;
}> = ({ mode, badgeText, pointTowardLeft = true }) => {
  const isRed = mode === "arrow_red" || mode === "value_contrast";
  const stroke = isRed ? "#E04F33" : "#C9A86A";
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 14,
      }}
    >
      {badgeText ? (
        <div
          dir="ltr"
          style={{
            unicodeBidi: "isolate",
            padding: "8px 18px",
            borderRadius: 999,
            backgroundColor: isRed ? "rgba(224, 79, 51, 0.22)" : "rgba(201, 168, 106, 0.18)",
            border: `2px solid ${stroke}`,
            color: isRed ? "#F5E6C4" : "#C9A86A",
            fontFamily: ARABIC_FONT_FAMILIES.display,
            fontSize: 30,
            fontWeight: 900,
            letterSpacing: "0.02em",
            boxShadow: "0 10px 26px rgba(0,0,0,0.75)",
          }}
        >
          {badgeText}
        </div>
      ) : null}
      <svg
        width={pointTowardLeft ? 84 : 56}
        height={44}
        viewBox="0 0 84 44"
        fill="none"
        style={{ filter: "drop-shadow(0 6px 14px rgba(0,0,0,0.85))" }}
      >
        <path
          d={pointTowardLeft ? "M78 24 C56 10, 32 10, 12 22" : "M8 10 C30 22, 52 22, 72 10"}
          stroke={stroke}
          strokeWidth={4.5}
          strokeLinecap="round"
        />
        <path
          d={pointTowardLeft ? "M22 10 L10 23 L26 30" : "M58 6 L74 10 L62 24"}
          stroke={stroke}
          strokeWidth={4.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};

const FocalCrashCurveFallback: React.FC<{ badgeText?: string | null; isDanger: boolean }> = ({
  badgeText,
  isDanger,
}) => {
  const accent = isDanger ? "#E04F33" : "#C9A86A";
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        borderRadius: 18,
        background: "radial-gradient(circle at 50% 45%, rgba(224,79,51,0.16) 0%, #121417 65%, #0A0B0D 100%)",
        border: `2px solid ${accent}`,
        padding: 28,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        boxShadow: "0 26px 60px rgba(0,0,0,0.88)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span
          style={{
            width: 14,
            height: 14,
            borderRadius: "50%",
            backgroundColor: accent,
            boxShadow: `0 0 18px ${accent}`,
          }}
        />
        {badgeText ? (
          <span
            dir="ltr"
            style={{
              unicodeBidi: "isolate",
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: 32,
              fontWeight: 900,
              color: "#F5E6C4",
            }}
          >
            {badgeText}
          </span>
        ) : null}
      </div>
      <svg viewBox="0 0 360 220" style={{ width: "100%", height: "68%" }}>
        <line x1="20" y1="185" x2="340" y2="185" stroke="rgba(243,240,232,0.18)" strokeWidth="2" />
        <path
          d={
            isDanger
              ? "M24 55 L118 68 L184 42 L236 126 L326 178"
              : "M24 166 L108 134 L182 118 L248 64 L326 32"
          }
          fill="none"
          stroke={accent}
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="326" cy={isDanger ? 178 : 32} r="12" fill={accent} />
      </svg>
    </div>
  );
};

/**
 * Adaptive Editorial Cover Poster & Dual A/B Thumbnail Stills:
 * - Variant A (Cover A): Dramatic cutout/author + bold loss-aversion Arabic headline.
 * - Variant B (Cover B): Real full-color book cover inside 3D paper-lit frame + high-contrast curiosity headline.
 */
export const CoverPoster: React.FC<CoverPosterProps> = ({
  slug,
  theme,
  channel_handle,
  variant = "A",
  file_number,
  coverHeadline,
  coverHeadlineA,
  coverHeadlineB,
  thumbnail_hook,
  thumbnail_concept,
  bookCoverPath,
  script,
  heroImagePath,
}) => {
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;
  const palette = resolveTheme(theme ?? script?.theme);
  const resolvedHandle = channel_handle ?? script?.channel_handle ?? BRAND_CONFIG.channelHandle;
  const isVariantB = variant === "B";

  const heroSrc = resolveCoverHeroSrc(slug, script, heroImagePath);
  const resolvedHeroSrc = heroSrc;
  const isRealPhotoHero = Boolean(
    heroSrc &&
    (heroSrc.startsWith("media/") ||
      heroSrc.endsWith(".jpg") ||
      heroSrc.endsWith(".jpeg") ||
      heroSrc.endsWith(".webp") ||
      /-media\.|cover-a-hero\./i.test(heroSrc)),
  );

  const bookInfo = resolveBookCoverInfo(slug, script, bookCoverPath);
  const concept = thumbnail_concept ?? script.thumbnail_concept ?? script.thumbnail_blueprint;
  const rawHook =
    thumbnail_hook ||
    script.thumbnail_hook ||
    concept?.thumbnail_hook ||
    (isVariantB ? coverHeadlineB || script.cover_b_headline : coverHeadlineA || coverHeadline || script.cover_a_headline || script.coverHeadline) ||
    script.title ||
    "";
  const hookText = extractHighCtrHookWords(rawHook);
  const contrastCue = concept?.emotional_contrast_cue || (isVariantB ? "paradox" : "collapse");
  const isDangerCue = contrastCue === "collapse" || contrastCue === "shock";
  const numericBadge = concept?.numeric_badge || null;
  const triggerMode = concept?.directional_trigger || (numericBadge ? "value_contrast" : isDangerCue ? "arrow_red" : "arrow_gold");
  const resolvedFileNum = file_number ?? script.file_number;
  const formattedFileNum =
    resolvedFileNum && resolvedFileNum > 0
      ? `#${String(resolvedFileNum).padStart(2, "0")}`
      : "";
  const fileNumBadgeNode = formattedFileNum ? (
    <>
      <span>ملف أَثَر</span>{" "}
      <span dir="ltr" style={{ unicodeBidi: "isolate", display: "inline-block" }}>
        {formattedFileNum}
      </span>
    </>
  ) : (
    <span>ملف أثر</span>
  );

  const renderVisual = (targetW: number, targetH: number) => {
    if (isVariantB && (bookInfo.realCoverPath || bookInfo.fallbackCutoutPath)) {
      const bookH = Math.round(targetH * 0.94);
      const bookW = Math.round(bookH * (2 / 3));
      return (
        <BookCoverFrame
          bookCoverSrc={bookInfo.realCoverPath}
          fallbackCutoutSrc={bookInfo.fallbackCutoutPath}
          bookTitle={bookInfo.bookTitle}
          bookSubtitle={bookInfo.bookSubtitle}
          width={Math.min(targetW, bookW)}
          height={bookH}
          delayFrames={0}
          tiltDeg={-8}
        />
      );
    }

    if (!resolvedHeroSrc) {
      return <FocalCrashCurveFallback badgeText={numericBadge} isDanger={isDangerCue} />;
    }

    if (isRealPhotoHero) {
      return (
        <div
          style={{
            position: "relative",
            width: Math.round(targetW * 0.9),
            height: Math.round(targetH * 0.9),
            borderRadius: 18,
            overflow: "hidden",
            border: `2.5px solid ${isDangerCue ? "#E04F33" : "#C9A86A"}`,
            backgroundColor: "#121417",
            boxShadow: `0 28px 64px rgba(0,0,0,0.9), 0 0 38px ${
              isDangerCue ? "rgba(224,79,51,0.28)" : "rgba(201,168,106,0.24)"
            }`,
          }}
        >
          <SafeImg
            src={resolvedHeroSrc}
            fallback={<FocalCrashCurveFallback badgeText={numericBadge} isDanger={isDangerCue} />}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: (() => {
                const s0 = script?.scenes?.[0];
                const fp = s0?.focalPoint || s0?.focal_point;
                return fp && Number.isFinite(fp.x) && Number.isFinite(fp.y)
                  ? `${Math.min(95, Math.max(5, fp.x))}% ${Math.min(95, Math.max(5, fp.y))}%`
                  : "50% 22%";
              })(),
              filter: "contrast(1.24) saturate(0.45) brightness(0.92)",
            }}
          />
          <div
            style={{
              position: "absolute",
              inset: 0,
              background:
                "linear-gradient(135deg, rgba(10,11,13,0.18) 0%, rgba(10,11,13,0.58) 100%)",
            }}
          />
        </div>
      );
    }

    return (
      <SafeImg
        src={resolvedHeroSrc}
        fallback={<FocalCrashCurveFallback badgeText={numericBadge} isDanger={isDangerCue} />}
        style={{
          maxWidth: targetW,
          maxHeight: targetH,
          width: "auto",
          height: "auto",
          objectFit: "contain",
          filter: "drop-shadow(0 20px 36px rgba(0,0,0,0.88))",
        }}
      />
    );
  };

  if (isLandscape) {
    // 16:9 High-CTR Full-Bleed YouTube Thumbnail (1280x720)
    // 100% Full-Bleed background image + dark RTL right-side vignette + ultra-bold 2-3 word hook.
    // Zero clutter: no file badges, no random number circles, no arrows; bottom-right YouTube timestamp corner kept clear.
    const ytHookText = extractHighCtrHookWords(hookText, "السر الخفي", 3);
    const ytWords = ytHookText.split(/\s+/).filter(Boolean);
    const ytFontSize = ytWords.length >= 3 || ytHookText.length > 14 ? 116 : 132;
    const ytTargetAccent =
      (concept?.highlight_word && ytWords.find((w) => w.includes(concept.highlight_word!))) ||
      ytWords[ytWords.length - 1];
    const ytHeroColor = isDangerCue ? "#E04F33" : "#F5C451";

    return (
      <ThemeProvider themeId={palette.id} channelHandle={resolvedHandle}>
        <AbsoluteFill
          data-thumbnail-layout="youtube-high-ctr-fullbleed"
          data-safe-zone-bottom-right="clear"
          style={{
            backgroundColor: "#0A0B0D",
            overflow: "hidden",
          }}
        >
          {/* 100% Full-Bleed Background Image */}
          {heroSrc ? (
            <SafeImg
              src={heroSrc}
              alt={ytHookText}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                filter: "contrast(1.12) saturate(1.06)",
              }}
            />
          ) : (
            <AbsoluteFill
              style={{
                backgroundImage: `radial-gradient(circle at 26% 48%, ${
                  isDangerCue ? "rgba(224,79,51,0.34)" : "rgba(245,196,81,0.28)"
                } 0%, #111317 55%, #0A0B0D 100%)`,
              }}
            />
          )}

          {/* Smooth dark right-side gradient vignette for crisp RTL Arabic text legibility */}
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(270deg, rgba(10,11,13,0.95) 0%, rgba(10,11,13,0.82) 38%, rgba(10,11,13,0.28) 72%, rgba(10,11,13,0.10) 100%)",
            }}
          />

          {/* RTL Giant Hook Container (Bottom-right 240x128px YouTube timestamp corner completely clear) */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              position: "absolute",
              top: 48,
              right: 64,
              bottom: 136,
              width: "62%",
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              alignItems: "flex-start",
            }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "flex-start",
                alignItems: "baseline",
                gap: "8px 22px",
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: ytFontSize,
                fontWeight: 900,
                lineHeight: 1.12,
                textShadow: "0 12px 36px rgba(0,0,0,0.98), 0 4px 14px rgba(0,0,0,0.95)",
              }}
            >
              {ytWords.map((word, idx) => {
                const isHero = word === ytTargetAccent;
                return (
                  <span
                    key={`${word}-${idx}`}
                    style={{
                      color: isHero ? ytHeroColor : "#FFFFFF",
                      display: "inline-block",
                    }}
                  >
                    {word}
                  </span>
                );
              })}
            </div>
          </div>
        </AbsoluteFill>
      </ThemeProvider>
    );
  }

  // 9:16 TikTok High-CTR Vertical Cover (1080x1920)
  return (
    <ThemeProvider themeId={palette.id} channelHandle={resolvedHandle}>
      <AbsoluteFill
        data-thumbnail-layout="tiktok-high-ctr"
        style={{
          backgroundColor: "#0A0B0D",
          overflow: "hidden",
        }}
      >
        <AbsoluteFill
          style={{
            background: `radial-gradient(circle at 50% 36%, ${
              isDangerCue ? "rgba(224,79,51,0.22)" : "rgba(201,168,106,0.22)"
            } 0%, rgba(18,20,23,0.88) 46%, #0A0B0D 84%)`,
          }}
        />

        <SafeZoneBox
          style={{
            justifyContent: "space-between",
            paddingTop: 56,
            paddingBottom: 140,
          }}
        >
          {/* Subtle single file identifier — ZERO duplicate "أرشيف أثر" watermark */}
          <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div
              style={{
                padding: "7px 18px",
                borderRadius: 6,
                backgroundColor: "rgba(18, 20, 23, 0.94)",
                border: `1.5px solid #C9A86A`,
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: 24,
                fontWeight: 800,
                color: "#C9A86A",
              }}
            >
              {fileNumBadgeNode}
            </div>
            <DirectionalTriggerVisual
              mode={triggerMode}
              badgeText={numericBadge}
              pointTowardLeft={false}
            />
          </div>

          {/* Element 1: Dramatic Hero Focal Subject */}
          <div
            style={{
              width: 720,
              height: 680,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            {renderVisual(680, 640)}
          </div>

          {/* Element 2: Giant 2-4 Word Curiosity-Gap Display Hook */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              padding: "28px 30px",
              borderRadius: 12,
              backgroundColor: "rgba(18, 20, 23, 0.92)",
              border: `2px solid ${isDangerCue ? "#E04F33" : "#C9A86A"}`,
              boxShadow: "0 26px 60px rgba(0,0,0,0.92)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
            }}
          >
            {renderPsychologicalHook(
              hookText,
              concept?.highlight_word,
              contrastCue,
              palette,
              hookText.length > 18 ? 72 : 86,
            )}
          </div>
        </SafeZoneBox>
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
