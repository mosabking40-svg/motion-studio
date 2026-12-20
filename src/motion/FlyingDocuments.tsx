import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  ARABIC_SAFE_TEXT_STYLE,
  ATHAR_MOTION_FONTS,
  ATHAR_MOTION_PALETTE,
  BidiIsolate,
  CENTER_CROP_BAND_16X9,
  cleanArabicMotionText,
  renderMotionBidiText,
  sanitizeSemanticLabel,
  seededUnitMotion,
  truncateArabicWords,
  type MotionDocumentItem,
} from "./palette";

export interface FlyingDocumentsProps {
  documents?: MotionDocumentItem[];
  stampLabel?: string;
  stampTone?: "red" | "gold";
  triggerFrame?: number;
  clipSafe?: boolean;
}

/**
 * Motion Primitive #5: `FlyingDocuments`
 * Layered archival paper/contract sheets gliding in with subtle 3D perspective tilt,
 * animated SVG ink lines, and a contextual top-left corner stamp badge (`عقد ورق` / `وثيقة تاريخية` / `انهيار` / `صفقة`)
 * placed in its own dedicated margin (`top: 14px, left: 16px`) so it NEVER overlaps body text.
 */
export const FlyingDocuments: React.FC<FlyingDocumentsProps> = ({
  documents,
  stampLabel = "وثيقة تاريخية",
  stampTone = "gold",
  triggerFrame = 24,
  clipSafe = false,
}) => {
  const safeStampLabel = sanitizeSemanticLabel(stampLabel, "وثيقة تاريخية", 3);
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;
  const t = frame / safeFps;

  const docs = useMemo<MotionDocumentItem[]>(() => {
    if (Array.isArray(documents) && documents.length > 0) {
      return documents.slice(0, 3);
    }
    return [
      { title: "عقد بيع آجل", year: "1637", excerpt: "بصلة توليب نادرة مقابل قيمة عقار سكني" },
      { title: "ملحق ضمان بنكي", year: "1637", excerpt: "التزام سداد مشروط بسعر السوق المستقبلي" },
    ];
  }, [documents]);

  const stampColor = stampTone === "gold" ? ATHAR_MOTION_PALETTE.gold : ATHAR_MOTION_PALETTE.red;
  const stampElapsed = frame - triggerFrame;
  const stampSp = spring({
    frame: Math.max(0, stampElapsed),
    fps: safeFps,
    config: { damping: 10, stiffness: 280, mass: 0.65 },
  });
  const stampImpactScale = interpolate(stampSp, [0, 0.55, 1], [1.95, 0.92, 1.0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Subtle recoil shock when stamp slams down
  const slamDur = Math.round(0.22 * safeFps);
  const slamRecoil =
    stampElapsed >= 0 && stampElapsed < slamDur
      ? Math.sin((stampElapsed / slamDur) * Math.PI * 3) * (1 - stampElapsed / slamDur) * 5
      : 0;

  // Deterministic dust burst puffs radiating from stamp impact
  const dustParticles = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => {
        const angle = (i / 14) * Math.PI * 2 + seededUnitMotion(`dust-${i}`) * 0.35;
        const dist = 54 + seededUnitMotion(`dust-d-${i}`) * 96;
        const radius = 3 + seededUnitMotion(`dust-r-${i}`) * 6;
        return { angle, dist, radius };
      }),
    [],
  );
  const dustProg = interpolate(stampElapsed, [0, Math.round(0.55 * safeFps)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const dustAlpha = interpolate(stampElapsed, [0, 3, Math.round(0.6 * safeFps)], [0, 0.8, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const inkDraw = interpolate(frame, [6, Math.max(18, triggerFrame + 4)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });

  const sheetW = isLandscape ? (clipSafe ? 560 : 640) : 720;
  const sheetH = isLandscape ? 390 : 490;

  return (
    <AbsoluteFill
      data-component="FlyingDocuments"
      data-stamp-label={safeStampLabel}
      data-stamp-position="top-left-margin"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        paddingInline: isLandscape ? 56 : 44,
        paddingTop: isLandscape ? 64 : 155,
        paddingBottom: isLandscape ? 120 : 285,
        perspective: "1400px",
      }}
    >
      <div
        style={{
          position: "relative",
          width: isLandscape && clipSafe ? Math.min(CENTER_CROP_BAND_16X9.contentMaxWidthPx, sheetW + 140) : sheetW + 160,
          height: sheetH + 100,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          translate: `0px ${slamRecoil.toFixed(1)}px`,
        }}
      >
        {docs
          .slice()
          .reverse()
          .map((doc, revIdx) => {
            const idx = docs.length - 1 - revIdx;
            const isFront = idx === 0;
            const glideDelay = Math.max(0, (docs.length - 1 - idx) * 6);
            const glideSp = spring({
              frame: Math.max(0, frame - glideDelay),
              fps: safeFps,
              config: { damping: 16, stiffness: 130, mass: 0.88 },
            });
            const restRot = idx === 0 ? -1.8 : idx === 1 ? 4.8 : -7.2;
            const restX = idx * 34;
            const restY = idx * -20;
            const entryX = (1 - glideSp) * (idx % 2 === 0 ? 220 : -220);
            const entryY = (1 - glideSp) * 140;
            const driftY = Math.sin(t * 1.1 + idx * 1.7) * 5;

            return (
              <div
                key={`doc-${idx}`}
                dir="rtl"
                lang="ar"
                style={{
                  position: "absolute",
                  width: sheetW,
                  height: sheetH,
                  borderRadius: 12,
                  padding: isLandscape ? "28px 34px" : "34px 36px",
                  boxSizing: "border-box",
                  backgroundColor: isFront ? "#EFE7D6" : "#DDD3BE",
                  backgroundImage: [
                    "linear-gradient(155deg, rgba(255,250,240,0.68) 0%, rgba(221,210,188,0.88) 100%)",
                    "repeating-linear-gradient(0deg, rgba(25,21,17,0.06) 0px, rgba(25,21,17,0.06) 1px, transparent 1px, transparent 34px)",
                  ].join(", "),
                  border: `1.5px solid rgba(25, 21, 17, 0.24)`,
                  borderTop: `5px solid ${isFront ? ATHAR_MOTION_PALETTE.gold : "rgba(18,20,23,0.45)"}`,
                  boxShadow: isFront
                    ? "0 34px 72px rgba(10, 11, 13, 0.82), 0 0 0 1px rgba(201,168,106,0.38)"
                    : "0 20px 44px rgba(10, 11, 13, 0.65)",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  opacity: Math.min(1, glideSp * 1.25),
                  transform: `perspective(1200px) rotateX(${(4.5 + Math.cos(t * 0.8 + idx) * 1.2).toFixed(2)}deg) rotateY(${(-3.2 + Math.sin(t * 0.7 + idx) * 1.4).toFixed(2)}deg) rotate(${(restRot + (1 - glideSp) * 12).toFixed(2)}deg) translate3d(${(restX + entryX).toFixed(1)}px, ${(restY + entryY + driftY).toFixed(1)}px, 0px)`,
                }}
              >
                {/* Dedicated Header Row (right-aligned title/year; left margin reserved strictly for top-left stamp badge) */}
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: 6,
                    paddingLeft: isFront ? (isLandscape ? 196 : 210) : 0,
                    minHeight: isLandscape ? 72 : 80,
                  }}
                >
                  <span
                    style={{
                      ...ARABIC_SAFE_TEXT_STYLE,
                      fontFamily: ATHAR_MOTION_FONTS.display,
                      fontSize: isLandscape ? 30 : 34,
                      fontWeight: 900,
                      lineHeight: 1.24,
                      color: ATHAR_MOTION_PALETTE.charcoal,
                      wordBreak: "normal",
                      overflowWrap: "break-word",
                    }}
                  >
                    {renderMotionBidiText(truncateArabicWords(doc.title, 44, 6))}
                  </span>
                  {doc.year ? (
                    <BidiIsolate
                      style={{
                        fontFamily: ATHAR_MOTION_FONTS.mono,
                        fontSize: 20,
                        fontWeight: 700,
                        color: ATHAR_MOTION_PALETTE.redDeep,
                        borderBottom: `2px solid ${ATHAR_MOTION_PALETTE.redDeep}`,
                        paddingBottom: 2,
                      }}
                    >
                      {doc.year}
                    </BidiIsolate>
                  ) : null}
                </div>

                {/* Animated Ink Lines */}
                <svg viewBox="0 0 460 88" style={{ width: "100%", height: "auto", overflow: "visible", flexShrink: 0 }}>
                  {[16, 44, 72].map((ly, li) => {
                    const segProg = Math.max(0, Math.min(1, inkDraw * 1.4 - li * 0.25));
                    const lineW = li === 2 ? 290 : 440;
                    return (
                      <path
                        key={li}
                        d={`M 450 ${ly} L ${450 - lineW} ${ly}`}
                        pathLength={1}
                        fill="none"
                        stroke="rgba(18, 20, 23, 0.28)"
                        strokeWidth={4}
                        strokeLinecap="round"
                        strokeDasharray={segProg >= 0.995 ? undefined : "1 1"}
                        strokeDashoffset={segProg >= 0.995 ? undefined : 1 - segProg}
                      />
                    );
                  })}
                </svg>

                {/* Excerpt text — cleanly wrapped at word boundaries, max 2 short complete lines, ZERO stamp overlap */}
                {doc.excerpt ? (
                  <div
                    style={{
                      ...ARABIC_SAFE_TEXT_STYLE,
                      fontFamily: ATHAR_MOTION_FONTS.body,
                      fontSize: isLandscape ? 21 : 25,
                      fontWeight: 600,
                      lineHeight: 1.48,
                      color: "rgba(18, 20, 23, 0.88)",
                      wordBreak: "normal",
                      overflowWrap: "break-word",
                      paddingInline: 4,
                      minHeight: isLandscape ? 62 : 74,
                    }}
                  >
                    {renderMotionBidiText(truncateArabicWords(doc.excerpt, 88, 13))}
                  </div>
                ) : null}

                {/* Contextual Stamp Badge — strictly locked inside dedicated top-left corner margin (NEVER overlapping text) */}
                {isFront && stampElapsed >= -1 ? (
                  <div
                    data-layer="document-stamp-badge"
                    style={{
                      position: "absolute",
                      top: 14,
                      left: 16,
                      pointerEvents: "none",
                      zIndex: 12,
                    }}
                  >
                    {/* Dust Burst SVG */}
                    {dustAlpha > 0.02 ? (
                      <svg
                        viewBox="-170 -170 340 340"
                        style={{
                          position: "absolute",
                          left: "50%",
                          top: "50%",
                          width: 260,
                          height: 260,
                          marginLeft: -130,
                          marginTop: -130,
                          overflow: "visible",
                          pointerEvents: "none",
                        }}
                      >
                        {dustParticles.map((p, di) => (
                          <circle
                            key={di}
                            cx={(Math.cos(p.angle) * p.dist * dustProg).toFixed(1)}
                            cy={(Math.sin(p.angle) * p.dist * dustProg).toFixed(1)}
                            r={(p.radius * (1 - dustProg * 0.4)).toFixed(2)}
                            fill={di % 2 === 0 ? stampColor : ATHAR_MOTION_PALETTE.goldLight}
                            opacity={dustAlpha.toFixed(3)}
                          />
                        ))}
                      </svg>
                    ) : null}

                    {/* Clean Corner Badge Stamp */}
                    <div
                      style={{
                        padding: "6px 16px",
                        borderRadius: 6,
                        border: `3px solid ${stampColor}`,
                        boxShadow: `inset 0 0 0 1px ${stampColor}55, 0 6px 16px rgba(10, 11, 13, 0.22)`,
                        backgroundColor:
                          stampTone === "gold"
                            ? "rgba(245, 230, 196, 0.92)"
                            : "rgba(255, 236, 232, 0.94)",
                        transform: `rotate(-4deg) scale(${stampImpactScale.toFixed(4)})`,
                        opacity: Math.min(0.98, stampSp * 1.45),
                        maxWidth: isLandscape ? 178 : 194,
                      }}
                    >
                      <span
                        style={{
                          ...ARABIC_SAFE_TEXT_STYLE,
                          fontFamily: ATHAR_MOTION_FONTS.display,
                          fontSize: isLandscape ? 22 : 24,
                          fontWeight: 900,
                          color: stampColor,
                          lineHeight: 1.2,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {cleanArabicMotionText(safeStampLabel)}
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
      </div>
    </AbsoluteFill>
  );
};
