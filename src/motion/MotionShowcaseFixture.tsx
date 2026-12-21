import React from "react";
import { AbsoluteFill, Sequence, useVideoConfig } from "remotion";
import { AnimatedScale } from "./AnimatedScale";
import { AtharWatermark } from "./AtharWatermark";
import { CameraRig } from "./CameraRig";
import { CrashCurve } from "./CrashCurve";
import { DivergenceChart } from "./DivergenceChart";
import { FlyingDocuments } from "./FlyingDocuments";
import { FocusCallout } from "./FocusCallout";
import { FlowArrows } from "./FlowArrows";
import { KineticCounter } from "./KineticCounter";
import { KineticQuote } from "./KineticQuote";
import { LivingCanvas } from "./LivingCanvas";
import {
  ATHAR_MOTION_FONTS,
  ATHAR_MOTION_PALETTE,
  renderMotionBidiText,
  type WordTimingsManifest,
} from "./palette";
import { MarkerHighlight } from "./MarkerHighlight";
import { SilenceToRevealIntro } from "./SilenceToRevealIntro";
import { SplitContrast } from "./SplitContrast";

/**
 * Tulip Mania (1634 / 1637) regression fixture matching Prompt 1's exact `word_timings.json` schema.
 */
export const TULIP_MANIA_FIXTURE_MANIFEST: WordTimingsManifest = {
  slug: "tulip-mania-1634-regression",
  duration_sec: 30,
  alignment_mode: "faster_whisper",
  whisper_model: "small",
  music_drop_sec: 2.4,
  music_drop_ms: 2400,
  words: [
    { word: "في", scene_id: "Scene01", start: 0.0, end: 0.25, start_ms: 0, end_ms: 250 },
    { word: "1634", scene_id: "Scene01", start: 0.3, end: 0.9, start_ms: 300, end_ms: 900 },
    { word: "باع", scene_id: "Scene01", start: 0.95, end: 1.25, start_ms: 950, end_ms: 1250 },
    { word: "تاجر", scene_id: "Scene01", start: 1.3, end: 1.6, start_ms: 1300, end_ms: 1600 },
    { word: "منزله", scene_id: "Scene01", start: 1.65, end: 2.0, start_ms: 1650, end_ms: 2000 },
    { word: "لبصلة.", scene_id: "Scene01", start: 2.02, end: 2.4, start_ms: 2020, end_ms: 2400 },
  ],
  scenes: [
    {
      scene_id: "Scene01",
      start_sec: 0,
      end_sec: 30,
      start_ms: 0,
      end_ms: 30000,
      silence_intro: true,
      motion_beats: [
        {
          beat_id: "tm-b1",
          visual_mode: "kinetic_counter",
          trigger_word: "1634",
          trigger_sec: 0.3,
          trigger_ms: 300,
          visual_payload: { from_value: 1620, to_value: 1634, unit: "عام", label: "بداية جنون التوليب" },
        },
        {
          beat_id: "tm-b2",
          visual_mode: "crash_curve",
          trigger_word: "1637",
          trigger_sec: 5.2,
          trigger_ms: 5200,
          visual_payload: {
            points: [
              { label: "1634", value: 18 },
              { label: "1635", value: 48 },
              { label: "1636", value: 100 },
              { label: "1637", value: 4 },
            ],
            accent_label: "انهيار سوق هارلم #26",
          },
        },
      ],
    },
  ],
  viral_spinoffs: [
    {
      spinoff_id: "spinoff-tulip-1",
      scene_ids: ["Scene01"],
      contrarian_truth: "لم تكن أزمة زهور بل أزمة عقود آجلة",
      vivid_proof: "بصلة واحدة مقابل منزل في أمستردام",
      knockout_line: "السعر الوهمي لا ينجو من أول لحظة حقيقة",
      start_sec: 0,
      end_sec: 30,
      duration_sec: 30,
    },
  ],
};

export interface MotionShowcaseFixtureProps {
  /** Optional explicit subtitle line to verify clean bottom-center display_text rendering */
  subtitleText?: string;
}

const SEGMENT_SECONDS = 3;

/**
 * Lightweight Remotion preview & test fixture exercising ALL 8 new SVG motion primitives +
 * SplitContrast + KineticQuote + SilenceToRevealIntro + LivingCanvas + CameraRig + AtharWatermark
 * cleanly in BOTH `16:9` (1920x1080) and `9:16` (1080x1920).
 */
export const MotionShowcaseFixture: React.FC<MotionShowcaseFixtureProps> = ({
  subtitleText = "في عام 1634 بيعت بصلة توليب مقابل منزل كامل — الملف #26",
}) => {
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const seg = Math.round(SEGMENT_SECONDS * safeFps);
  const isLandscape = width > height;

  return (
    <AbsoluteFill
      data-component="MotionShowcaseFixture"
      data-aspect={isLandscape ? "16:9" : "9:16"}
      style={{ backgroundColor: ATHAR_MOTION_PALETTE.obsidian, overflow: "hidden" }}
    >
      {/* 0) Cold-Open Silence-to-Reveal Intro (0s -> 3s) */}
      <Sequence from={0} durationInFrames={seg} name="00-SilenceToRevealIntro">
        <SilenceToRevealIntro
          displayText="في 1634 باع تاجر منزله مقابل بصلة. ثم انهار كل شيء."
          musicDropSec={1.8}
          shockWords={["انهار"]}
          goldWords={["1634"]}
        />
      </Sequence>

      {/* 1) CrashCurve */}
      <Sequence from={seg * 1} durationInFrames={seg} name="01-CrashCurve">
        <CameraRig durationFrames={seg} shockFrames={[Math.round(seg * 0.45)]} seedKey="show-crash">
          <LivingCanvas mood="tension" durationFrames={seg} seedKey="show-crash">
            <CrashCurve
              title="انهيار فقاعة التوليب"
              accentLabel="ذروة 1637 ثم السقوط"
              unit="فلورين"
              triggerFrame={Math.round(seg * 0.45)}
              durationFrames={seg}
              clipSafe
              points={[
                { label: "1634", value: 180 },
                { label: "1635", value: 740 },
                { label: "1636", value: 5200 },
                { label: "1637", value: 260 },
              ]}
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* 2) DivergenceChart */}
      <Sequence from={seg * 2} durationInFrames={seg} name="02-DivergenceChart">
        <CameraRig durationFrames={seg} seedKey="show-div">
          <LivingCanvas mood="obsidian" durationFrames={seg} seedKey="show-div">
            <DivergenceChart
              title="الانفصال بين الحقيقة والمضاربة"
              labelA="القيمة الفعلية"
              labelB="السعر المتضخم"
              gapLabel="فجوة الانفصال"
              seriesA={[
                { label: "1634", value: 18 },
                { label: "1635", value: 21 },
                { label: "1636", value: 23 },
                { label: "1637", value: 25 },
              ]}
              seriesB={[
                { label: "1634", value: 20 },
                { label: "1635", value: 42 },
                { label: "1636", value: 78 },
                { label: "1637", value: 120 },
              ]}
              triggerFrame={Math.round(seg * 0.25)}
              durationFrames={seg}
              clipSafe
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* 3) AnimatedScale */}
      <Sequence from={seg * 3} durationInFrames={seg} name="03-AnimatedScale">
        <CameraRig durationFrames={seg} seedKey="show-scale">
          <LivingCanvas mood="gold" durationFrames={seg} seedKey="show-scale">
            <AnimatedScale
              year="1634"
              leftSide={{ label: "منزل في أمستردام", weight: 35, icon: "house", polarity: "positive" }}
              rightSide={{ label: "بصلة توليب نادرة", weight: 88, icon: "tulip", polarity: "negative" }}
              note="عندما يتضخم الوهم تصبح الزهرة أثقل من العقار"
              triggerFrame={Math.round(seg * 0.22)}
              clipSafe
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* 4) FlowArrows */}
      <Sequence from={seg * 4} durationInFrames={seg} name="04-FlowArrows">
        <CameraRig durationFrames={seg} seedKey="show-flow">
          <LivingCanvas mood="obsidian" durationFrames={seg} seedKey="show-flow">
            <FlowArrows
              title="كيف تتغذى الفقاعة"
              bidirectional
              nodes={["عقود ورقية", "ديون متبادلة", "ذعر جماعي"]}
              triggerFrame={Math.round(seg * 0.14)}
              clipSafe
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* 5) FlyingDocuments */}
      <Sequence from={seg * 5} durationInFrames={seg} name="05-FlyingDocuments">
        <CameraRig durationFrames={seg} shockFrames={[Math.round(seg * 0.42)]} seedKey="show-docs">
          <LivingCanvas mood="tension" durationFrames={seg} seedKey="show-docs">
            <FlyingDocuments
              stampLabel="باطل"
              stampTone="red"
              triggerFrame={Math.round(seg * 0.42)}
              clipSafe
              documents={[
                { title: "عقد بيع آجل #26", year: "1637", excerpt: "التزام شراء بصلة نادرة بسعر 5,200 فلورين" },
                { title: "حكم مجلس هارلم", year: "1637", excerpt: "إسقاط الإلزام القانوني لعقود المضاربة" },
              ]}
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* 6) KineticCounter */}
      <Sequence from={seg * 6} durationInFrames={seg} name="06-KineticCounter">
        <CameraRig durationFrames={seg} seedKey="show-cnt">
          <LivingCanvas mood="gold" durationFrames={seg} seedKey="show-cnt">
            <KineticCounter
              fromValue={0}
              toValue={1000000}
              displayOverride="1/1,000,000"
              label="الاحتمال الإحصائي لتكرار الذروة"
              unit="صفقة نادرة — $1.3B"
              triggerFrame={Math.round(seg * 0.1)}
              durationFrames={seg}
              clipSafe
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* 7) MarkerHighlight */}
      <Sequence from={seg * 7} durationInFrames={seg} name="07-MarkerHighlight">
        <CameraRig durationFrames={seg} seedKey="show-hl">
          <LivingCanvas mood="obsidian" durationFrames={seg} seedKey="show-hl">
            <MarkerHighlight
              sourceLabel="أرشيف هولندا الاقتصادي"
              year="1637"
              excerpt="لم تنهار الثروة بسبب زهرة، بل لأن الجميع راهن على مشتري الغد."
              highlightWords={["مشتري", "الغد"]}
              markerColor="gold"
              triggerFrame={Math.round(seg * 0.25)}
              clipSafe
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* 8) FocusCallout */}
      <Sequence from={seg * 8} durationInFrames={seg} name="08-FocusCallout">
        <CameraRig durationFrames={seg} panMode="focus_zoom" focusTarget={{ x: 58, y: 42 }} seedKey="show-callout">
          <LivingCanvas mood="gold" durationFrames={seg} seedKey="show-callout">
            <FocusCallout
              label="نقطة التحوّل"
              note="توقف المزايدة في مزاد هارلم عام 1637"
              targetCoords={{ x: 58, y: 42 }}
              ringTone="red"
              triggerFrame={Math.round(seg * 0.18)}
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* 9) SplitContrast */}
      <Sequence from={seg * 9} durationInFrames={seg} name="09-SplitContrast">
        <CameraRig durationFrames={seg} seedKey="show-split">
          <LivingCanvas mood="obsidian" durationFrames={seg} seedKey="show-split">
            <SplitContrast
              title="الوهم مقابل الواقع"
              items={[
                { label: "وهم المضاربة", text: "الثروة تتضاعف بلا قيمة مضافة", polarity: "negative" },
                { label: "الحقيقة الاقتصادية", text: "كل فقاعة تعود إلى سعرها الحقيقي", polarity: "positive" },
              ]}
              triggerFrame={Math.round(seg * 0.2)}
              clipSafe
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* 10) KineticQuote */}
      <Sequence from={seg * 10} durationInFrames={seg} name="10-KineticQuote">
        <CameraRig durationFrames={seg} seedKey="show-quote">
          <LivingCanvas mood="gold" durationFrames={seg} seedKey="show-quote">
            <KineticQuote
              quoteText="الأسواق لا تكافئ الأذكى، بل من يغادر قبل الصمت."
              accentWord="الصمت"
              attribution="أثر • الأرشيف السلوكي"
              triggerFrame={Math.round(seg * 0.1)}
              durationFrames={seg}
              clipSafe
            />
          </LivingCanvas>
        </CameraRig>
      </Sequence>

      {/* Center-Safe Brand Watermark ("أثر") */}
      <AtharWatermark text="أثر" opacity={0.28} />

      {/* Clean Bottom-Center Documentary Subtitles (display_text only, ZERO orange underline) */}
      <div
        data-component="FixtureSubtitle"
        data-subtitle-variant="documentary"
        dir="rtl"
        lang="ar"
        style={{
          position: "absolute",
          bottom: isLandscape ? 46 : 210,
          left: "50%",
          translate: "-50% 0px",
          maxWidth: isLandscape ? "76%" : "88%",
          padding: isLandscape ? "10px 28px" : "12px 24px",
          borderRadius: 999,
          backgroundColor: "rgba(10, 11, 13, 0.80)",
          fontFamily: ATHAR_MOTION_FONTS.body,
          fontSize: isLandscape ? 32 : 38,
          fontWeight: 600,
          lineHeight: 1.45,
          color: ATHAR_MOTION_PALETTE.ivory,
          textAlign: "center",
          pointerEvents: "none",
          zIndex: 45,
        }}
      >
        {renderMotionBidiText(subtitleText)}
      </div>
    </AbsoluteFill>
  );
};
