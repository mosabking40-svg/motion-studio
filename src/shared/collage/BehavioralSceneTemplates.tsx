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
  ARABIC_FONT_FAMILIES,
  LiveWordHighlighter,
  WordPopCaptionStage,
  normalizeArabicDisplayCopy,
  normalizeArabicToken,
  resolveSceneWordTimings,
  useCaptionLayer,
} from "./ArabicKineticText";
import { EditorialBackdrop, TornParchmentLayer } from "./EditorialBackdrop";
import { BookCoverFrame, KraftPaperTape, PaperCutout } from "./PaperCutout";
import { PAPER_GRAIN_PNG_DATA_URI } from "./paperGrain";
import { ParallaxStage } from "./ParallaxStage";
import { InkCircle, InkStrike, InkUnderline } from "./RedInkMarks";
import { SafeZoneBox } from "./SafeZoneBox";
import { useMicroPulse } from "./timingUtils";
import { useTheme } from "./ThemeContext";
import {
  containsArabicScript,
  filterDuplicateListItems,
  formatCounterStatNumber,
  formatRtlStatText,
  stripComparisonMarkerSymbols,
  tokenizeBidiStatSegments,
} from "../../visual_engine/tokens";
import type { ComparisonData, VideoSceneSpec, WordTiming } from "./types";

export interface BehavioralTemplateProps {
  slug: string;
  scene: VideoSceneSpec;
  sceneIndex: number;
  sceneStartFrame: number;
  sceneDurationFrames: number;
  sceneWords: WordTiming[];
  driftX?: number;
  driftY?: number;
  resolvedAssets: {
    heroCutout?: string;
    backdrop?: string;
    secondaryCutout?: string;
    heroMotif?: string;
    heroBottomFeather?: boolean;
    bookCoverPath?: string;
  };
  chapterNumber?: number;
  chapterTitle?: string;
}

const stripDiacritics = (text: string): string =>
  (text || "")
    .replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const parseFiniteNumeric = (raw: unknown): number | null => {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string") {
    const cleaned = raw.replace(/[,٬]/g, "").trim();
    if (!cleaned) return null;
    const m = /(-?\d+(?:\.\d+)?)/.exec(cleaned);
    if (!m) return null;
    const parsed = Number(m[1]);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const extractAllNumbers = (text: string): number[] => {
  const cleaned = String(text || "").replace(/[,٬]/g, "");
  const out: number[] = [];
  const re = /\b(\d{1,5}(?:\.\d+)?)\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed)) out.push(parsed);
  }
  return out;
};

const extractFirstNumber = (text: string): number | null => {
  const nums = extractAllNumbers(text);
  return nums.length > 0 ? nums[0] : null;
};

/**
 * Polarity heuristics & resolver for Arabic split/VS comparison scenes.
 */
const POSITIVE_VS_CUES_AR = [
  "الخبير", "خبير", "المتقن", "الصحيح", "الحقيقة", "حقيقة", "الواقع", "الوعي", "وعي",
  "يعرف عيوب", "يعترف بحدود", "يعرف حدود", "يتحقق", "يتساءل", "يفحص", "يدقق",
  "الحكيم", "النضج", "اتزان", "بصيرة", "موثق", "صائب", "دقيق", "العلم", "يدرك نقص",
  "الاعتراف بالخسارة", "الاعتراف", "التوقف فوراً", "التوقف فورا", "توقف فوراً", "توقف فورا",
  "إغلاق الخسارة", "الانضباط", "منضبط", "البدء من الصفر", "نقطة الصفر", "قبول الواقع",
  "الشفافية", "المساءلة", "رقابة", "حماية", "نجاة",
  "الراحة العميقة", "الاسترخاء", "التعافي", "النوم", "الهدوء", "التركيز", "التوازن",
  "الإنتاجية", "العمل العميق", "التفكير النقدي", "الحل", "النجاح", "الاستقرار",
  "التقدم", "الالتزام", "الصحة", "العقلاني", "المنطقي", "الواعي", "الأثر الحقيقي",
];
const NEGATIVE_VS_CUES_AR = [
  "الجاهل", "جاهل", "المبتدئ", "مبتدئ", "الوهم", "وهم", "ثقة عمياء", "ثقه عمياء",
  "زائفة", "زائفه", "زائف", "الخطأ", "خطأ", "خرافة", "خرافه", "سذاجة", "غرور",
  "جهل", "اندفاع", "فخ", "تسرع", "مخدوع", "يظن أنه يعرف", "لا يدرك", "كاذبة",
  "مضاعفة الخسارة", "مضاعفة الرهان", "الإنكار", "انكار", "الإخفاء", "اخفاء", "التستر",
  "المقامرة", "مقامرة", "الاستمرار بالخسارة", "خسارة أكبر", "الهروب", "خداع النفس",
  "غرق التكلفة", "تكلفة غارقة", "تهور", "انهيار", "إفلاس",
  "التشتت", "التسويف", "المماطلة", "الإدمان", "الاستنزاف", "الضغط", "القلق",
  "الفوضى", "السطحية", "العشوائية", "الفشل", "التراجع", "التحيز", "الخطأ الشائع",
  "الإرهاق", "الاحتراق", "الشكلي", "المزيف",
];

const scoreVsSidePolarity = (text: string): number => {
  const norm = stripDiacritics(text).replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
  let score = 0;
  for (const cue of POSITIVE_VS_CUES_AR) {
    const cNorm = cue.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
    if (norm.includes(cNorm)) score += 1;
  }
  for (const cue of NEGATIVE_VS_CUES_AR) {
    const cNorm = cue.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
    if (norm.includes(cNorm)) score -= 1;
  }
  return score;
};

export const resolveComparisonSidePolarity = (
  comp: ComparisonData | undefined,
  sideATextFull: string,
  sideBTextFull: string,
): { sideAIsPositive: boolean; sideBIsPositive: boolean } => {
  const sA = scoreVsSidePolarity(sideATextFull);
  const sB = scoreVsSidePolarity(sideBTextFull);
  if (sA > sB) return { sideAIsPositive: true, sideBIsPositive: false };
  if (sB > sA) return { sideAIsPositive: false, sideBIsPositive: true };

  if (/[✓✔✅]/.test(sideATextFull) && !/[✓✔✅]/.test(sideBTextFull)) {
    return { sideAIsPositive: true, sideBIsPositive: false };
  }
  if (/[✓✔✅]/.test(sideBTextFull) && !/[✓✔✅]/.test(sideATextFull)) {
    return { sideAIsPositive: false, sideBIsPositive: true };
  }
  if (/[✕✖✗❌]/.test(sideATextFull) && !/[✕✖✗❌]/.test(sideBTextFull)) {
    return { sideAIsPositive: false, sideBIsPositive: true };
  }
  if (/[✕✖✗❌]/.test(sideBTextFull) && !/[✕✖✗❌]/.test(sideATextFull)) {
    return { sideAIsPositive: true, sideBIsPositive: false };
  }

  const rawPos = String(comp?.positiveSide || comp?.positive_side || "").trim().toUpperCase();
  if (rawPos === "A" || rawPos === "TOP" || rawPos === "LEFT") {
    return { sideAIsPositive: true, sideBIsPositive: false };
  }
  if (rawPos === "B" || rawPos === "BOTTOM" || rawPos === "RIGHT") {
    return { sideAIsPositive: false, sideBIsPositive: true };
  }
  const aV = String(comp?.sideAVerdict || comp?.top_verdict || comp?.left_verdict || "").toLowerCase();
  const bV = String(comp?.sideBVerdict || comp?.bottom_verdict || comp?.right_verdict || "").toLowerCase();
  if (aV === "positive" && bV !== "positive") {
    return { sideAIsPositive: true, sideBIsPositive: false };
  }
  if (bV === "positive" && aV !== "positive") {
    return { sideAIsPositive: false, sideBIsPositive: true };
  }
  return { sideAIsPositive: false, sideBIsPositive: true };
};

/**
 * Template 1: `comparison` (Split-Screen Orienting Response)
 * Cleanly divides the frame into two contrasting halves (Side A vs. Side B)
 * with opposing cutouts/motifs, contrasting theme surfaces, and safe-zone Word-Pop captions.
 */
export const ComparisonScene: React.FC<BehavioralTemplateProps> = ({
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
  const theme = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 1);
  const stdDelayB = Math.round(0.2 * fps);

  const enterA = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 165, mass: 0.8 },
  });
  const enterB = spring({
    frame: Math.max(0, frame - Math.round(0.25 * fps)),
    fps,
    config: { damping: 14, stiffness: 165, mass: 0.8 },
  });
  const vsPop = spring({
    frame: Math.max(0, frame - Math.round(0.15 * fps)),
    fps,
    config: { damping: 11, stiffness: 220, mass: 0.7 },
  });

  const rawClauses = stripDiacritics(scene.displayText || "")
    .split(/[،؛.!؟\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const comp = scene.comparisonData;
  const rawSideALabel = normalizeArabicDisplayCopy(
    stripDiacritics(comp?.sideALabel || scene.strikeWord || rawClauses[0] || scene.hookHeadline || ""),
  );
  const rawSideBLabel = normalizeArabicDisplayCopy(
    stripDiacritics(comp?.sideBLabel || scene.secondaryText || rawClauses[1] || scene.hookHeadline || ""),
  );
  const sideALabel = stripComparisonMarkerSymbols(rawSideALabel);
  const sideAText = stripComparisonMarkerSymbols(
    normalizeArabicDisplayCopy(
      stripDiacritics(comp?.sideAText || scene.steps?.[0] || rawClauses[0] || scene.displayText || ""),
    ),
  );
  const sideBLabel = stripComparisonMarkerSymbols(rawSideBLabel);
  const sideBText = stripComparisonMarkerSymbols(
    normalizeArabicDisplayCopy(
      stripDiacritics(comp?.sideBText || scene.steps?.[1] || rawClauses[1] || scene.secondaryText || ""),
    ),
  );
  const { sideAIsPositive, sideBIsPositive } = resolveComparisonSidePolarity(
    comp,
    `${rawSideALabel} ${sideAText}`,
    `${rawSideBLabel} ${sideBText}`,
  );

  const sideASrc = comp?.sideAMediaPath || resolvedAssets.heroCutout;
  const sideBSrc = comp?.sideBMediaPath || resolvedAssets.secondaryCutout || resolvedAssets.heroCutout;
  const sideAMotif = comp?.sideAMotif || resolvedAssets.heroMotif || "watch";
  const sideBMotif = comp?.sideBMotif || "scale";
  const maxCompChars = Math.max(sideAText.length, sideBText.length);
  const compBodyFontSize = isLandscape
    ? maxCompChars <= 24
      ? 42
      : maxCompChars <= 46
        ? 35
        : 30
    : maxCompChars <= 20
      ? 50
      : maxCompChars <= 38
        ? 42
        : 36;
  const compPillFontSize = isLandscape ? 25 : 28;

  const timeSec = frame / Math.max(1, fps);
  const floatA = Math.sin(timeSec * 2.0) * 5 * enterA;
  const floatB = Math.cos(timeSec * 2.0) * 5 * enterB;

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor={theme.spotlightPrimary}
          spotlightY="44%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={isLandscape ? 160 : 280}
            height={isLandscape ? 700 : 860}
            rotate="-1.8deg"
            opacity={0.09}
            accentColor={theme.gold}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: isLandscape ? "space-between" : "center",
            paddingTop: isLandscape ? 12 : 76,
            paddingBottom: isLandscape ? 58 : 16,
            gap: isLandscape ? 18 : 16,
          }}
        >
          {/* Split-Screen Contrasting Halves */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              position: "relative",
              width: "100%",
              flex: 1,
              minHeight: 0,
              maxHeight: isLandscape ? undefined : 960,
              display: "flex",
              flexDirection: isLandscape ? "row" : "column",
              alignItems: "stretch",
              justifyContent: "center",
              gap: isLandscape ? 24 : 22,
            }}
          >
            {/* Side A: Dynamic Positive (Gold ✓) vs Negative (Crimson ✕) Contrast */}
            <div
              style={{
                flex: 1,
                position: "relative",
                backgroundColor: sideAIsPositive ? "rgba(15, 14, 13, 0.94)" : "rgba(18, 17, 15, 0.94)",
                ...(sideAIsPositive
                  ? {
                      backgroundImage: [
                        "radial-gradient(circle at 20% 20%, rgba(212, 175, 55, 0.14) 0%, rgba(15, 14, 13, 0) 62%)",
                        "repeating-linear-gradient(0deg, rgba(243,239,230,0.035) 0px, rgba(243,239,230,0.035) 1px, transparent 1px, transparent 36px)",
                      ].join(", "),
                    }
                  : {}),
                border: `2.5px solid ${sideAIsPositive ? theme.gold : theme.crimson}`,
                borderRadius: 12,
                padding: isLandscape ? "28px 30px" : "24px 26px",
                boxShadow: sideAIsPositive
                  ? "0 22px 48px rgba(0,0,0,0.82), 0 0 28px rgba(212, 175, 55, 0.18)"
                  : "0 22px 48px rgba(0,0,0,0.72)",
                display: "flex",
                flexDirection: isLandscape ? "column" : "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 20,
                opacity: enterA,
                translate: isLandscape
                  ? `${((1 - enterA) * 50).toFixed(1)}px 0px`
                  : `0px ${((1 - enterA) * -32).toFixed(1)}px`,
              }}
            >
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: isLandscape ? "center" : "flex-start",
                  justifyContent: "center",
                  textAlign: isLandscape ? "center" : "right",
                  gap: 14,
                }}
              >
                <span
                  style={{
                    padding: "7px 20px",
                    borderRadius: 6,
                    backgroundColor: sideAIsPositive ? "rgba(212, 175, 55, 0.18)" : theme.crimson,
                    ...(sideAIsPositive ? { border: `1.5px solid ${theme.gold}` } : {}),
                    color: sideAIsPositive ? theme.gold : theme.parchment,
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: compPillFontSize,
                    fontWeight: 700,
                  }}
                >
                  {sideAIsPositive
                    ? `✓ ${stripComparisonMarkerSymbols(sideALabel)}`
                    : `✕ ${stripComparisonMarkerSymbols(sideALabel)}`}
                </span>
                {sideAText ? (
                  <div
                    style={{
                      position: "relative",
                      display: "inline-block",
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: compBodyFontSize,
                      fontWeight: 700,
                      color: theme.parchment,
                      lineHeight: 1.42,
                      whiteSpace: "normal",
                      overflowWrap: "break-word",
                      ...(sideAIsPositive ? { paddingBottom: 10 } : {}),
                    }}
                  >
                    {sideAText}
                    {sideAIsPositive ? (
                      <InkUnderline
                        triggerSeconds={0.58}
                        color={theme.gold}
                        variant="single"
                        style={{ position: "absolute", left: 0, bottom: -4, height: 14 }}
                      />
                    ) : (
                      <InkStrike triggerSeconds={0.48} strokeWidth={5.5} />
                    )}
                  </div>
                ) : null}
              </div>

              {sideAText || sideASrc ? (
                <div
                  style={{
                    translate: `0px ${floatA.toFixed(1)}px`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <PaperCutout
                    src={sideASrc}
                    alt={sideAText || sideALabel}
                    motif={sideAMotif}
                    sceneDurationFrames={sceneDurationFrames}
                    showTape={false}
                    delayFrames={0}
                    rotation={-2}
                    maxWidth={isLandscape ? 310 : 275}
                    maxHeight={isLandscape ? 290 : 270}
                    shadowDepth="medium"
                  />
                </div>
              ) : null}
            </div>

            {/* Central Contrasting Badge */}
            <div
              dir={isLandscape || containsArabicScript(`${sideAText} ${sideBText}`) ? "rtl" : "ltr"}
              style={{
                position: "absolute",
                left: "50%",
                top: "50%",
                transform: `translate(-50%, -50%) scale(${vsPop.toFixed(3)})`,
                width: isLandscape || containsArabicScript(`${sideAText} ${sideBText}`) ? 78 : 68,
                height: isLandscape || containsArabicScript(`${sideAText} ${sideBText}`) ? 78 : 68,
                borderRadius: "50%",
                backgroundColor: theme.obsidian,
                border: `3px solid ${theme.gold}`,
                boxShadow: "0 10px 26px rgba(0,0,0,0.85)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape || containsArabicScript(`${sideAText} ${sideBText}`) ? 19 : 23,
                fontWeight: 800,
                color: theme.gold,
                zIndex: 35,
                opacity: vsPop,
              }}
            >
              {isLandscape || containsArabicScript(`${sideAText} ${sideBText}`) ? "مقابل" : "VS"}
            </div>

            {/* Side B: Dynamic Positive (Gold ✓) vs Negative (Crimson ✕) Contrast */}
            <div
              style={{
                flex: 1,
                position: "relative",
                backgroundColor: sideBIsPositive ? "rgba(15, 14, 13, 0.94)" : "rgba(18, 17, 15, 0.94)",
                ...(sideBIsPositive
                  ? {
                      backgroundImage: [
                        "radial-gradient(circle at 20% 20%, rgba(212, 175, 55, 0.14) 0%, rgba(15, 14, 13, 0) 62%)",
                        "repeating-linear-gradient(0deg, rgba(243,239,230,0.035) 0px, rgba(243,239,230,0.035) 1px, transparent 1px, transparent 36px)",
                      ].join(", "),
                    }
                  : {}),
                border: `2.5px solid ${sideBIsPositive ? theme.gold : theme.crimson}`,
                borderRadius: 12,
                padding: isLandscape ? "28px 30px" : "24px 26px",
                boxShadow: sideBIsPositive
                  ? `0 22px 48px rgba(0,0,0,0.82), 0 0 28px rgba(212, 175, 55, 0.18)`
                  : "0 22px 48px rgba(0,0,0,0.72)",
                display: "flex",
                flexDirection: isLandscape ? "column" : "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 20,
                opacity: enterB,
                transform: `translate3d(${isLandscape ? ((1 - enterB) * -50).toFixed(1) : "0"}px, ${isLandscape ? "0" : ((1 - enterB) * 32).toFixed(1)}px, 0px) scale(${microPulse.scale.toFixed(4)})`,
              }}
            >
              <KraftPaperTape
                width={116}
                height={30}
                rotate={-7}
                delayFrames={stdDelayB}
                style={{ top: -15, right: 24 }}
              />

              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: isLandscape ? "center" : "flex-start",
                  justifyContent: "center",
                  textAlign: isLandscape ? "center" : "right",
                  gap: 14,
                }}
              >
                <span
                  style={{
                    padding: "7px 20px",
                    borderRadius: 6,
                    backgroundColor: sideBIsPositive ? "rgba(212, 175, 55, 0.18)" : theme.crimson,
                    ...(sideBIsPositive ? { border: `1.5px solid ${theme.gold}` } : {}),
                    color: sideBIsPositive ? theme.gold : theme.parchment,
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: compPillFontSize,
                    fontWeight: 700,
                  }}
                >
                  {sideBIsPositive
                    ? `✓ ${stripComparisonMarkerSymbols(sideBLabel)}`
                    : `✕ ${stripComparisonMarkerSymbols(sideBLabel)}`}
                </span>
                {sideBText ? (
                  <div
                    style={{
                      position: "relative",
                      display: "inline-block",
                      fontFamily: ARABIC_FONT_FAMILIES.display,
                      fontSize: compBodyFontSize,
                      fontWeight: 700,
                      color: theme.parchment,
                      lineHeight: 1.42,
                      whiteSpace: "normal",
                      overflowWrap: "break-word",
                      ...(sideBIsPositive ? { paddingBottom: 10 } : {}),
                    }}
                  >
                    {sideBText}
                    {sideBIsPositive ? (
                      <InkUnderline
                        triggerSeconds={0.58}
                        color={theme.gold}
                        variant="single"
                        style={{ position: "absolute", left: 0, bottom: -4, height: 14 }}
                      />
                    ) : (
                      <InkStrike triggerSeconds={0.48} strokeWidth={5.5} />
                    )}
                  </div>
                ) : null}
              </div>

              {sideBText || sideBSrc ? (
                <div
                  style={{
                    translate: `0px ${floatB.toFixed(1)}px`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <PaperCutout
                    src={sideBSrc}
                    alt={sideBText || sideBLabel}
                    motif={sideBMotif}
                    sceneDurationFrames={sceneDurationFrames}
                    showTape={false}
                    delayFrames={stdDelayB}
                    rotation={2}
                    maxWidth={isLandscape ? 310 : 275}
                    maxHeight={isLandscape ? 290 : 270}
                    shadowDepth="medium"
                  />
                </div>
              ) : null}
            </div>
          </div>

          {/* Captions */}
          {!suppressInSceneCaptions ? (
            isLandscape ? (
              <div
                style={{
                  width: "100%",
                  padding: "12px 24px",
                  borderRadius: 8,
                  backgroundColor: "rgba(10, 10, 10, 0.78)",
                  borderRight: `4px solid ${theme.gold}`,
                }}
              >
                <LiveWordHighlighter
                  displayText={scene.displayText}
                  sceneWords={sceneWords}
                  wordTimings={scene.word_timings}
                  sceneId={scene.id}
                  sceneStartFrame={sceneStartFrame}
                  sceneDurationFrames={sceneDurationFrames}
                  highlightWords={scene.highlightWords}
                  fontRole="body"
                  fontSize={44}
                  maxWidth={1640}
                  surface="dark"
                />
              </div>
            ) : (
              <WordPopCaptionStage
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={54}
              />
            )
          ) : null}
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Template 2: `stat_timeline` (Animated Counter / Historical Year)
 * Animates an oversized bold numeral metric or year (e.g., 1513 or 75%)
 * with kinetic count-up + contextual Documentary Cutout + optional timeline ticks.
 */
export const StatTimelineScene: React.FC<BehavioralTemplateProps> = ({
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
  const theme = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 2);

  const stat = scene.statData;
  const ka = scene.kineticAccent;
  const unitLabel = stripDiacritics(
    stat?.unitLabel || stat?.subtitle || ka?.label || scene.secondaryText || scene.hookHeadline || "",
  );
  const ticks =
    stat?.timelineTicks && stat.timelineTicks.length > 0
      ? stat.timelineTicks
      : ka?.ticks;
  const tickNumbers = extractAllNumbers((ticks || []).join(" "));
  const explicitFrom = parseFiniteNumeric(stat?.from) ?? parseFiniteNumeric(ka?.from);
  const rawExplicitTarget =
    parseFiniteNumeric(stat?.value) ??
    parseFiniteNumeric(stat?.to) ??
    parseFiniteNumeric(stat?.target) ??
    parseFiniteNumeric(ka?.to);
  const contextualNumbers = extractAllNumbers(
    `${unitLabel} ${scene.secondaryText || ""} ${scene.hookHeadline || ""} ${scene.displayText || ""}`,
  );
  const yearFallbackTarget =
    tickNumbers.length > 0
      ? tickNumbers[tickNumbers.length - 1]
      : contextualNumbers.find((n) => n >= 1000) ?? contextualNumbers[contextualNumbers.length - 1] ?? null;
  const looksCorruptCountdown =
    rawExplicitTarget !== null &&
    explicitFrom !== null &&
    explicitFrom >= 1000 &&
    rawExplicitTarget < 100 &&
    tickNumbers.some((n) => n >= 1000);
  const targetVal =
    (looksCorruptCountdown ? yearFallbackTarget : rawExplicitTarget) ??
    yearFallbackTarget ??
    extractFirstNumber(scene.displayText) ??
    75;
  const startVal =
    explicitFrom ??
    (tickNumbers.length >= 2 && tickNumbers[0] < targetVal
      ? tickNumbers[0]
      : targetVal >= 1000
        ? Math.max(0, targetVal - 80)
        : 0);
  const prefix = stat?.prefix ?? ka?.prefix ?? "";
  const isYearTarget = Boolean(stat?.isYear || (targetVal >= 1000 && targetVal <= 2150 && /سنة|عام/.test(unitLabel)));
  const suffix = stat?.suffix ?? ka?.suffix ?? (targetVal <= 100 && !isYearTarget ? "%" : "");

  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 155, mass: 0.85 },
  });

  const rollStart = Math.max(2, Math.round(0.13 * fps));
  const rollFrames = Math.max(Math.round(0.72 * fps), Math.min(Math.round(sceneDurationFrames * 0.55), Math.round(1.9 * fps)));
  const rollProgress = interpolate(frame, [rollStart, rollStart + rollFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const currentNum = Math.round(startVal + (targetVal - startVal) * rollProgress);
  const settleScale =
    rollProgress >= 0.96
      ? 1 + Math.sin(Math.min(Math.PI, ((frame - (rollStart + rollFrames)) / Math.max(1, fps)) * 10.5)) * 0.045
      : 1;

  const lineStart = Math.max(6, Math.round(0.32 * fps));
  const lineProgress = interpolate(
    frame,
    [lineStart, Math.max(lineStart + Math.round(0.8 * fps), Math.round(sceneDurationFrames * 0.72))],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.quad) },
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor={theme.spotlightSecondary}
          spotlightY="38%"
          gridOpacity={0.08}
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={isLandscape ? 140 : 250}
            height={isLandscape ? 720 : 830}
            rotate="2.1deg"
            opacity={0.1}
            accentColor={theme.crimson}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: isLandscape ? "flex-start" : "center",
            paddingTop: isLandscape ? 18 : 112,
            paddingBottom: isLandscape ? 60 : 16,
          }}
        >
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              flex: 1,
              minHeight: 0,
              maxHeight: isLandscape ? undefined : 980,
              display: "flex",
              flexDirection: isLandscape ? "row" : "column",
              alignItems: "center",
              justifyContent: "center",
              gap: isLandscape ? 48 : 22,
            }}
          >
            {/* Stat / Year Counter Card */}
            <div
              style={{
                flex: isLandscape ? 1 : undefined,
                width: isLandscape ? undefined : "100%",
                padding: isLandscape ? "36px 42px" : "28px 32px",
                backgroundColor: "rgba(15, 15, 14, 0.92)",
                border: `2.5px solid ${theme.gold}`,
                borderRight: `10px solid ${theme.crimson}`,
                borderRadius: 10,
                boxShadow: `0 26px 56px rgba(0,0,0,0.82), 10px 10px 0px ${theme.crimson}`,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 18,
                opacity: enter,
                translate: `0px ${((1 - enter) * 24).toFixed(1)}px`,
              }}
            >
              {(() => {
                const formattedCurrentNum = formatCounterStatNumber(
                  currentNum,
                  startVal,
                  targetVal,
                  unitLabel,
                  prefix,
                );
                const rawStatStr = formatRtlStatText(
                  `${prefix}${formattedCurrentNum}${suffix}`,
                  "rtl",
                );
                const hasArabicStat = containsArabicScript(rawStatStr);
                const segments = hasArabicStat
                  ? tokenizeBidiStatSegments(rawStatStr)
                  : null;
                return (
                  <div
                    dir={hasArabicStat ? "rtl" : "ltr"}
                    style={{
                      position: "relative",
                      display: "inline-block",
                      padding: "14px 42px",
                      overflow: "visible",
                      fontFamily: ARABIC_FONT_FAMILIES.body,
                      fontSize: isLandscape
                        ? hasArabicStat
                          ? 82
                          : rawStatStr.length > 8
                            ? 96
                            : 124
                        : hasArabicStat
                          ? 76
                          : rawStatStr.length > 8
                            ? 86
                            : 112,
                      fontWeight: 700,
                      color: theme.gold,
                      lineHeight: hasArabicStat ? 1.18 : 1.04,
                      fontVariantNumeric: "tabular-nums",
                      unicodeBidi: "isolate",
                      textShadow: `0 8px 28px ${theme.activeWordGlow}`,
                      transform: `scale(${(settleScale * microPulse.scale).toFixed(4)})`,
                    }}
                  >
                    {segments
                      ? segments.map((seg, sIdx) =>
                          seg.isNumericLtr ? (
                            <span
                              key={`snum-${sIdx}`}
                              dir="ltr"
                              style={{ unicodeBidi: "isolate", display: "inline-block" }}
                            >
                              {seg.text}
                            </span>
                          ) : (
                            <React.Fragment key={`stxt-${sIdx}`}>{seg.text}</React.Fragment>
                          ),
                        )
                      : rawStatStr}
                    <InkCircle triggerSeconds={0.78} strokeWidth={5.2} color={theme.crimson} />
                  </div>
                );
              })()}

              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: isLandscape ? 38 : 36,
                  fontWeight: 700,
                  color: theme.parchment,
                  textAlign: "center",
                  lineHeight: 1.38,
                }}
              >
                {unitLabel}
              </div>

              {/* Animated Ratio / Comparison Bar & Milestone Graphic (replaces thin 4px hairline) */}
              {ticks && ticks.length > 0 ? (
                <div
                  style={{
                    width: "100%",
                    padding: "16px 18px",
                    borderRadius: 10,
                    backgroundColor: "rgba(255, 255, 255, 0.04)",
                    border: "1px solid rgba(201, 168, 106, 0.34)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 14,
                  }}
                >
                  {ticks.length === 2 ? (
                    (() => {
                      const expectedPct = Math.round(lineProgress * 100);
                      const realityPct = Math.max(8, Math.round(rollProgress * 100));
                      return (
                        <>
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <span style={{ fontFamily: ARABIC_FONT_FAMILIES.body, fontSize: 23, fontWeight: 700, color: "#F5E6C4" }}>
                                {stripDiacritics(ticks[0])}
                              </span>
                              <span dir="ltr" style={{ fontFamily: ARABIC_FONT_FAMILIES.body, fontSize: 20, fontWeight: 700, color: theme.gold }}>
                                {expectedPct}%
                              </span>
                            </div>
                            <div style={{ position: "relative", height: 18, borderRadius: 9, backgroundColor: "rgba(255,255,255,0.10)", border: "1px solid rgba(201,168,106,0.32)", overflow: "hidden" }}>
                              <div
                                style={{
                                  width: `${Math.max(6, expectedPct).toFixed(1)}%`,
                                  height: "100%",
                                  background: `linear-gradient(90deg, rgba(201,168,106,0.62) 0%, ${theme.gold} 100%)`,
                                  borderRadius: 9,
                                  marginLeft: "auto",
                                }}
                              />
                            </div>
                          </div>
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <span style={{ fontFamily: ARABIC_FONT_FAMILIES.body, fontSize: 24, fontWeight: 800, color: "#F3F0E8" }}>
                                {stripDiacritics(ticks[1])}
                              </span>
                              <span dir="ltr" style={{ fontFamily: ARABIC_FONT_FAMILIES.body, fontSize: 20, fontWeight: 800, color: theme.crimson }}>
                                {realityPct}%
                              </span>
                            </div>
                            <div style={{ position: "relative", height: 20, borderRadius: 10, backgroundColor: "rgba(255,255,255,0.10)", border: "1px solid rgba(224,79,51,0.42)", overflow: "hidden" }}>
                              <div
                                style={{
                                  width: `${Math.max(6, realityPct).toFixed(1)}%`,
                                  height: "100%",
                                  background: `linear-gradient(90deg, ${theme.gold} 0%, ${theme.crimson} 100%)`,
                                  borderRadius: 10,
                                  marginLeft: "auto",
                                  boxShadow: "0 0 14px rgba(224,79,51,0.45)",
                                }}
                              />
                            </div>
                          </div>
                        </>
                      );
                    })()
                  ) : (
                    <>
                      <div
                        style={{
                          position: "relative",
                          height: 18,
                          backgroundColor: "rgba(255,255,255,0.12)",
                          border: "1px solid rgba(201,168,106,0.34)",
                          borderRadius: 99,
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            width: `${(lineProgress * 100).toFixed(1)}%`,
                            height: "100%",
                            background: `linear-gradient(90deg, ${theme.gold}, ${theme.crimson})`,
                            borderRadius: 99,
                            marginLeft: "auto",
                          }}
                        />
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                        {ticks.map((tk, i) => {
                          const threshold = ticks.length > 1 ? i / (ticks.length - 1) : 0;
                          const active = lineProgress >= threshold - 0.04;
                          return (
                            <span
                              key={i}
                              style={{
                                padding: "5px 12px",
                                borderRadius: 6,
                                backgroundColor: active ? "rgba(201,168,106,0.16)" : "rgba(255,255,255,0.04)",
                                border: `1px solid ${active ? "rgba(201,168,106,0.45)" : "rgba(255,255,255,0.10)"}`,
                                fontFamily: ARABIC_FONT_FAMILIES.body,
                                fontSize: 23,
                                fontWeight: active ? 800 : 600,
                                color: active ? "#F5E6C4" : theme.muted,
                              }}
                            >
                              {stripDiacritics(tk)}
                            </span>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div
                  style={{
                    width: "88%",
                    height: 16,
                    backgroundColor: "rgba(255,255,255,0.12)",
                    border: "1px solid rgba(201,168,106,0.34)",
                    borderRadius: 99,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${(rollProgress * 100).toFixed(1)}%`,
                      height: "100%",
                      background: `linear-gradient(90deg, ${theme.gold}, ${theme.crimson})`,
                      borderRadius: 99,
                    }}
                  />
                </div>
              )}
            </div>

            {/* Contextual Cutout */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <PaperCutout
                src={resolvedAssets.heroCutout}
                motif={resolvedAssets.heroMotif || "hourglass"}
                sceneDurationFrames={sceneDurationFrames}
                delayFrames={3}
                rotation={-2}
                maxWidth={isLandscape ? 430 : 350}
                maxHeight={isLandscape ? 430 : 290}
                bottomFeather={resolvedAssets.heroBottomFeather}
                shadowDepth="high"
              />
            </div>
          </div>

          {!suppressInSceneCaptions ? (
            isLandscape ? (
              <div
                style={{
                  width: "100%",
                  padding: "14px 24px",
                  borderRadius: 8,
                  backgroundColor: "rgba(10, 10, 10, 0.78)",
                  borderRight: `4px solid ${theme.gold}`,
                }}
              >
                <LiveWordHighlighter
                  displayText={scene.displayText}
                  sceneWords={sceneWords}
                  wordTimings={scene.word_timings}
                  sceneId={scene.id}
                  sceneStartFrame={sceneStartFrame}
                  sceneDurationFrames={sceneDurationFrames}
                  highlightWords={scene.highlightWords}
                  fontRole="body"
                  fontSize={44}
                  maxWidth={1640}
                  surface="dark"
                />
              </div>
            ) : (
              <WordPopCaptionStage
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={54}
              />
            )
          ) : null}
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Template 3: `peak_quote` (Peak-End Full-Screen Spotlight Quote)
 * Darkens the backdrop with dramatic pulsing spotlight vignette and animates one pivotal sentence
 * in oversized bold Arabic typography with highlighted keywords.
 */
export const PeakQuoteScene: React.FC<BehavioralTemplateProps> = ({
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
  const theme = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 3);

  const enter = spring({
    frame,
    fps,
    config: { damping: 15, stiffness: 145, mass: 0.9 },
  });
  const timeSec = frame / Math.max(1, fps);
  const vignettePulse = 0.28 + Math.sin(timeSec * 2.2) * 0.06 + microPulse.spotlightBoost;
  const subtleZoom =
    interpolate(frame, [0, Math.max(Math.round(0.8 * fps), sceneDurationFrames)], [0.96, 1.03], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }) * microPulse.scale;

  const quoteSource = stripDiacritics(scene.quoteText || scene.displayText);
  const displayClean = stripDiacritics(scene.displayText);
  const quoteMatchesDisplay =
    normalizeArabicToken(quoteSource) === normalizeArabicToken(displayClean) || !scene.quoteText;

  const highlightSet = useMemo(() => {
    const kws = [...(scene.highlightWords || []), ...(scene.highlightPhrase ? scene.highlightPhrase.split(/\s+/) : [])];
    return new Set(kws.map(normalizeArabicToken).filter(Boolean));
  }, [scene.highlightWords, scene.highlightPhrase]);

  const quoteWords = useMemo(() => quoteSource.split(/\s+/).filter(Boolean), [quoteSource]);
  const liveWordTimings = useMemo(
    () =>
      resolveSceneWordTimings(
        sceneWords,
        scene.word_timings,
        scene.id,
        sceneStartFrame,
        fps,
      ),
    [sceneWords, scene.word_timings, scene.id, sceneStartFrame, fps],
  );
  const globalFrame = sceneStartFrame + frame;
  const quoteFontSize =
    quoteWords.length > 14
      ? isLandscape
        ? 78
        : 80
      : isLandscape
        ? 92
        : 98;

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={4}
      background={
        <AbsoluteFill style={{ backgroundColor: theme.obsidian }}>
          {resolvedAssets.heroCutout || resolvedAssets.backdrop ? (
            <PaperCutout
              src={resolvedAssets.backdrop || resolvedAssets.heroCutout}
              sceneDurationFrames={sceneDurationFrames}
              showTape={false}
              shadowDepth="low"
              style={{ width: "100%", height: "100%", opacity: 0.22 }}
              imgStyle={{
                objectFit: "cover",
                objectPosition: (() => {
                  const fp = scene.visual_payload?.focalPoint || scene.focalPoint || scene.focal_point;
                  if (
                    fp &&
                    typeof fp.x === "number" &&
                    Number.isFinite(fp.x) &&
                    typeof fp.y === "number" &&
                    Number.isFinite(fp.y)
                  ) {
                    const cx = Math.min(90, Math.max(10, Math.round(fp.x)));
                    const cy = Math.min(90, Math.max(10, Math.round(fp.y)));
                    return `${cx}% ${cy}%`;
                  }
                  return "50% 18%";
                })(),
                filter: "grayscale(1) contrast(1.25)",
              }}
            />
          ) : null}
          {/* Faint Archival Paper/Grain Texture Overlay */}
          <AbsoluteFill
            style={{
              backgroundImage: PAPER_GRAIN_PNG_DATA_URI,
              backgroundRepeat: "repeat",
              backgroundSize: "196px 196px",
              opacity: 0.14,
              mixBlendMode: "overlay",
              pointerEvents: "none",
            }}
          />
          {/* Rich Spotlight Vignette + Subtle Crimson/Gold Radial Depth */}
          <AbsoluteFill
            style={{
              background: [
                `radial-gradient(circle at 50% 44%, ${theme.spotlightPrimary.replace(/[\d.]+\)$/, `${vignettePulse.toFixed(2)})`)} 0%, rgba(12,11,10,0.82) 56%, rgba(4,4,4,0.97) 100%)`,
                "radial-gradient(circle at 50% 42%, rgba(201,154,46,0.10) 0%, transparent 52%)",
              ].join(", "),
            }}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "center",
            paddingTop: isLandscape ? 32 : 76,
            paddingBottom: isLandscape ? 64 : 16,
          }}
        >
          <div
            dir="rtl"
            lang="ar"
            style={{
              maxWidth: isLandscape ? "88%" : "88%",
              width: "100%",
              padding: isLandscape ? "44px 48px" : "36px 24px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              gap: 28,
              scale: `${subtleZoom.toFixed(4)}`,
              opacity: Math.min(1, enter * 1.45),
              translate: `0px ${((1 - enter) * 24).toFixed(1)}px`,
            }}
          >
            {/* Ornamental Eyebrow */}
            <div style={{ display: "inline-flex", alignItems: "center", gap: 14 }}>
              <span style={{ width: 56, height: 2.5, backgroundColor: theme.gold, opacity: 0.85 }} />
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 25 : 27,
                  fontWeight: 800,
                  color: theme.gold,
                }}
              >
                {stripDiacritics(scene.stampText || scene.dossierTag || "لحظة الحقيقة")}
              </span>
              <span style={{ width: 56, height: 2.5, backgroundColor: theme.gold, opacity: 0.85 }} />
            </div>

            {/* Oversized Commanding Arabic Peak Quote (1.5x–1.7x scale, tight lineHeight 1.30, crimson/gold glow on punchline) */}
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: quoteFontSize,
                fontWeight: 700,
                lineHeight: 1.3,
                color: theme.parchment,
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "center",
                gap: "12px 20px",
                textShadow: "0 10px 36px rgba(0,0,0,0.95)",
              }}
            >
              {quoteWords.map((w, idx) => {
                const timingHit = quoteMatchesDisplay ? liveWordTimings[idx] : undefined;
                const isActiveSpoken = Boolean(
                  timingHit && globalFrame >= timingHit.startFrame && globalFrame < timingHit.endFrame,
                );
                const wordDelay = timingHit
                  ? Math.max(0, timingHit.startFrame - sceneStartFrame)
                  : Math.round(idx * Math.max(1.5, (sceneDurationFrames * 0.35) / Math.max(1, quoteWords.length)));
                const wordSpring = spring({
                  frame: Math.max(0, frame - wordDelay),
                  fps,
                  config: { damping: 14, stiffness: 205 },
                });
                const norm = normalizeArabicToken(w);
                const isExplicitKw = highlightSet.has(norm);
                const isPunchTail =
                  highlightSet.size === 0 && quoteWords.length >= 4 && idx >= quoteWords.length - 2;
                const isAccented = isExplicitKw || isPunchTail || isActiveSpoken;

                return (
                  <span
                    key={idx}
                    style={{
                      position: "relative",
                      display: "inline-block",
                      color: isActiveSpoken
                        ? "#FFFFFF"
                        : isExplicitKw || isPunchTail
                          ? theme.activeWordDark
                          : theme.parchment,
                      paddingBottom: isExplicitKw || isPunchTail ? 10 : 0,
                      textShadow: isAccented
                        ? `0 0 26px ${theme.crimson}88, 0 8px 28px rgba(0,0,0,0.95)`
                        : "0 10px 34px rgba(0,0,0,0.95)",
                      opacity: quoteMatchesDisplay ? Math.max(0.28, wordSpring) : wordSpring,
                      transform: `scale(${(0.94 + wordSpring * (isActiveSpoken ? 0.12 : isAccented ? 0.09 : 0.06)).toFixed(3)})`,
                    }}
                  >
                    {w}
                    {isExplicitKw || isPunchTail ? (
                      <InkUnderline
                        triggerFrame={wordDelay + Math.round(0.08 * fps)}
                        color={theme.crimson}
                        variant="single"
                        strokeWidth={5}
                        style={{ position: "absolute", left: 0, bottom: -4, height: 14 }}
                      />
                    ) : null}
                  </span>
                );
              })}
            </div>

            {scene.authorName ? (
              <div
                style={{
                  padding: "8px 26px",
                  borderRadius: 999,
                  backgroundColor: "rgba(255,255,255,0.06)",
                  border: `1.5px solid ${theme.gold}`,
                  fontFamily: ARABIC_FONT_FAMILIES.accent,
                  fontSize: isLandscape ? 30 : 32,
                  fontWeight: 700,
                  color: theme.gold,
                }}
              >
                — {stripDiacritics(scene.authorName)}
              </div>
            ) : null}
          </div>

          {!suppressInSceneCaptions && !quoteMatchesDisplay ? (
            isLandscape ? (
              <div
                style={{
                  position: "absolute",
                  bottom: 20,
                  left: 40,
                  right: 40,
                  padding: "12px 24px",
                  borderRadius: 8,
                  backgroundColor: "rgba(10, 10, 10, 0.8)",
                  borderRight: `4px solid ${theme.gold}`,
                }}
              >
                <LiveWordHighlighter
                  displayText={scene.displayText}
                  sceneWords={sceneWords}
                  wordTimings={scene.word_timings}
                  sceneId={scene.id}
                  sceneStartFrame={sceneStartFrame}
                  sceneDurationFrames={sceneDurationFrames}
                  highlightWords={scene.highlightWords}
                  fontRole="body"
                  fontSize={42}
                  maxWidth={1500}
                  surface="dark"
                />
              </div>
            ) : (
            <WordPopCaptionStage
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={52}
              />
            )
          ) : null}
        </SafeZoneBox>
      }
    />
  );
};

/**
 * Template 4 (`pause_dossier` Pause-Bait Classified Sheet):
 * Engineered to trigger Pause & Rewind behavior: renders 4-5 rapid numbered Arabic micro-clues
 * + a high-contrast crimson handwritten margin note while narration reads only 1-2 aloud.
 */
export const PauseDossierScene: React.FC<BehavioralTemplateProps> = ({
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
  const theme = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 4);
  const timeSec = frame / Math.max(1, fps);
  const tiltX = 2.4 + Math.sin(timeSec * 0.65) * 1.3;
  const tiltY = -2.1 + Math.cos(timeSec * 0.52) * 1.5;

  const cardEnter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 195, mass: 0.78 },
  });

  const stampFrame = Math.max(0, frame - Math.round(0.12 * fps));
  const stampPop = spring({
    frame: stampFrame,
    fps,
    config: { damping: 11, stiffness: 260, mass: 0.65 },
  });

  const narrationClauses = stripDiacritics(scene.displayText || "")
    .split(/[،؛.!؟\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.split(/\s+/).length >= 2);
  const fallbackDossierClues = [
    stripDiacritics(scene.hookHeadline || ""),
    ...narrationClauses,
    stripDiacritics(scene.secondaryText || ""),
  ].filter(Boolean);
  const rawItems =
    scene.dossier_items && scene.dossier_items.length > 0
      ? scene.dossier_items
      : scene.steps && scene.steps.length > 0
        ? scene.steps
        : fallbackDossierClues;
  const rawHookTitle = normalizeArabicDisplayCopy(
    stripDiacritics(scene.hookHeadline || scene.secondaryText || "")
      .replace(/(?:—|-)?\s*أوقف\s+الشاشة(?:\s+للقراءة)?/g, "")
      .trim(),
  );
  const dedupedRawItems = filterDuplicateListItems(
    rawItems.map((it) => normalizeArabicDisplayCopy(stripDiacritics(it))),
    rawHookTitle,
    scene.hookHeadline,
    scene.secondaryText,
    scene.bookTitle,
  );
  const clues = (
    dedupedRawItems.length > 0
      ? dedupedRawItems
      : filterDuplicateListItems(
          fallbackDossierClues.map((it) => normalizeArabicDisplayCopy(stripDiacritics(it))),
          rawHookTitle,
          scene.hookHeadline,
          scene.secondaryText,
        )
  ).slice(0, 4);
  const sheetTitle =
    rawHookTitle ||
    clues[0] ||
    normalizeArabicDisplayCopy(stripDiacritics(scene.bookTitle || scene.displayText || ""));
  const rawStamp = stripDiacritics(scene.stampText || scene.dossierTag || "")
    .replace(/(?:—|-)?\s*إيقاف\s+مؤقت/g, "")
    .trim();
  const stampLabel = rawStamp || stripDiacritics(scene.bookTitle || scene.hookHeadline || "");
  const marginNote = normalizeArabicDisplayCopy(
    stripDiacritics(scene.margin_note || scene.fieldNoteAction || scene.secondaryText || clues[clues.length - 1] || ""),
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      sceneDurationFrames={sceneDurationFrames}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.2 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          spotlightColor={theme.spotlightPrimary}
          spotlightY="38%"
          gridOpacity={0.055}
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={isLandscape ? 110 : 230}
            height={isLandscape ? 780 : 1040}
            rotate="-1.2deg"
            opacity={0.08}
            accentColor={theme.crimson}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: isLandscape ? "space-between" : "center",
            paddingTop: isLandscape ? 18 : 76,
            paddingBottom: isLandscape ? 58 : 16,
            gap: isLandscape ? 16 : 10,
          }}
        >
          {/* 3D Tilted Classified Dark Obsidian Dossier Sheet */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              position: "relative",
              width: "100%",
              maxWidth: isLandscape ? 1420 : 920,
              backgroundColor: "rgba(15, 14, 13, 0.96)",
              backgroundImage: [
                "radial-gradient(circle at 84% 12%, rgba(220, 38, 38, 0.16) 0%, rgba(15, 14, 13, 0) 48%)",
                "repeating-linear-gradient(0deg, rgba(243,239,230,0.032) 0px, rgba(243,239,230,0.032) 1px, transparent 1px, transparent 34px)",
              ].join(", "),
              border: `1.5px solid rgba(212, 175, 55, 0.42)`,
              borderRight: `10px solid ${theme.crimson}`,
              borderRadius: 12,
              padding: isLandscape ? "24px 30px" : "18px 22px 22px",
              boxShadow: `0 30px 72px rgba(0,0,0,0.88), 0 0 36px rgba(220, 38, 38, 0.16)`,
              display: "flex",
              flexDirection: "column",
              gap: isLandscape ? 12 : 10,
              opacity: Math.min(1, cardEnter * 1.4),
              transform: `perspective(1200px) rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg) translate3d(0px, ${((1 - cardEnter) * 28).toFixed(1)}px, 0px) scale(${microPulse.scale.toFixed(4)})`,
            }}
          >
            <KraftPaperTape
              width={126}
              height={32}
              rotate={-12}
              delayFrames={Math.round(0.05 * fps)}
              style={{ top: -15, right: 26 }}
            />

            {/* Header Row: Title + Red Classified Stamp */}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                borderBottom: `1.5px solid rgba(212, 175, 55, 0.25)`,
                paddingBottom: 12,
              }}
            >
              <div
                style={{
                  position: "relative",
                  display: "inline-block",
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: isLandscape ? 36 : 38,
                  fontWeight: 800,
                  color: theme.parchment,
                  lineHeight: 1.28,
                  paddingBottom: 6,
                }}
              >
                {sheetTitle}
                <InkUnderline
                  triggerSeconds={0.28}
                  color={theme.gold}
                  variant="single"
                  style={{ position: "absolute", left: 0, bottom: -4, height: 12 }}
                />
              </div>

              <div
                style={{
                  padding: "6px 14px",
                  borderRadius: 4,
                  border: `2.5px solid ${theme.crimson}`,
                  color: "#FCA5A5",
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 20 : 21,
                  fontWeight: 800,
                  backgroundColor: "rgba(220, 38, 38, 0.16)",
                  transform: `rotate(-4deg) scale(${(1.38 - stampPop * 0.38).toFixed(3)})`,
                  opacity: stampPop,
                  flexShrink: 0,
                }}
              >
                {stampLabel}
              </div>
            </div>

            {/* 4 Rapid Micro-Clues Grid with Progressive Translucent Highlighter Sweep */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: isLandscape ? "repeat(2, minmax(0, 1fr))" : "1fr",
                gap: isLandscape ? 10 : 8,
              }}
            >
              {clues.map((clue, idx) => {
                const itemDelay = Math.round(idx * Math.max(1.2, fps * 0.045));
                const itemSpring = spring({
                  frame: Math.max(0, frame - itemDelay),
                  fps,
                  config: { damping: 14, stiffness: 280, mass: 0.62 },
                });
                const sweepStart = Math.round((0.12 + idx * 0.19) * sceneDurationFrames);
                const sweepDur = Math.max(8, Math.round(0.45 * fps));
                const hlProgress = interpolate(
                  frame,
                  [sweepStart, sweepStart + sweepDur],
                  [0, 1],
                  { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) },
                );
                const isLastClue = idx === clues.length - 1;
                return (
                  <div
                    key={idx}
                    style={{
                      position: "relative",
                      overflow: "hidden",
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "9px 14px",
                      borderRadius: 8,
                      backgroundColor: isLastClue ? "rgba(220, 38, 38, 0.14)" : "rgba(255, 255, 255, 0.045)",
                      border: `1px solid ${isLastClue ? "rgba(220, 38, 38, 0.35)" : "rgba(212, 175, 55, 0.18)"}`,
                      borderRight: `4px solid ${isLastClue ? theme.crimson : theme.gold}`,
                      opacity: itemSpring,
                      transform: `translate3d(${((1 - itemSpring) * 18).toFixed(1)}px, 0px, 0px)`,
                    }}
                  >
                    {/* Animated progressive translucent crimson/gold highlighter sweep */}
                    <div
                      aria-hidden
                      style={{
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        right: 0,
                        width: `${(hlProgress * 100).toFixed(1)}%`,
                        background: isLastClue
                          ? "linear-gradient(270deg, rgba(220, 38, 38, 0.28) 0%, rgba(212, 175, 55, 0.16) 100%)"
                          : "linear-gradient(270deg, rgba(212, 175, 55, 0.22) 0%, rgba(220, 38, 38, 0.08) 100%)",
                        pointerEvents: "none",
                      }}
                    />
                    <span
                      dir="ltr"
                      style={{
                        position: "relative",
                        zIndex: 2,
                        width: 30,
                        height: 30,
                        borderRadius: "50%",
                        backgroundColor: isLastClue ? theme.crimson : "rgba(212, 175, 55, 0.22)",
                        border: `1px solid ${isLastClue ? "#FCA5A5" : theme.gold}`,
                        color: theme.parchment,
                        fontFamily: ARABIC_FONT_FAMILIES.body,
                        fontSize: 17,
                        fontWeight: 800,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span
                      style={{
                        position: "relative",
                        zIndex: 2,
                        fontFamily: ARABIC_FONT_FAMILIES.body,
                        fontSize: isLandscape ? 23 : 25,
                        fontWeight: 700,
                        color: theme.parchment,
                        lineHeight: 1.35,
                      }}
                    >
                      {clue}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Bold Crimson Stamped Margin Note */}
            {marginNote ? (
              <div
                style={{
                  alignSelf: "flex-end",
                  marginTop: 4,
                  padding: "8px 16px",
                  borderRadius: 6,
                  backgroundColor: theme.crimson,
                  color: "#FFFFFF",
                  fontFamily: ARABIC_FONT_FAMILIES.accent,
                  fontSize: isLandscape ? 28 : 30,
                  fontWeight: 700,
                  lineHeight: 1.32,
                  border: `1px solid rgba(245, 230, 196, 0.35)`,
                  rotate: "-1.5deg",
                  boxShadow: "0 8px 20px rgba(185,28,28,0.42)",
                }}
              >
                ✍️ {marginNote}
              </div>
            ) : null}
          </div>

          {!isLandscape && (resolvedAssets.heroCutout || resolvedAssets.bookCoverPath) ? (
            <div style={{ marginTop: 2, flexShrink: 0 }}>
              {resolvedAssets.bookCoverPath && !resolvedAssets.heroCutout ? (
                <BookCoverFrame
                  bookCoverSrc={resolvedAssets.bookCoverPath}
                  width={130}
                  height={195}
                  delayFrames={Math.round(0.04 * fps)}
                  tiltDeg={-6}
                />
              ) : (
                <PaperCutout
                  src={resolvedAssets.heroCutout}
                  motif={resolvedAssets.heroMotif || "eye"}
                  sceneDurationFrames={sceneDurationFrames}
                  showTape
                  delayFrames={Math.round(0.07 * fps)}
                  rotation={-1.5}
                  maxWidth={220}
                  maxHeight={165}
                  shadowDepth="medium"
                />
              )}
            </div>
          ) : null}

          {!suppressInSceneCaptions ? (
            isLandscape ? (
              <div
                style={{
                  width: "100%",
                  padding: "10px 24px",
                  borderRadius: 8,
                  backgroundColor: "rgba(10, 10, 10, 0.84)",
                  borderRight: `4px solid ${theme.gold}`,
                }}
              >
                <LiveWordHighlighter
                  displayText={scene.displayText}
                  sceneWords={sceneWords}
                  wordTimings={scene.word_timings}
                  sceneId={scene.id}
                  sceneStartFrame={sceneStartFrame}
                  sceneDurationFrames={sceneDurationFrames}
                  highlightWords={scene.highlightWords}
                  fontRole="body"
                  fontSize={40}
                  maxWidth={1500}
                  surface="dark"
                />
              </div>
            ) : (
              <WordPopCaptionStage
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={52}
              />
            )
          ) : null}
        </SafeZoneBox>
      }
    />
  );
};
