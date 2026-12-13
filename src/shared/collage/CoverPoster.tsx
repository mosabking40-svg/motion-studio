import React from "react";
import type { CalculateMetadataFunction } from "remotion";
import { AbsoluteFill, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { resolveTheme, type ThemeTokens } from "../../config/themes";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { BookCoverFrame, CleanTypographyFallback } from "./PaperCutout";
import { SafeImg, resolvePublicStaticFile } from "./SafeImg";
import { SafeZoneBox } from "./SafeZoneBox";
import { ThemeProvider, useChannelHandle } from "./ThemeContext";
import type { CoverPosterProps } from "./types";

const stripHeavyDiacritics = (text: string): string =>
  (text || "").replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "").trim();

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

const AtharBrandStamp: React.FC<{
  palette: ThemeTokens;
  compact?: boolean;
}> = ({ palette, compact = false }) => {
  const { showWatermark, channelName, logoPath } = BRAND_CONFIG;
  const channelHandle = useChannelHandle();
  if (!showWatermark) return null;
  if (!channelName.trim() && !channelHandle.trim()) return null;

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: compact ? 10 : 12,
        backgroundColor: "rgba(18, 17, 15, 0.94)",
        border: `2px solid ${palette.gold}`,
        borderTop: `4px solid ${palette.crimson}`,
        color: palette.parchment,
        padding: compact ? "8px 18px" : "9px 22px",
        borderRadius: 6,
        boxShadow: "0 10px 28px rgba(0,0,0,0.68)",
      }}
    >
      {logoPath.trim() ? (
        <SafeImg
          src={logoPath}
          style={{ width: 28, height: 28, borderRadius: "50%" }}
        />
      ) : null}
      <span
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.accent,
          fontSize: compact ? 28 : 30,
          fontWeight: 700,
          color: palette.parchment,
          lineHeight: 1.15,
        }}
      >
        {channelName || "أَثَر"}
      </span>
      {channelHandle.trim() ? (
        <span
          dir="ltr"
          style={{
            fontFamily: ARABIC_FONT_FAMILIES.body,
            fontSize: compact ? 14 : 16,
            fontWeight: 700,
            color: palette.gold,
          }}
        >
          {channelHandle}
        </span>
      ) : null}
    </div>
  );
};

const renderSplitHeadline = (headline: string, palette: ThemeTokens, fontSize: number) => {
  const words = headline.split(/\s+/).filter(Boolean);
  if (words.length < 3) {
    return (
      <div
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.display,
          fontSize,
          fontWeight: 700,
          color: palette.gold,
          lineHeight: 1.28,
          textShadow: "0 4px 16px rgba(0,0,0,0.92)",
        }}
      >
        {headline}
      </div>
    );
  }
  const punchCount = words.length >= 5 ? 2 : 1;
  const lead = words.slice(0, words.length - punchCount).join(" ");
  const punch = words.slice(words.length - punchCount).join(" ");

  return (
    <div
      style={{
        fontFamily: ARABIC_FONT_FAMILIES.display,
        fontSize,
        fontWeight: 700,
        color: palette.parchment,
        lineHeight: 1.32,
        textShadow: "0 4px 16px rgba(0,0,0,0.92)",
      }}
    >
      <span>{lead} </span>
      <span
        style={{
          display: "inline-block",
          padding: "2px 14px 4px",
          borderRadius: 6,
          backgroundColor: palette.crimson,
          color: palette.gold,
          boxShadow: "0 6px 18px rgba(0,0,0,0.55)",
        }}
      >
        {punch}
      </span>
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

  const headlineA = stripHeavyDiacritics(
    coverHeadlineA || coverHeadline || script.cover_a_headline || script.coverHeadline || script.title || "",
  );
  const headlineB = stripHeavyDiacritics(
    coverHeadlineB || script.cover_b_headline || script.subtitle || coverHeadline || script.coverHeadline || script.title || "",
  );
  const cleanHeadline = isVariantB ? headlineB : headlineA;
  const cleanSubtitle = stripHeavyDiacritics(
    isVariantB
      ? script.title || script.scenes?.[0]?.displayText || ""
      : script.subtitle || script.scenes?.[0]?.displayText || "",
  );

  const resolvedFileNum = file_number ?? script.file_number;
  const fileTag =
    resolvedFileNum && resolvedFileNum > 0
      ? `ملف #${String(resolvedFileNum).padStart(2, "0")}`
      : "";
  const baseLabel = isVariantB
    ? "السر المخفي في الكتاب"
    : script.scenes?.some((s) => {
      const kind = (s.archetype ?? s.type ?? "").toLowerCase();
      return kind === "book-card" || kind === "bookcardscene";
    })
      ? "ملف كتاب"
      : "ملف فلسفي";
  const categoryLabel = fileTag ? `${fileTag} • ${baseLabel}` : baseLabel;

  const renderVisual = (targetW: number, targetH: number) => {
    if (isVariantB) {
      const bookH = Math.round(targetH * 0.96);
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
          tiltDeg={-10}
        />
      );
    }

    if (!resolvedHeroSrc) {
      return <CleanTypographyFallback label={cleanHeadline} />;
    }

    if (isRealPhotoHero) {
      return (
        <div
          style={{
            position: "relative",
            padding: 10,
            backgroundColor: "rgba(15, 14, 13, 0.96)",
            border: `1.5px solid rgba(212, 175, 55, 0.42)`,
            clipPath:
              "polygon(1% 2%, 22% 0%, 44% 2%, 68% 0%, 98% 2%, 100% 24%, 98% 49%, 100% 74%, 98% 98%, 74% 100%, 52% 98%, 26% 100%, 2% 98%, 0% 72%, 2% 48%, 0% 22%)",
            boxShadow: `0 24px 52px rgba(0,0,0,0.88), 0 0 28px ${palette.spotlightPrimary}`,
          }}
        >
          <div
            style={{
              width: Math.round(targetW * 0.84),
              height: Math.round(targetH * 0.86),
              overflow: "hidden",
              clipPath:
                "polygon(2% 4%, 14% 1%, 27% 3%, 41% 0%, 56% 3%, 72% 1%, 87% 3%, 98% 2%, 99% 17%, 97% 34%, 100% 51%, 98% 69%, 99% 86%, 97% 98%, 83% 97%, 67% 100%, 51% 97%, 35% 99%, 18% 97%, 3% 99%, 1% 83%, 3% 64%, 0% 45%, 2% 25%)",
              position: "relative",
            }}
          >
            <SafeImg
              src={resolvedHeroSrc}
              fallback={<CleanTypographyFallback label={cleanHeadline} />}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                objectPosition: (() => {
                  const s0 = script?.scenes?.[0];
                  const fp = s0?.focalPoint || s0?.focal_point;
                  return fp && Number.isFinite(fp.x) && Number.isFinite(fp.y)
                    ? `${Math.min(95, Math.max(5, fp.x))}% ${Math.min(95, Math.max(5, fp.y))}%`
                    : "50% 18%";
                })(),
                filter: "contrast(1.22) saturate(0.32) brightness(0.92)",
              }}
            />
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: `linear-gradient(180deg, ${palette.photoTintOverlay} 0%, rgba(0,0,0,0.42) 100%)`,
                mixBlendMode: "multiply",
              }}
            />
          </div>
        </div>
      );
    }

    return (
      <SafeImg
        src={resolvedHeroSrc}
        fallback={<CleanTypographyFallback label={cleanHeadline} />}
        style={{
          maxWidth: targetW,
          maxHeight: targetH,
          width: "auto",
          height: "auto",
          objectFit: "contain",
          WebkitMaskImage: "linear-gradient(to bottom, black 84%, transparent 100%)",
          maskImage: "linear-gradient(to bottom, black 84%, transparent 100%)",
        }}
      />
    );
  };

  if (isLandscape) {
    return (
      <ThemeProvider themeId={palette.id} channelHandle={resolvedHandle}>
        <AbsoluteFill
          style={{
            backgroundColor: palette.obsidian,
            overflow: "hidden",
          }}
        >
          <AbsoluteFill
            style={{
              backgroundImage: [
                isVariantB
                  ? `radial-gradient(circle at 26% 50%, ${palette.spotlightSecondary} 0%, ${palette.spotlightPrimary} 42%, ${palette.obsidian} 80%)`
                  : `radial-gradient(circle at 28% 48%, ${palette.spotlightPrimary} 0%, ${palette.spotlightSecondary} 38%, ${palette.obsidian} 78%)`,
                "linear-gradient(rgba(243,239,230,0.05) 1px, transparent 1px)",
                "linear-gradient(90deg, rgba(243,239,230,0.05) 1px, transparent 1px)",
              ].join(", "),
              backgroundSize: "100% 100%, 80px 80px, 80px 80px",
            }}
          />

          {/* Torn showcase band behind left hero artwork (Dark Obsidian / Smoked Crimson Velvet) */}
          <div
            style={{
              position: "absolute",
              top: 82,
              left: isVariantB ? -20 : -40,
              width: 550,
              height: 555,
              backgroundColor: isVariantB ? palette.surface : "rgba(24, 18, 17, 0.94)",
              border: `2px solid ${isVariantB ? palette.gold : palette.crimson}`,
              opacity: 0.94,
              rotate: isVariantB ? "2.4deg" : "-3.5deg",
              clipPath:
                "polygon(0% 4%, 24% 0%, 56% 3%, 88% 0%, 100% 5%, 97% 95%, 72% 100%, 42% 96%, 16% 100%, 0% 94%)",
              boxShadow: "0 28px 66px rgba(0,0,0,0.88)",
            }}
          />

          {/* Theme Accent diagonal band */}
          <div
            style={{
              position: "absolute",
              bottom: 72,
              left: -60,
              width: 610,
              height: 22,
              backgroundColor: isVariantB ? palette.gold : palette.crimson,
              rotate: isVariantB ? "2.4deg" : "-3.5deg",
              boxShadow: "0 10px 24px rgba(0,0,0,0.72)",
            }}
          />

          <div
            dir="rtl"
            style={{
              position: "absolute",
              inset: "44px 54px",
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 44,
            }}
          >
            {/* Right: Editorial Headlines + Stamp */}
            <div
              style={{
                flex: 1,
                height: "100%",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                alignItems: "flex-start",
                paddingBlock: 8,
              }}
            >
              <div
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 16,
                }}
              >
                <AtharBrandStamp palette={palette} compact />

                <div
                  style={{
                    backgroundColor: isVariantB ? palette.crimson : palette.ink,
                    color: isVariantB ? palette.parchment : palette.gold,
                    border: `1.5px solid ${palette.gold}`,
                    padding: "8px 20px",
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 22,
                    fontWeight: 700,
                    borderRadius: 4,
                  }}
                >
                  {categoryLabel}
                </div>
              </div>

              <div
                lang="ar"
                style={{
                  width: "100%",
                  backgroundColor: isVariantB ? "rgba(18, 17, 15, 0.96)" : "rgba(10, 10, 10, 0.94)",
                  border: `2.5px solid ${isVariantB ? palette.gold : palette.crimson}`,
                  borderRight: `10px solid ${palette.crimson}`,
                  boxShadow: `0 22px 52px rgba(0,0,0,0.88), 10px 10px 0px ${isVariantB ? palette.gold : palette.crimson}`,
                  padding: "30px 32px",
                  borderRadius: 8,
                  display: "flex",
                  flexDirection: "column",
                  gap: 16,
                }}
              >
                {isVariantB ? (
                  <div
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: cleanHeadline.length > 32 ? 50 : 60,
                      fontWeight: 700,
                      color: palette.gold,
                      lineHeight: 1.3,
                      textShadow: "0 4px 16px rgba(0,0,0,0.92)",
                    }}
                  >
                    {cleanHeadline}
                  </div>
                ) : (
                  renderSplitHeadline(
                    cleanHeadline,
                    palette,
                    cleanHeadline.length > 32 ? 54 : 64,
                  )
                )}

                {cleanSubtitle ? (
                  <div
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.body,
                      fontSize: 25,
                      fontWeight: 700,
                      color: palette.parchment,
                      lineHeight: 1.45,
                      opacity: 0.94,
                    }}
                  >
                    {cleanSubtitle}
                  </div>
                ) : null}
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  color: palette.muted,
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 20,
                  fontWeight: 600,
                }}
              >
                <span
                  style={{
                    width: 36,
                    height: 3,
                    backgroundColor: palette.crimson,
                    display: "inline-block",
                  }}
                />
                <span>{isVariantB ? bookInfo.bookTitle : "وثائقي فكري • تحليل عميق"}</span>
              </div>
            </div>

            {/* Left: Hero Cutout or Real Book Cover Centerpiece */}
            <div
              style={{
                width: 470,
                height: 540,
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                flexShrink: 0,
                filter:
                  "drop-shadow(0 24px 38px rgba(0,0,0,0.88)) drop-shadow(0 6px 14px rgba(0,0,0,0.65))",
              }}
            >
              {renderVisual(440, 490)}
            </div>
          </div>
        </AbsoluteFill>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider themeId={palette.id} channelHandle={resolvedHandle}>
      <AbsoluteFill
        style={{
          backgroundColor: palette.obsidian,
          overflow: "hidden",
        }}
      >
        <AbsoluteFill
          style={{
            background: isVariantB
              ? `radial-gradient(circle at 50% 34%, ${palette.spotlightSecondary} 0%, ${palette.spotlightPrimary} 40%, ${palette.obsidian} 78%)`
              : `radial-gradient(circle at 50% 34%, ${palette.spotlightPrimary} 0%, ${palette.spotlightSecondary} 38%, ${palette.obsidian} 78%)`,
          }}
        />

        {/* Diagonal torn showcase stripe behind hero visual */}
        <div
          style={{
            position: "absolute",
            top: 290,
            left: -120,
            right: -120,
            height: 620,
            backgroundColor: isVariantB ? palette.surface : "rgba(22, 16, 15, 0.94)",
            borderTop: `3px solid ${isVariantB ? palette.gold : palette.crimson}`,
            opacity: 0.94,
            rotate: isVariantB ? "3deg" : "-4deg",
            clipPath:
              "polygon(0 5%, 18% 0%, 42% 4%, 68% 1%, 100% 6%, 100% 94%, 76% 99%, 48% 95%, 21% 99%, 0 93%)",
            boxShadow: "0 30px 70px rgba(0,0,0,0.88)",
          }}
        />

        {/* Accent band */}
        <div
          style={{
            position: "absolute",
            top: 860,
            left: -80,
            right: -80,
            height: 28,
            backgroundColor: isVariantB ? palette.gold : palette.crimson,
            rotate: isVariantB ? "3deg" : "-4deg",
            boxShadow: "0 10px 26px rgba(0,0,0,0.7)",
          }}
        />

        <SafeZoneBox
          style={{
            justifyContent: "space-between",
            paddingTop: 40,
            paddingBottom: 40,
          }}
        >
          <div
            style={{
              width: "100%",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div
              dir="rtl"
              style={{
                backgroundColor: isVariantB ? palette.crimson : palette.ink,
                color: isVariantB ? palette.parchment : palette.gold,
                border: `1.5px solid ${palette.gold}`,
                padding: "8px 20px",
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: 26,
                fontWeight: 700,
                borderRadius: 4,
              }}
            >
              {categoryLabel}
            </div>

            <AtharBrandStamp palette={palette} />
          </div>

          {/* Centerpiece */}
          <div
            style={{
              width: 680,
              height: 680,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              filter:
                "drop-shadow(0 28px 42px rgba(0,0,0,0.88)) drop-shadow(0 6px 14px rgba(0,0,0,0.65))",
            }}
          >
            {renderVisual(620, 620)}
          </div>

          {/* Headline Block */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              backgroundColor: isVariantB ? "rgba(18, 17, 15, 0.96)" : "rgba(10, 10, 10, 0.94)",
              border: `2.5px solid ${palette.gold}`,
              boxShadow: `0 24px 56px rgba(0,0,0,0.9), 10px 10px 0px ${isVariantB ? palette.gold : palette.crimson}`,
              padding: "30px 28px",
              borderRadius: 6,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 16,
              textAlign: "center",
            }}
          >
            {isVariantB ? (
              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: cleanHeadline.length > 34 ? 54 : 62,
                  fontWeight: 700,
                  color: palette.gold,
                  lineHeight: 1.32,
                  textShadow: "0 4px 16px rgba(0,0,0,0.92)",
                }}
              >
                {cleanHeadline}
              </div>
            ) : (
              renderSplitHeadline(
                cleanHeadline,
                palette,
                cleanHeadline.length > 34 ? 56 : 64,
              )
            )}

            {cleanSubtitle ? (
              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 32,
                  fontWeight: 600,
                  color: palette.parchment,
                  lineHeight: 1.45,
                  maxWidth: 780,
                }}
              >
                {cleanSubtitle}
              </div>
            ) : null}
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
