import React from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  stripComparisonMarkerSymbols,
  tokenizeBidiStatSegments,
} from "../../visual_engine/tokens";
import {
  ARABIC_FONT_FAMILIES,
  LiveWordHighlighter,
  normalizeArabicDisplayCopy,
  useCaptionLayer,
} from "./ArabicKineticText";
import { EditorialBackdrop } from "./EditorialBackdrop";
import { ParallaxStage } from "./ParallaxStage";
import { SafeZoneBox } from "./SafeZoneBox";
import type { SceneTemplateProps } from "./SceneArchetypes";

export const ATHAR_BEAT_PALETTE = {
  obsidian: "#0A0B0D",
  gold: "#C9A86A",
  warmCream: "#F5E6C4",
  crimson: "#E04F33",
  ivory: "#F3F0E8",
} as const;

const stripDiacriticsKeepShadda = (text: string): string =>
  String(text || "")
    .replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const renderBidiInline = (text: string) =>
  tokenizeBidiStatSegments(text).map((seg, idx) =>
    seg.isNumericLtr ? (
      <span
        key={`num-${idx}`}
        dir="ltr"
        style={{ unicodeBidi: "isolate", display: "inline-block" }}
      >
        {seg.text}
      </span>
    ) : (
      <React.Fragment key={`txt-${idx}`}>{seg.text}</React.Fragment>
    ),
  );

/**
 * 1) FullBleedKineticTextBeat: Giant typographic hook/punchline, zero card box.
 */
export const FullBleedKineticTextBeat: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const { suppressInSceneCaptions } = useCaptionLayer();

  const rawHeadline = normalizeArabicDisplayCopy(
    stripDiacriticsKeepShadda(
      scene.hookHeadline || scene.secondaryText || scene.displayText || "",
    ),
  );
  const words = rawHeadline.split(/\s+/).filter(Boolean);
  const subLabel = normalizeArabicDisplayCopy(
    stripDiacriticsKeepShadda(scene.stampText || scene.chapterTitle || ""),
  );

  const kenBurns = interpolate(frame, [0, Math.max(fps, sceneDurationFrames)], [1.0, 1.06], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 4 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
          spotlightColor="rgba(201, 168, 106, 0.2)"
          spotlightY="46%"
          gridOpacity={0.07}
        />
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: isLandscape ? 48 : 110,
            paddingBottom: isLandscape ? 64 : 180,
          }}
        >
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              maxWidth: isLandscape ? 1420 : 940,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              gap: isLandscape ? 28 : 24,
              transform: `scale(${kenBurns.toFixed(4)})`,
              overflow: "visible",
            }}
          >
            {subLabel ? (
              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 24 : 26,
                  fontWeight: 700,
                  color: ATHAR_BEAT_PALETTE.gold,
                  letterSpacing: 0.4,
                  opacity: interpolate(frame, [0, Math.round(0.2 * fps)], [0, 0.92], {
                    extrapolateLeft: "clamp",
                    extrapolateRight: "clamp",
                  }),
                }}
              >
                {renderBidiInline(subLabel)}
              </div>
            ) : null}

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "center",
                alignItems: "baseline",
                gap: isLandscape ? "14px 20px" : "12px 16px",
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape
                  ? words.length > 8
                    ? 72
                    : 88
                  : words.length > 8
                    ? 62
                    : 78,
                fontWeight: 800,
                lineHeight: 1.32,
                paddingInline: 18,
                overflow: "visible",
              }}
            >
              {words.map((word, idx) => {
                const stagger = Math.round(idx * 0.05 * fps);
                const sp = spring({
                  frame: Math.max(0, frame - stagger),
                  fps,
                  config: { damping: 15, stiffness: 210, mass: 0.72 },
                });
                const isAccent =
                  idx === words.length - 1 ||
                  (scene.highlightWords || []).some((hw) =>
                    word.includes(stripDiacriticsKeepShadda(hw)),
                  );
                return (
                  <span
                    key={`${idx}-${word}`}
                    style={{
                      display: "inline-block",
                      padding: "0 10px",
                      overflow: "visible",
                      color: isAccent
                        ? idx === words.length - 1
                          ? ATHAR_BEAT_PALETTE.crimson
                          : ATHAR_BEAT_PALETTE.gold
                        : ATHAR_BEAT_PALETTE.warmCream,
                      opacity: sp,
                      transform: `translate3d(0px, ${((1 - sp) * 26).toFixed(1)}px, 0px) scale(${(0.92 + sp * 0.08).toFixed(4)})`,
                      textShadow: isAccent
                        ? "0 10px 32px rgba(224, 79, 51, 0.38), 0 4px 18px rgba(0,0,0,0.95)"
                        : "0 8px 26px rgba(0, 0, 0, 0.94)",
                    }}
                  >
                    {renderBidiInline(word)}
                  </span>
                );
              })}
            </div>

            {!suppressInSceneCaptions && scene.displayText ? (
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontSize={isLandscape ? 32 : 34}
                align="center"
              />
            ) : null}
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * 2) AnimatedDataVisualBeat: Dot-matrix probability grid OR rising/falling bar chart.
 */
export const AnimatedDataVisualBeat: React.FC<SceneTemplateProps> = ({
  scene,
  sceneDurationFrames,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;

  const stat = scene.statData;
  const ka = scene.kineticAccent;
  const rawValue = Number(stat?.value ?? stat?.to ?? ka?.to ?? 27);
  const clampedPct = Math.max(4, Math.min(100, Number.isFinite(rawValue) ? rawValue : 27));
  const ticks = stat?.timelineTicks?.length
    ? stat.timelineTicks
    : ka?.ticks?.length
      ? ka.ticks
      : ["البداية", "التراكم", "الذروة", "النتيجة"];
  const useDotMatrix = clampedPct <= 100 && !stat?.isYear && ticks.length <= 2;

  const title = normalizeArabicDisplayCopy(
    stripDiacriticsKeepShadda(
      scene.hookHeadline || stat?.unitLabel || ka?.label || scene.secondaryText || "المؤشر الرقمي",
    ),
  );

  const reveal = interpolate(
    frame,
    [Math.round(0.1 * fps), Math.max(Math.round(0.85 * fps), Math.round(sceneDurationFrames * 0.58))],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) },
  );

  const barValues = ticks.map((_, idx) => {
    const t = ticks.length > 1 ? idx / (ticks.length - 1) : 1;
    return Math.round(18 + t * (clampedPct - 18));
  });

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.5 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor="rgba(201, 168, 106, 0.16)"
          spotlightY="44%"
          gridOpacity={0.08}
        />
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: isLandscape ? 48 : 112,
            paddingBottom: isLandscape ? 64 : 180,
          }}
        >
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              maxWidth: isLandscape ? 1180 : 900,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: isLandscape ? 32 : 28,
            }}
          >
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape ? 48 : 44,
                fontWeight: 800,
                color: ATHAR_BEAT_PALETTE.warmCream,
                textAlign: "center",
                paddingInline: 14,
              }}
            >
              {renderBidiInline(title)}
            </div>

            {useDotMatrix ? (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(10, 1fr)",
                  gap: isLandscape ? 14 : 12,
                  padding: isLandscape ? "28px 34px" : "24px 26px",
                  borderRadius: 14,
                  backgroundColor: "rgba(10, 11, 13, 0.88)",
                  border: `1.5px solid rgba(201, 168, 106, 0.42)`,
                }}
              >
                {Array.from({ length: 100 }, (_, i) => {
                  const threshold = (i + 1) / 100;
                  const activeCount = Math.round((clampedPct / 100) * 100 * reveal);
                  const isHighlighted = i < activeCount;
                  const dotScale = spring({
                    frame: Math.max(0, frame - Math.round((i % 20) * 0.02 * fps)),
                    fps,
                    config: { damping: 16, stiffness: 220 },
                  });
                  return (
                    <div
                      key={i}
                      style={{
                        width: isLandscape ? 26 : 22,
                        height: isLandscape ? 26 : 22,
                        borderRadius: "50%",
                        backgroundColor: isHighlighted
                          ? threshold > 0.75
                            ? ATHAR_BEAT_PALETTE.crimson
                            : ATHAR_BEAT_PALETTE.gold
                          : "rgba(243, 240, 232, 0.14)",
                        boxShadow: isHighlighted
                          ? `0 0 12px ${threshold > 0.75 ? "rgba(224,79,51,0.55)" : "rgba(201,168,106,0.45)"}`
                          : undefined,
                        transform: `scale(${(0.75 + dotScale * 0.25).toFixed(3)})`,
                      }}
                    />
                  );
                })}
              </div>
            ) : (
              <div
                style={{
                  width: "100%",
                  height: isLandscape ? 320 : 340,
                  display: "flex",
                  alignItems: "flex-end",
                  justifyContent: "space-around",
                  gap: 20,
                  padding: "28px 30px 20px",
                  borderRadius: 14,
                  backgroundColor: "rgba(10, 11, 13, 0.88)",
                  border: `1.5px solid rgba(201, 168, 106, 0.42)`,
                }}
              >
                {barValues.map((val, idx) => {
                  const barH = Math.max(12, val * reveal);
                  const isPeak = idx === barValues.length - 1;
                  return (
                    <div
                      key={idx}
                      style={{
                        flex: 1,
                        height: "100%",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "flex-end",
                        gap: 10,
                      }}
                    >
                      <span
                        dir="ltr"
                        style={{
                          unicodeBidi: "isolate",
                          fontFamily: ARABIC_FONT_FAMILIES.body,
                          fontSize: 24,
                          fontWeight: 800,
                          color: isPeak
                            ? ATHAR_BEAT_PALETTE.crimson
                            : ATHAR_BEAT_PALETTE.warmCream,
                        }}
                      >
                        {Math.round(barH)}%
                      </span>
                      <div
                        style={{
                          width: "64%",
                          height: `${Math.min(76, barH * 0.72)}%`,
                          borderRadius: "8px 8px 2px 2px",
                          background: isPeak
                            ? `linear-gradient(180deg, ${ATHAR_BEAT_PALETTE.crimson} 0%, ${ATHAR_BEAT_PALETTE.gold} 100%)`
                            : `linear-gradient(180deg, ${ATHAR_BEAT_PALETTE.gold} 0%, rgba(201,168,106,0.45) 100%)`,
                          boxShadow: isPeak
                            ? "0 0 22px rgba(224, 79, 51, 0.45)"
                            : undefined,
                        }}
                      />
                      <span
                        style={{
                          fontFamily: ARABIC_FONT_FAMILIES.body,
                          fontSize: 20,
                          fontWeight: 700,
                          color: ATHAR_BEAT_PALETTE.ivory,
                          textAlign: "center",
                        }}
                      >
                        {stripDiacriticsKeepShadda(ticks[idx] || "")}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * 3) DocumentHighlighterBeat: Tilted archival excerpt with animated gold/red marker sweep.
 */
export const DocumentHighlighterBeat: React.FC<SceneTemplateProps> = ({
  scene,
  sceneDurationFrames,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;

  const enter = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 175, mass: 0.8 },
  });
  const sweep = interpolate(
    frame,
    [Math.round(0.28 * fps), Math.max(Math.round(0.9 * fps), Math.round(sceneDurationFrames * 0.45))],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) },
  );
  const kenBurns = interpolate(frame, [0, Math.max(fps, sceneDurationFrames)], [1.0, 1.055], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const excerpt = normalizeArabicDisplayCopy(
    stripDiacriticsKeepShadda(
      scene.quoteText || scene.displayText || scene.secondaryText || "",
    ),
  );
  const sourceLabel = normalizeArabicDisplayCopy(
    stripDiacriticsKeepShadda(scene.authorName || scene.bookTitle || scene.stampText || "مقتطف أرشيفي"),
  );
  const highlightColor =
    scene.highlighterColor === "crimson"
      ? "rgba(224, 79, 51, 0.34)"
      : "rgba(201, 168, 106, 0.32)";
  const accentBorder =
    scene.highlighterColor === "crimson"
      ? ATHAR_BEAT_PALETTE.crimson
      : ATHAR_BEAT_PALETTE.gold;

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 4 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor="rgba(201, 168, 106, 0.14)"
          spotlightY="46%"
        />
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: isLandscape ? 48 : 112,
            paddingBottom: isLandscape ? 64 : 180,
          }}
        >
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              maxWidth: isLandscape ? 1160 : 900,
              padding: isLandscape ? "44px 52px" : "36px 34px",
              borderRadius: 10,
              backgroundColor: "rgba(18, 17, 15, 0.94)",
              border: `1.5px solid rgba(201, 168, 106, 0.45)`,
              borderRight: `8px solid ${accentBorder}`,
              boxShadow: "0 28px 64px rgba(0, 0, 0, 0.88)",
              transform: `rotate(${(-1.6 + (1 - enter) * -1.4).toFixed(2)}deg) scale(${((0.94 + enter * 0.06) * kenBurns).toFixed(4)})`,
              opacity: enter,
              display: "flex",
              flexDirection: "column",
              gap: 20,
            }}
          >
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: 22,
                fontWeight: 700,
                color: ATHAR_BEAT_PALETTE.gold,
              }}
            >
              {renderBidiInline(sourceLabel)}
            </div>

            <div
              style={{
                position: "relative",
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape ? 46 : 42,
                fontWeight: 700,
                lineHeight: 1.56,
                color: ATHAR_BEAT_PALETTE.ivory,
                padding: "8px 12px",
              }}
            >
              <span
                style={{
                  backgroundImage: `linear-gradient(270deg, ${highlightColor} 0%, ${highlightColor} 100%)`,
                  backgroundRepeat: "no-repeat",
                  backgroundSize: `${(sweep * 100).toFixed(1)}% 82%`,
                  backgroundPosition: "right center",
                  padding: "4px 10px",
                  borderRadius: 6,
                  boxDecorationBreak: "clone",
                }}
              >
                {renderBidiInline(excerpt)}
              </span>
            </div>
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * 4) SplitContrastBeat: Full-frame split visual comparison with animated divider line.
 */
export const SplitContrastBeat: React.FC<SceneTemplateProps> = ({
  scene,
  sceneDurationFrames,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;

  const comp = scene.comparisonData;
  const sideALabel = stripComparisonMarkerSymbols(
    normalizeArabicDisplayCopy(
      stripDiacriticsKeepShadda(comp?.sideALabel || scene.strikeWord || "الوهم"),
    ),
  );
  const sideBLabel = stripComparisonMarkerSymbols(
    normalizeArabicDisplayCopy(
      stripDiacriticsKeepShadda(comp?.sideBLabel || scene.secondaryText || "الحقيقة"),
    ),
  );
  const sideAText = stripComparisonMarkerSymbols(
    normalizeArabicDisplayCopy(
      stripDiacriticsKeepShadda(comp?.sideAText || scene.steps?.[0] || scene.displayText || ""),
    ),
  );
  const sideBText = stripComparisonMarkerSymbols(
    normalizeArabicDisplayCopy(
      stripDiacriticsKeepShadda(comp?.sideBText || scene.steps?.[1] || scene.hookHeadline || ""),
    ),
  );

  const dividerGrow = spring({
    frame: Math.max(0, frame - Math.round(0.08 * fps)),
    fps,
    config: { damping: 16, stiffness: 190, mass: 0.75 },
  });
  const sideAIn = spring({
    frame,
    fps,
    config: { damping: 15, stiffness: 175 },
  });
  const sideBIn = spring({
    frame: Math.max(0, frame - Math.round(0.16 * fps)),
    fps,
    config: { damping: 15, stiffness: 175 },
  });

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 4 : 0}
      background={<EditorialBackdrop src={resolvedAssets.backdrop} gridOpacity={0.05} />}
      foreground={
        <AbsoluteFill
          dir="rtl"
          lang="ar"
          style={{
            display: "flex",
            flexDirection: isLandscape ? "row" : "column",
            paddingTop: isLandscape ? 56 : 110,
            paddingBottom: isLandscape ? 64 : 175,
            paddingInline: isLandscape ? 72 : 44,
          }}
        >
          {/* Side A (Crimson contrast) */}
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              padding: 28,
              gap: 16,
              background: "radial-gradient(circle at 50% 50%, rgba(224,79,51,0.14) 0%, transparent 72%)",
              opacity: sideAIn,
              transform: `translate3d(0px, ${((1 - sideAIn) * -22).toFixed(1)}px, 0px)`,
            }}
          >
            <span
              style={{
                padding: "6px 18px",
                borderRadius: 6,
                backgroundColor: ATHAR_BEAT_PALETTE.crimson,
                color: ATHAR_BEAT_PALETTE.ivory,
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: 24,
                fontWeight: 800,
              }}
            >
              {`✕ ${sideALabel}`}
            </span>
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape ? 42 : 40,
                fontWeight: 700,
                lineHeight: 1.4,
                color: ATHAR_BEAT_PALETTE.ivory,
                paddingInline: 12,
              }}
            >
              {renderBidiInline(sideAText)}
            </div>
          </div>

          {/* Animated Divider Line */}
          <div
            style={{
              alignSelf: "center",
              width: isLandscape ? 3 : `${(dividerGrow * 86).toFixed(1)}%`,
              height: isLandscape ? `${(dividerGrow * 78).toFixed(1)}%` : 3,
              background: `linear-gradient(90deg, ${ATHAR_BEAT_PALETTE.crimson}, ${ATHAR_BEAT_PALETTE.gold})`,
              boxShadow: "0 0 18px rgba(201, 168, 106, 0.45)",
              borderRadius: 99,
            }}
          />

          {/* Side B (Gold resolution) */}
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              padding: 28,
              gap: 16,
              background: "radial-gradient(circle at 50% 50%, rgba(201,168,106,0.14) 0%, transparent 72%)",
              opacity: sideBIn,
              transform: `translate3d(0px, ${((1 - sideBIn) * 22).toFixed(1)}px, 0px)`,
            }}
          >
            <span
              style={{
                padding: "6px 18px",
                borderRadius: 6,
                backgroundColor: "rgba(201, 168, 106, 0.18)",
                border: `1.5px solid ${ATHAR_BEAT_PALETTE.gold}`,
                color: ATHAR_BEAT_PALETTE.gold,
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: 24,
                fontWeight: 800,
              }}
            >
              {`✓ ${sideBLabel}`}
            </span>
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape ? 42 : 40,
                fontWeight: 700,
                lineHeight: 1.4,
                color: ATHAR_BEAT_PALETTE.warmCream,
                paddingInline: 12,
              }}
            >
              {renderBidiInline(sideBText)}
            </div>
          </div>
        </AbsoluteFill>
      }
    />
  );
};
