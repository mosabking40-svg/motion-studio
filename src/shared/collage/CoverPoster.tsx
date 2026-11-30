import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { FallbackMotifSvg } from "./PaperCutout";
import { SafeZoneBox } from "./SafeZoneBox";
import type { CoverPosterProps } from "./types";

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
 * 1080x1920 Netflix-documentary vertical Cover Poster Still composition.
 */
export const CoverPoster: React.FC<CoverPosterProps> = ({
  slug,
  script,
  heroImagePath,
}) => {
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
          background: `radial-gradient(circle at 50% 34%, rgba(234, 179, 8, 0.24) 0%, rgba(220, 38, 38, 0.14) 38%, ${palette.obsidian} 78%)`,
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
        {/* Top subtle documentary tag / optional brand badge */}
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
            {script.scenes?.some((s) => {
              const kind = s.archetype ?? s.type;
              return kind === "book-card" || kind === "BookCardScene";
            })
              ? "مَلَفُّ كِتَاب"
              : "ملف فلسفي"}
          </div>

          {showBrandBadge ? (
            <div
              dir="rtl"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                backgroundColor: "rgba(20,20,20,0.85)",
                border: `1px solid rgba(201,154,46,0.45)`,
                color: palette.parchment,
                padding: "8px 18px",
                borderRadius: 999,
                fontFamily: ARABIC_FONT_FAMILIES.accent,
                fontSize: 26,
              }}
            >
              {logoPath.trim() ? (
                <Img
                  src={logoPath.startsWith("/") ? logoPath : staticFile(logoPath)}
                  style={{ width: 28, height: 28, borderRadius: "50%" }}
                />
              ) : null}
              <span>{channelName || channelHandle}</span>
              {channelName.trim() && channelHandle.trim() ? (
                <span
                  dir="ltr"
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 16,
                    color: palette.gold,
                  }}
                >
                  {channelHandle}
                </span>
              ) : null}
            </div>
          ) : null}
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
              fontSize: 66,
              fontWeight: 700,
              color: palette.gold,
              lineHeight: 1.32,
              textShadow: "0 4px 18px rgba(0,0,0,0.9)",
            }}
          >
            {script.title}
          </div>

          {script.subtitle || script.scenes?.[0]?.displayText ? (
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
              {script.subtitle || script.scenes[0].displayText}
            </div>
          ) : null}
        </div>
      </SafeZoneBox>
    </AbsoluteFill>
  );
};
