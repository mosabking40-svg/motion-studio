import React from "react";
import type { CalculateMetadataFunction } from "remotion";
import { AbsoluteFill, Img, staticFile, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { FallbackMotifSvg } from "./PaperCutout";
import { SafeZoneBox } from "./SafeZoneBox";
import type { CoverPosterProps } from "./types";

const stripHeavyDiacritics = (text: string): string =>
  text.replace(/[\u064B-\u065F\u0670]/g, "");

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

const resolveCoverHeroSrc = (
  slug: string,
  script: CoverPosterProps["script"],
  heroImagePath?: string,
): string | undefined => {
  if (heroImagePath) return heroImagePath;
  if (script.coverAsset) {
    return `assets/${slug}/${script.coverAsset}`;
  }
  const firstScene = script.scenes?.[0];
  const cutout = firstScene?.assets?.find((a) => a.type === "cutout");
  if (cutout) {
    return `assets/${slug}/${cutout.filename || `${cutout.id}.png`}`;
  }
  if (firstScene?.visualPrompt && firstScene.assetType !== "backdrop") {
    return `assets/${slug}/${firstScene.id}-hero.png`;
  }
  return undefined;
};

/**
 * Adaptive Editorial Cover Poster Still composition:
 * - 1080x1920 vertical cover for TikTok/Reels
 * - 1280x720 landscape thumbnail for YouTube
 * Matches the "أَثَر" dark archival collage aesthetic (#0A0A0A, #C99A2E, #B91C1C).
 */
export const CoverPoster: React.FC<CoverPosterProps> = ({
  slug,
  coverHeadline,
  script,
  heroImagePath,
}) => {
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;
  const { palette, showWatermark, channelName, channelHandle, logoPath } =
    BRAND_CONFIG;

  const heroSrc = resolveCoverHeroSrc(slug, script, heroImagePath);
  const resolvedHeroSrc = heroSrc
    ? heroSrc.startsWith("/") || heroSrc.startsWith("http")
      ? heroSrc
      : staticFile(heroSrc)
    : undefined;

  const showBrandBadge =
    showWatermark && (channelName.trim().length > 0 || channelHandle.trim().length > 0);

  const cleanHeadline = stripHeavyDiacritics(
    (coverHeadline || script.coverHeadline || script.title || "").trim(),
  );
  const cleanSubtitle = stripHeavyDiacritics(
    (script.subtitle || script.scenes?.[0]?.displayText || "").trim(),
  );
  const categoryLabel = script.scenes?.some((s) => {
    const kind = s.archetype ?? s.type;
    return kind === "book-card" || kind === "BookCardScene";
  })
    ? "ملف كتاب"
    : "ملف فلسفي";

  const atharStamp = (compact = false) => (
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
        <Img
          src={logoPath.startsWith("/") ? logoPath : staticFile(logoPath)}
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

  if (isLandscape) {
    return (
      <AbsoluteFill
        style={{
          backgroundColor: palette.obsidian,
          overflow: "hidden",
        }}
      >
        <AbsoluteFill
          style={{
            backgroundImage: [
              `radial-gradient(circle at 28% 48%, rgba(201, 154, 46, 0.24) 0%, rgba(185, 28, 28, 0.14) 38%, ${palette.obsidian} 78%)`,
              "linear-gradient(rgba(243,239,230,0.05) 1px, transparent 1px)",
              "linear-gradient(90deg, rgba(243,239,230,0.05) 1px, transparent 1px)",
            ].join(", "),
            backgroundSize: "100% 100%, 80px 80px, 80px 80px",
          }}
        />

        {/* Torn parchment showcase band behind left hero artwork */}
        <div
          style={{
            position: "absolute",
            top: 86,
            left: -40,
            width: 560,
            height: 550,
            backgroundColor: palette.parchment,
            opacity: 0.94,
            rotate: "-3.5deg",
            clipPath:
              "polygon(0% 4%, 24% 0%, 56% 3%, 88% 0%, 100% 5%, 97% 95%, 72% 100%, 42% 96%, 16% 100%, 0% 94%)",
            boxShadow: "0 28px 66px rgba(0,0,0,0.86)",
          }}
        />

        {/* Crimson editorial diagonal band */}
        <div
          style={{
            position: "absolute",
            bottom: 72,
            left: -60,
            width: 610,
            height: 22,
            backgroundColor: palette.crimson,
            rotate: "-3.5deg",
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
              {showBrandBadge ? atharStamp(true) : null}

              <div
                style={{
                  backgroundColor: palette.ink,
                  color: palette.gold,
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
                backgroundColor: "rgba(10, 10, 10, 0.92)",
                border: `3px solid ${palette.gold}`,
                borderRight: `10px solid ${palette.crimson}`,
                boxShadow: `0 22px 52px rgba(0,0,0,0.88), 10px 10px 0px ${palette.crimson}`,
                padding: "30px 32px",
                borderRadius: 8,
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: cleanHeadline.length > 32 ? 54 : 66,
                  fontWeight: 700,
                  color: palette.gold,
                  lineHeight: 1.28,
                  textShadow: "0 4px 16px rgba(0,0,0,0.92)",
                }}
              >
                {cleanHeadline}
              </div>

              {cleanSubtitle ? (
                <div
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 26,
                    fontWeight: 600,
                    color: palette.parchment,
                    lineHeight: 1.45,
                    opacity: 0.92,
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
              <span>وثائقي فكري • تحليل عميق</span>
            </div>
          </div>

          {/* Left: Hero Cutout Centerpiece */}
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
            {resolvedHeroSrc ? (
              <Img
                src={resolvedHeroSrc}
                style={{
                  maxWidth: 440,
                  maxHeight: 490,
                  width: "auto",
                  height: "auto",
                  objectFit: "contain",
                  WebkitMaskImage: "linear-gradient(to bottom, black 84%, transparent 100%)",
                  maskImage: "linear-gradient(to bottom, black 84%, transparent 100%)",
                }}
              />
            ) : (
              <FallbackMotifSvg motif="bust" />
            )}
          </div>
        </div>
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill
      style={{
        backgroundColor: palette.obsidian,
        overflow: "hidden",
      }}
    >
      {/* Textured editorial obsidian + parchment split atmosphere */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 34%, rgba(201, 154, 46, 0.24) 0%, rgba(185, 28, 28, 0.14) 38%, ${palette.obsidian} 78%)`,
        }}
      />

      {/* Diagonal torn parchment stripe behind hero cutout */}
      <div
        style={{
          position: "absolute",
          top: 290,
          left: -120,
          right: -120,
          height: 620,
          backgroundColor: palette.parchment,
          opacity: 0.94,
          rotate: "-4deg",
          clipPath:
            "polygon(0 5%, 18% 0%, 42% 4%, 68% 1%, 100% 6%, 100% 94%, 76% 99%, 48% 95%, 21% 99%, 0 93%)",
          boxShadow: "0 30px 70px rgba(0,0,0,0.85)",
        }}
      />

      {/* Crimson editorial band accent */}
      <div
        style={{
          position: "absolute",
          top: 860,
          left: -80,
          right: -80,
          height: 28,
          backgroundColor: palette.crimson,
          rotate: "-4deg",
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
        {/* Top subtle documentary tag / أَثَر stamp */}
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
              backgroundColor: palette.ink,
              color: palette.gold,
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

          {showBrandBadge ? atharStamp(false) : null}
        </div>

        {/* Hero Cutout Centerpiece */}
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
          {resolvedHeroSrc ? (
            <Img
              src={resolvedHeroSrc}
              style={{
                maxWidth: 640,
                maxHeight: 640,
                width: "auto",
                height: "auto",
                objectFit: "contain",
                WebkitMaskImage: "linear-gradient(to bottom, black 84%, transparent 100%)",
                maskImage: "linear-gradient(to bottom, black 84%, transparent 100%)",
              }}
            />
          ) : (
            <FallbackMotifSvg motif="bust" />
          )}
        </div>

        {/* Bold Gold Arabic Title Poster Block */}
        <div
          dir="rtl"
          lang="ar"
          style={{
            width: "100%",
            backgroundColor: "rgba(10, 10, 10, 0.92)",
            border: `3px solid ${palette.gold}`,
            boxShadow: `0 24px 56px rgba(0,0,0,0.9), 10px 10px 0px ${palette.crimson}`,
            padding: "30px 28px",
            borderRadius: 6,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 16,
            textAlign: "center",
          }}
        >
          <div
            style={{
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: cleanHeadline.length > 34 ? 56 : 66,
              fontWeight: 700,
              color: palette.gold,
              lineHeight: 1.32,
              textShadow: "0 4px 18px rgba(0,0,0,0.9)",
            }}
          >
            {cleanHeadline}
          </div>

          {cleanSubtitle ? (
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: 34,
                fontWeight: 500,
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
  );
};
