import React from "react";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  AcademicPaperCard,
  ArchivalTestimonySlip,
  ArchivalTypewriterText,
  BidiText,
  CredibilitySourceStamp,
  HighlighterSweep,
  InvestigationWallZoom,
  KineticWatermarkBackdrop,
  MovingMagnifierLoupe,
  PullQuoteAuthorityFrame,
  RackFocusLayer,
  RedInkStrokeAnnotation,
  RimGlowAndSheen,
  RubberStampSlam,
  ScaleAnomalyWord,
  SelectiveDesaturationMedia,
  SpotlightDimOverlay,
  StaggeredChunkList,
  SubjectProfileCard,
} from "./authorityPrimitives";
import {
  AnticipatoryOdometer,
  CauseEffectFlowchart,
  CliffhangerLineChart,
  IsotypeHumanGrid,
  LocalSvgRouteMap,
  LossAversionCard,
  ProportionalScaleShock,
  RadialProbabilityRing,
  ScrollingHorizontalTimeline,
  SvgRadarMatrix,
  TieredPyramidIceberg,
  VisualAnchorCompare,
  parseIsotypeCount,
} from "./dataPrimitives";
import {
  CameraRig25D,
  CommonFateGroup,
  MaskedKineticHeadline,
  ParallaxStage,
  PeripheralCue,
  SceneTransitionShell,
  VisualAnchorSlot,
} from "./motionPrimitives";
import {
  ClosureBracketFrame,
  DossierSurface,
  FilmTextureOverlay,
} from "./tactilePrimitives";
import {
  DOSSIER_PALETTE,
  SPRING_MOOD_CONFIGS,
  containsArabicScript,
  getChannelVisualTokens,
  getTypographicHierarchy,
  getViewportLayout,
  resolveScenePayload,
} from "./tokens";
import type {
  ArchetypeRenderProps,
  PsychArchetypeComponent,
  PsychArchetypeId,
  ResolvedVisualScenePayload,
  TemplateDefinition,
  TextDirection,
} from "./types";

interface PsychSceneContext {
  layout: ReturnType<typeof getViewportLayout>;
  fonts: ReturnType<typeof getTypographicHierarchy>;
  tokens: ReturnType<typeof getChannelVisualTokens>;
  resolved: ResolvedVisualScenePayload;
  accent: string;
  isRtl: boolean;
  isVertical: boolean;
}

const stripPsychListPrefix = (val: string): string =>
  String(val || "").replace(/^\s*(?:\d+[.)]\s+|[-•*–—]\s+)/, "").trim();

const isInternalPsychToken = (val?: string | null): boolean => {
  const clean = String(val || "").trim();
  if (!clean) return false;
  if (/^(?:ch|chapter)\d+[_-]?sc\d+(?:[_-]?p\d+)?$/i.test(clean)) return true;
  const compact = clean.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return [
    "ACADEMICAUTHORITYDOSSIER",
    "BOOKREFERENCESTAGE",
    "MYTHREALITYSPLITWIPE",
    "MYTHVSREALITYSPLITWIPE",
    "ODOMETERSHOCKSTAT",
    "HORIZONTALTIMELINESWEEP",
    "CHECKLISTEVIDENCESHEET",
  ].includes(compact);
};

const sanitizePsychLabel = (val?: string | null): string => {
  const clean = String(val || "").trim();
  return !clean || isInternalPsychToken(clean) ? "" : clean;
};

const usePsychContext = (props: ArchetypeRenderProps): PsychSceneContext => {
  const { template, payload, viewportMode, direction, channelDna, accentColorOverride } =
    props;
  const layout = getViewportLayout(viewportMode, direction);
  const fonts = getTypographicHierarchy(direction);
  const tokens = getChannelVisualTokens(channelDna, template.accentRole);
  const rawResolved = resolveScenePayload(payload, direction);
  const resolved: ResolvedVisualScenePayload = {
    ...rawResolved,
    caseNumber: sanitizePsychLabel(payload.caseNumber ?? rawResolved.caseNumber),
    eyebrow: sanitizePsychLabel(payload.eyebrow ?? rawResolved.eyebrow),
  };
  const accent = accentColorOverride?.trim() || tokens.accent;

  return {
    layout,
    fonts,
    tokens,
    resolved,
    accent,
    isRtl: direction === "rtl",
    isVertical: viewportMode === "9:16",
  };
};

const parsePercent = (statValue: string): number | null => {
  const m = statValue.match(/(\d+(?:\.\d+)?)/);
  if (!m) {
    return null;
  }
  const n = Math.round(Number(m[1]));
  return Number.isFinite(n) ? Math.max(5, Math.min(99, n)) : null;
};

const normalizeComparisonText = (val: string): string =>
  val.replace(/[\u064B-\u065F\u0670]/g, "").replace(/\s+/g, " ").trim();

const isSlotFlipped = (
  slot: TemplateDefinition["layoutSlot"],
  isRtl: boolean,
): boolean => {
  if (slot === "right") {
    return !isRtl;
  }
  if (slot === "left") {
    return isRtl;
  }
  return false;
};

const PsychSceneShell: React.FC<{
  props: ArchetypeRenderProps;
  ctx: PsychSceneContext;
  cueVariant?: "arrow" | "tape_strip" | "red_thread";
  backdropLayer?: React.ReactNode;
  children: React.ReactNode;
}> = ({ props, ctx, cueVariant = "red_thread", backdropLayer, children }) => {
  const {
    template,
    viewportMode,
    direction,
    channelDna,
    durationInFrames = 150,
    embeddedInRenderer = false,
  } = props;
  const { layout, tokens, resolved, accent } = ctx;

  const innerStage = (
    <>
      {backdropLayer}
      <VisualAnchorSlot
        caseNumber={resolved.caseNumber}
        chapterLabel={resolved.chapterLabel}
        viewportMode={viewportMode}
        direction={direction}
        channelDna={channelDna}
        accentColor={accent}
      />
      <PeripheralCue
        variant={cueVariant}
        direction={direction}
        viewportMode={viewportMode}
        accentColor={accent}
        delayFrames={1}
      />
      <div
        dir={direction}
        style={{
          position: "absolute",
          top: layout.safeZone.top,
          bottom: layout.safeZone.bottom,
          left: layout.safeZone.left,
          right: layout.safeZone.right,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          boxSizing: "border-box",
          zIndex: 10,
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth:
              template.layoutSlot === "full_bleed"
                ? layout.contentBounds.width
                : layout.maxCardWidth,
            maxHeight: layout.maxCardHeight,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
          }}
        >
          {children}
        </div>
      </div>
    </>
  );

  if (embeddedInRenderer) {
    return (
      <AbsoluteFill
        dir={direction}
        style={{
          color: tokens.ivory,
          fontFamily: ctx.fonts.bodySans,
          overflow: "hidden",
        }}
      >
        {innerStage}
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill
      dir={direction}
      style={{
        backgroundColor: tokens.canvas,
        color: tokens.ivory,
        fontFamily: ctx.fonts.bodySans,
        overflow: "hidden",
      }}
    >
      <SceneTransitionShell
        styleType={template.defaultTransition}
        direction={direction}
        mood={template.defaultSpring}
        accentColor={accent}
      >
        <CameraRig25D
          camera={template.defaultCamera}
          durationInFrames={durationInFrames}
          seedKey={`${template.id}-${resolved.seed}`}
          direction={direction}
        >
          <ParallaxStage
            depths={template.defaultCamera.parallaxDepths}
            durationInFrames={durationInFrames}
            direction={direction}
            backgroundLayer={
              <AbsoluteFill
                style={{
                  backgroundColor: DOSSIER_PALETTE.canvas,
                  backgroundImage: [
                    `radial-gradient(circle at 28% 24%, ${tokens.ambientGlowPrimary} 0%, transparent 56%)`,
                    `radial-gradient(circle at 74% 76%, ${tokens.ambientGlowSecondary} 0%, transparent 58%)`,
                  ].join(", "),
                }}
              />
            }
          >
            {innerStage}
          </ParallaxStage>
        </CameraRig25D>
        <FilmTextureOverlay seedKey={`${template.id}-${resolved.seed}`} />
      </SceneTransitionShell>
    </AbsoluteFill>
  );
};

const PsychEyebrow: React.FC<{
  label: string;
  direction: TextDirection;
  accent: string;
}> = ({ label, direction, accent }) => {
  const cleanLabel = label?.trim() || "";
  if (!cleanLabel || isInternalPsychToken(cleanLabel)) {
    return null;
  }
  const fonts = getTypographicHierarchy(direction);
  const isArabic = direction === "rtl" || containsArabicScript(cleanLabel);
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        padding: "5px 12px",
        backgroundColor: "rgba(212, 164, 76, 0.12)",
        border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
        alignSelf: "flex-start",
      }}
    >
      <span style={{ width: 7, height: 7, backgroundColor: accent }} />
      <span
        style={{
          fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
          fontSize: isArabic ? 17 : 13,
          fontWeight: 700,
          letterSpacing: isArabic ? 0 : "0.12em",
          color: accent,
        }}
      >
        {cleanLabel}
      </span>
    </div>
  );
};

const PsychBody: React.FC<{
  text: string;
  ctx: PsychSceneContext;
  color?: string;
  align?: "left" | "right" | "center";
}> = ({ text, ctx, color = DOSSIER_PALETTE.mutedInk, align }) => (
  <div
    dir={ctx.layout.direction}
    style={{
      fontFamily: ctx.fonts.bodySans,
      fontSize: ctx.layout.typography.bodyPx,
      lineHeight: ctx.layout.typography.lineHeightBody,
      color,
      textAlign: align ?? ctx.layout.textAlign,
    }}
  >
    {text}
  </div>
);

/* ============================================================================
 * 1. OpenLoopUnsolvedHook (#11)
 * ============================================================================ */
export const OpenLoopUnsolvedHook: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 28 : 42}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
            <RubberStampSlam
              label={props.payload.stampLabel || (isRtl ? "لغز مفتوح" : "UNSOLVED")}
              direction={direction}
              color={DOSSIER_PALETTE.investigationRed}
            />
          </div>
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.heroPx * 0.92}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <PsychBody text={resolved.subheadline} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 2. RedactedBarReveal (#12)
 * ============================================================================ */
export const RedactedBarReveal: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const slide = spring({
    frame: Math.max(0, frame - Math.round(fps * 0.45)),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });
  const revealPhrase =
    props.payload.redactedText ||
    resolved.emphasisWord ||
    resolved.quote;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <DossierSurface
        variant="paper"
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 28 : 42}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.8}
            color={DOSSIER_PALETTE.archivalInk}
          />

          <div
            style={{
              position: "relative",
              padding: "14px 18px",
              border: "1.5px solid #191511",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                fontFamily: ctx.fonts.displaySerif,
                fontSize: layout.typography.subheadlinePx * 1.1,
                fontWeight: 700,
                color: DOSSIER_PALETTE.investigationRed,
              }}
            >
              {revealPhrase}
            </div>
            <div
              style={{
                position: "absolute",
                inset: 0,
                backgroundColor: "#0B0907",
                transformOrigin: isRtl ? "left center" : "right center",
                transform: `scaleX(${(1 - slide).toFixed(4)})`,
              }}
            />
          </div>

          <PsychBody text={resolved.body} ctx={ctx} color="#2C261F" />
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 3. OdometerShockStat (#13)
 * ============================================================================ */
export const OdometerShockStat: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg * 0.5}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 28 : 40}
      >
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 22 }}>
          <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
          {resolved.statValue.trim() ? (
            <AnticipatoryOdometer
              value={resolved.statValue}
              label={resolved.statLabel}
              direction={direction}
              accentColor={accent}
              fontSize={isVertical ? 76 : 92}
              mood={template.defaultSpring}
            />
          ) : null}
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.78}
            textAlign="center"
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 4. GoalGradientChapterTrack (#14)
 * ============================================================================ */
export const GoalGradientChapterTrack: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fill = spring({ frame: Math.max(0, frame - 4), fps, config: SPRING_MOOD_CONFIGS.editorial });
  const steps = resolved.items.slice(0, 3);

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={0}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 26 : 38}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <PsychEyebrow label={resolved.chapterLabel} direction={direction} accent={accent} />
            <span
              dir={ctx.isRtl ? "rtl" : "ltr"}
              style={{
                fontFamily: ctx.isRtl ? ctx.fonts.bodySans : ctx.fonts.dataMono,
                fontSize: ctx.isRtl ? 16 : 14,
                fontWeight: 700,
                color: accent,
              }}
            >
              {ctx.isRtl ? (
                <BidiText text={`${Math.round(75 * fill)}% الاقتراب من الهدف`} direction="rtl" />
              ) : (
                `${Math.round(75 * fill)}% GOAL PROXIMITY`
              )}
            </span>
          </div>

          <div style={{ height: 8, backgroundColor: "rgba(244,239,230,0.12)", width: "100%" }}>
            <div style={{ width: `${(75 * fill).toFixed(1)}%`, height: "100%", backgroundColor: accent }} />
          </div>

          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.82}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <StaggeredChunkList items={steps} direction={direction} accentColor={accent} />
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 5. TeaserNextChapterCard (#15)
 * ============================================================================ */
export const TeaserNextChapterCard: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const teaser =
    props.payload.nextChapterTeaser ||
    (isRtl ? "لكن التحول الأخطر يبدأ الآن..." : "COMING NEXT • THE HIDDEN TRIGGER");

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <ClosureBracketFrame color={accent} padding={isVertical ? 22 : 34}>
        <RimGlowAndSheen accentColor={accent}>
          <DossierSurface
            mood="impact"
            tiltDeg={template.tiltDeg * 0.5}
            direction={direction}
            accentColor={accent}
            padding={isVertical ? 26 : 38}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <PsychEyebrow label={teaser} direction={direction} accent={accent} />
              <MaskedKineticHeadline
                text={resolved.headline}
                direction={direction}
                mood="impact"
                fontSize={layout.typography.displayPx * 0.88}
                emphasisWord={resolved.emphasisWord}
                emphasisColor={accent}
              />
              <PsychBody text={resolved.subheadline} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
            </div>
          </DossierSurface>
        </RimGlowAndSheen>
      </ClosureBracketFrame>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 6. IncompleteThreeSlotList (#16)
 * ============================================================================ */
export const IncompleteThreeSlotList: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const slots = resolved.items.slice(0, 3);

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <MaskedKineticHeadline
          text={resolved.headline}
          direction={direction}
          mood={template.defaultSpring}
          fontSize={layout.typography.displayPx * 0.82}
          emphasisWord={resolved.emphasisWord}
          emphasisColor={accent}
        />

        {slots.map((slot, idx) => {
          const reveal = spring({
            frame: Math.max(0, frame - (idx * 12 + 4)),
            fps,
            config: SPRING_MOOD_CONFIGS.impact,
          });
          const isPending = idx === slots.length - 1 && reveal < 0.75;
          return (
            <DossierSurface
              key={`slot-${idx}`}
              direction={direction}
              accentColor={accent}
              padding={isVertical ? 18 : 22}
              style={{ opacity: 0.45 + reveal * 0.55 }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
                <span dir="ltr" style={{ fontFamily: ctx.fonts.dataMono, fontSize: 24, fontWeight: 700, color: accent }}>
                  0{idx + 1}
                </span>
                <div style={{ flex: 1 }}>
                  <PsychBody
                    text={isPending ? "..." : slot}
                    ctx={ctx}
                    color={DOSSIER_PALETTE.warmIvory}
                  />
                </div>
              </div>
            </DossierSurface>
          );
        })}
      </div>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 7. SilhouetteToRevealStage (#17)
 * ============================================================================ */
export const SilhouetteToRevealStage: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const reveal = spring({
    frame: Math.max(0, frame - Math.round(fps * 0.45)),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const brightness = interpolate(reveal, [0, 1], [0.18, 1.06], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const flip = isSlotFlipped(template.layoutSlot, isRtl);
  const hasMedia = Boolean(resolved.mediaUrl);

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      {hasMedia ? (
        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : flip ? "row-reverse" : "row",
            gap: isVertical ? 22 : 36,
            alignItems: "center",
          }}
        >
          <div
            style={{
              flex: 0.95,
              width: "100%",
              filter: `brightness(${brightness.toFixed(2)})`,
            }}
          >
            <SelectiveDesaturationMedia
              mediaUrl={resolved.mediaUrl}
              focalPoint={resolved.focalPoint}
              alt={resolved.headline}
              direction={direction}
              accentColor={accent}
              height={isVertical ? 250 : 340}
            />
          </div>
          <div style={{ flex: 1.05, display: "flex", flexDirection: "column", gap: 16 }}>
            <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.84}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <PsychBody text={resolved.body} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
          </div>
        </div>
      ) : (
        <DossierSurface
          mood={template.defaultSpring}
          tiltDeg={template.tiltDeg * 0.5}
          direction={direction}
          accentColor={accent}
          padding={isVertical ? 28 : 40}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.86}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <PsychBody text={resolved.body} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
          </div>
        </DossierSurface>
      )}
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 8. CliffhangerCrashGraph (#18)
 * ============================================================================ */
export const CliffhangerCrashGraph: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg * 0.4}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 24 : 34}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.78}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={DOSSIER_PALETTE.investigationRed}
          />
          <CliffhangerLineChart
            points={props.payload.series}
            title={resolved.headline}
            direction={direction}
            accentColor={accent}
            height={isVertical ? 240 : 280}
          />
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 9. RedStringEvidenceBoard (#19, #88)
 * ============================================================================ */
export const RedStringEvidenceBoard: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <MaskedKineticHeadline
          text={resolved.headline}
          direction={direction}
          mood={template.defaultSpring}
          fontSize={layout.typography.displayPx * 0.82}
          textAlign="center"
          emphasisWord={resolved.emphasisWord}
          emphasisColor={accent}
        />
        <InvestigationWallZoom
          cards={resolved.items}
          direction={direction}
          isVertical={isVertical}
          accentColor={DOSSIER_PALETTE.investigationRed}
        />
      </div>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 10. MythVsRealitySplitWipe (#20)
 * ============================================================================ */
export const MythVsRealitySplitWipe: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const wipe = spring({
    frame: Math.max(0, frame - Math.round(fps * 0.4)),
    fps,
    config: SPRING_MOOD_CONFIGS[template.defaultSpring],
  });

  const leftNorm = normalizeComparisonText(resolved.comparison.leftTitle || "");
  const rightNorm = normalizeComparisonText(resolved.comparison.rightTitle || "");
  const hasDistinctComparison =
    Boolean(leftNorm && rightNorm && leftNorm !== rightNorm);

  if (!hasDistinctComparison) {
    const cleanBody =
      normalizeComparisonText(resolved.body) !== normalizeComparisonText(resolved.headline)
        ? resolved.body
        : resolved.subheadline;
    return (
      <PsychSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
        <DossierSurface
          mood={template.defaultSpring}
          direction={direction}
          accentColor={accent}
          padding={isVertical ? 28 : 40}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.8}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            {cleanBody && normalizeComparisonText(cleanBody) !== normalizeComparisonText(resolved.headline) ? (
              <PsychBody text={cleanBody} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
            ) : null}
          </div>
        </DossierSurface>
      </PsychSceneShell>
    );
  }

  const leftPositive = resolved.comparison.leftVerdict === "positive" && resolved.comparison.rightVerdict !== "positive";
  const rightPositive = !leftPositive;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <div style={{ display: "flex", flexDirection: isVertical ? "column" : "row", gap: 20 }}>
        <DossierSurface
          direction={direction}
          tiltDeg={-0.6}
          accentColor={leftPositive ? accent : undefined}
          padding={24}
          style={{
            flex: leftPositive ? 1.15 : 1,
            opacity: leftPositive ? 1 : 0.78,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-start",
                minHeight: 46,
                marginBottom: 14,
              }}
            >
              <RubberStampSlam
                label={leftPositive ? (ctx.isRtl ? "✓ موثّق" : "✓ VERIFIED") : (ctx.isRtl ? "✕ خرافة" : "✕ MYTH")}
                direction={direction}
                color={leftPositive ? accent : DOSSIER_PALETTE.mutedInk}
                rotateDeg={-3}
              />
            </div>
            {leftPositive ? (
              <MaskedKineticHeadline
                text={stripPsychListPrefix(resolved.comparison.leftTitle)}
                direction={direction}
                fontSize={layout.typography.displayPx * 0.74}
                emphasisColor={accent}
              />
            ) : (
              <>
                <PsychBody text={stripPsychListPrefix(resolved.comparison.leftTitle)} ctx={ctx} />
                <RedInkStrokeAnnotation variant="strikethrough" width={200} height={36} />
              </>
            )}
          </div>
        </DossierSurface>

        <DossierSurface
          direction={direction}
          tiltDeg={0.6}
          accentColor={rightPositive ? accent : undefined}
          padding={24}
          style={{
            flex: rightPositive ? 1.15 : 1,
            opacity: rightPositive ? 1 : 0.78,
            clipPath: `inset(0% ${((1 - wipe) * 100).toFixed(1)}% 0% 0%)`,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-start",
                minHeight: 46,
                marginBottom: 14,
              }}
            >
              <RubberStampSlam
                label={rightPositive ? (ctx.isRtl ? "✓ موثّق" : "✓ VERIFIED") : (ctx.isRtl ? "✕ خرافة" : "✕ MYTH")}
                direction={direction}
                color={rightPositive ? accent : DOSSIER_PALETTE.mutedInk}
                rotateDeg={-3}
              />
            </div>
            {rightPositive ? (
              <MaskedKineticHeadline
                text={stripPsychListPrefix(resolved.comparison.rightTitle)}
                direction={direction}
                fontSize={layout.typography.displayPx * 0.74}
                emphasisColor={accent}
              />
            ) : (
              <>
                <PsychBody text={stripPsychListPrefix(resolved.comparison.rightTitle)} ctx={ctx} />
                <RedInkStrokeAnnotation variant="strikethrough" width={200} height={36} />
              </>
            )}
            {resolved.comparison.rightItems[0] &&
            normalizeComparisonText(resolved.comparison.rightItems[0]) !== rightNorm ? (
              <PsychBody text={stripPsychListPrefix(resolved.comparison.rightItems[0])} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
            ) : null}
          </div>
        </DossierSurface>
      </div>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 11. SpotlightEvidenceFocus (#33, #40)
 * ============================================================================ */
export const SpotlightEvidenceFocus: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell
      props={props}
      ctx={ctx}
      cueVariant="red_thread"
      backdropLayer={<SpotlightDimOverlay />}
    >
      <RackFocusLayer focusStartFrame={0} focusEndFrame={18}>
        <RimGlowAndSheen accentColor={accent}>
          <DossierSurface
            mood={template.defaultSpring}
            tiltDeg={template.tiltDeg * 0.5}
            attachment={template.defaultAttachment}
            direction={direction}
            accentColor={accent}
            padding={isVertical ? 30 : 44}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
              <MaskedKineticHeadline
                text={resolved.headline}
                direction={direction}
                mood={template.defaultSpring}
                fontSize={layout.typography.heroPx * 0.86}
                emphasisWord={resolved.emphasisWord}
                emphasisColor={accent}
              />
              <PsychBody text={resolved.quote} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
            </div>
          </DossierSurface>
        </RimGlowAndSheen>
      </RackFocusLayer>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 12. MagnifierDocumentScan (#34, #27)
 * ============================================================================ */
export const MagnifierDocumentScan: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <DossierSurface
        variant="paper"
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={template.defaultAttachment}
        tornEdge="torn_bottom"
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 26 : 38}
      >
        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : "row",
            alignItems: "center",
            gap: 28,
          }}
        >
          <div style={{ flex: 1.2, display: "flex", flexDirection: "column", gap: 14 }}>
            <div
              style={{
                fontFamily: ctx.fonts.displaySerif,
                fontSize: layout.typography.displayPx * 0.78,
                fontWeight: 700,
                color: DOSSIER_PALETTE.archivalInk,
              }}
            >
              <HighlighterSweep direction={direction}>
                {resolved.headline}
              </HighlighterSweep>
            </div>
            <PsychBody text={resolved.body} ctx={ctx} color="#2C261F" />
          </div>

          <MovingMagnifierLoupe
            focusLabel={resolved.statValue.trim() || resolved.emphasisWord || resolved.eyebrow}
            direction={direction}
            accentColor={DOSSIER_PALETTE.investigationRed}
          />
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 13. RedInkVerdictSlam (#35, #36)
 * ============================================================================ */
export const RedInkVerdictSlam: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <DossierSurface
        mood="impact"
        tiltDeg={template.tiltDeg}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={DOSSIER_PALETTE.investigationRed}
        padding={isVertical ? 28 : 42}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
            <RubberStampSlam
              label={props.payload.stampLabel || (ctx.isRtl ? "خلل قاتل" : "FATAL FLAW")}
              direction={direction}
              color={DOSSIER_PALETTE.investigationRed}
            />
          </div>
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood="impact"
            fontSize={layout.typography.displayPx * 0.88}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={DOSSIER_PALETTE.investigationRed}
          />
          <RedInkStrokeAnnotation variant="underline" width={280} height={38} />
          <PsychBody text={resolved.subheadline} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 14. SelectiveColorPopFrame (#32, #81, #87)
 * ============================================================================ */
export const SelectiveColorPopFrame: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const flip = isSlotFlipped(template.layoutSlot, isRtl);
  const hasMedia = Boolean(resolved.mediaUrl);

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="arrow">
      {hasMedia ? (
        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : flip ? "row-reverse" : "row",
            gap: isVertical ? 20 : 34,
            alignItems: "center",
          }}
        >
          <div style={{ flex: 1, width: "100%" }}>
            <SelectiveDesaturationMedia
              mediaUrl={resolved.mediaUrl}
              focalPoint={resolved.focalPoint}
              alt={resolved.headline}
              direction={direction}
              accentColor={accent}
              faceSafe
              revealColorWindow
              height={isVertical ? 250 : 350}
            />
          </div>
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 16 }}>
            <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.84}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <PsychBody text={resolved.body} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
          </div>
        </div>
      ) : (
        <DossierSurface
          mood={template.defaultSpring}
          tiltDeg={template.tiltDeg * 0.5}
          direction={direction}
          accentColor={accent}
          padding={isVertical ? 28 : 40}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.86}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <PsychBody text={resolved.body} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
          </div>
        </DossierSurface>
      )}
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 15. VisualAnchorContrast (#61, #37)
 * ============================================================================ */
export const VisualAnchorContrast: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
        <ScaleAnomalyWord
          text={resolved.headline}
          anomalyWord={resolved.emphasisWord}
          direction={direction}
          accentColor={accent}
          fontSize={layout.typography.displayPx * 0.82}
        />
        {resolved.statValue.trim() ? (
          <VisualAnchorCompare
            anchorValue={props.payload.anchorValue?.trim() || ""}
            anchorLabel={
              props.payload.anchorLabel ||
              (isRtl ? "التقدير المتوقع" : "BASELINE EXPECTATION")
            }
            shockValue={resolved.statValue}
            shockLabel={resolved.statLabel}
            direction={direction}
            isVertical={isVertical}
            accentColor={accent}
          />
        ) : (
          <DossierSurface
            direction={direction}
            accentColor={accent}
            padding={isVertical ? 26 : 36}
          >
            <PsychBody text={resolved.body} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
          </DossierSurface>
        )}
      </div>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 16. LossAversionWarningPlate (#62, #31)
 * ============================================================================ */
export const LossAversionWarningPlate: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { direction } = props;
  const { resolved } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <LossAversionCard
        lossStat={resolved.statValue}
        title={resolved.headline}
        detail={resolved.subheadline}
        direction={direction}
        dangerColor={DOSSIER_PALETTE.investigationRed}
      />
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 17. ProportionalGapShock (#63)
 * ============================================================================ */
export const ProportionalGapShock: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const rightPct = parsePercent(resolved.statValue);
  const leftPct = rightPct !== null ? Math.max(8, 100 - rightPct) : null;
  const hasCompTitles = Boolean(
    resolved.comparison.leftTitle.trim() &&
      resolved.comparison.rightTitle.trim() &&
      normalizeComparisonText(resolved.comparison.leftTitle) !==
        normalizeComparisonText(resolved.comparison.rightTitle),
  );

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={0}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 26 : 36}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.8}
            textAlign="center"
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          {rightPct !== null && leftPct !== null && hasCompTitles ? (
            <ProportionalScaleShock
              leftValue={leftPct}
              leftLabel={resolved.comparison.leftTitle}
              rightValue={rightPct}
              rightLabel={resolved.comparison.rightTitle}
              direction={direction}
              variant={template.layoutSlot === "split" ? "bars" : "circles"}
              accentColor={accent}
            />
          ) : (
            <PsychBody text={resolved.body} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
          )}
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 18. LocalRoutePinDropMap (#64)
 * ============================================================================ */
export const LocalRoutePinDropMap: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <MaskedKineticHeadline
          text={resolved.headline}
          direction={direction}
          mood={template.defaultSpring}
          fontSize={layout.typography.displayPx * 0.8}
          emphasisWord={resolved.emphasisWord}
          emphasisColor={accent}
        />
        <LocalSvgRouteMap
          coordinates={resolved.coordinates}
          locationLabel={resolved.locationLabel}
          direction={direction}
          accentColor={DOSSIER_PALETTE.investigationRed}
          height={isVertical ? 290 : 320}
        />
        <PsychBody text={resolved.subheadline} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
      </div>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 19. HorizontalTimelineSweep (#65)
 * ============================================================================ */
export const HorizontalTimelineSweep: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={0}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 24 : 36}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.82}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <div style={{ paddingLeft: 48, paddingRight: 48, boxSizing: "border-box", width: "100%" }}>
            <ScrollingHorizontalTimeline
              entries={resolved.timeline}
              direction={direction}
              accentColor={accent}
            />
          </div>
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 20. CauseEffectMechanismFlow (#66)
 * ============================================================================ */
export const CauseEffectMechanismFlow: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
        <MaskedKineticHeadline
          text={resolved.headline}
          direction={direction}
          mood={template.defaultSpring}
          fontSize={layout.typography.displayPx * 0.82}
          textAlign="center"
          emphasisWord={resolved.emphasisWord}
          emphasisColor={accent}
        />
        <CauseEffectFlowchart
          nodes={resolved.items}
          direction={direction}
          isVertical={isVertical}
          accentColor={accent}
        />
      </div>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 21. IcebergDepthReveal (#67)
 * ============================================================================ */
export const IcebergDepthReveal: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={0}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 24 : 36}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.8}
            textAlign="center"
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <TieredPyramidIceberg
            tiers={resolved.items}
            direction={direction}
            variant={template.layoutSlot === "split" ? "pyramid" : "iceberg"}
            accentColor={accent}
          />
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 22. ProbabilityGaugeDial (#68)
 * ============================================================================ */
export const ProbabilityGaugeDial: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const pct = parsePercent(resolved.statValue);

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg * 0.5}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 28 : 40}
      >
        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : "row",
            alignItems: "center",
            gap: isVertical ? 20 : 38,
          }}
        >
          {pct !== null ? (
            <RadialProbabilityRing
              percentage={pct}
              label={resolved.statLabel}
              direction={direction}
              accentColor={accent}
              size={isVertical ? 190 : 220}
            />
          ) : null}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
            <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.78}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <PsychBody text={resolved.body} ctx={ctx} />
          </div>
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 23. RadarMatrixBreakdown (#69)
 * ============================================================================ */
export const RadarMatrixBreakdown: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={0}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 24 : 36}
      >
        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : "row",
            alignItems: "center",
            gap: isVertical ? 18 : 34,
          }}
        >
          <SvgRadarMatrix
            axes={props.payload.radarAxes}
            direction={direction}
            accentColor={accent}
            size={isVertical ? 230 : 280}
          />
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
            <PsychEyebrow label={resolved.eyebrow} direction={direction} accent={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.78}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <StaggeredChunkList items={resolved.items.slice(0, 3)} direction={direction} accentColor={accent} />
          </div>
        </div>
      </DossierSurface>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 24. IsotypeHumanStatGrid (#70)
 * ============================================================================ */
export const IsotypeHumanStatGrid: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const count = parseIsotypeCount(resolved.statValue, resolved.seed);

  return (
    <PsychSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: isVertical ? 18 : 24 }}>
        <MaskedKineticHeadline
          text={resolved.headline}
          direction={direction}
          mood={template.defaultSpring}
          fontSize={layout.typography.displayPx * 0.8}
          textAlign="center"
          emphasisWord={resolved.emphasisWord}
          emphasisColor={DOSSIER_PALETTE.investigationRed}
        />
        <IsotypeHumanGrid
          highlightCount={count}
          direction={direction}
          dangerColor={
            template.accentRole === "gold"
              ? accent
              : DOSSIER_PALETTE.investigationRed
          }
          caption={resolved.statLabel}
        />
      </div>
    </PsychSceneShell>
  );
};

/* ============================================================================
 * 25. AcademicAuthorityDossier (#82-#86, #89, #90)
 * ============================================================================ */
export const AcademicAuthorityDossier: PsychArchetypeComponent = (props) => {
  const ctx = usePsychContext(props);
  const { template, direction } = props;
  const { resolved, accent, isVertical } = ctx;
  const extPayload = props.payload as ArchetypeRenderProps["payload"] & {
    citation?: string;
    source?: string;
    subtitle?: string;
  };
  const institution =
    extPayload.institution?.trim() ||
    extPayload.citation?.trim() ||
    extPayload.source?.trim() ||
    extPayload.sourceLabel?.trim() ||
    "";
  const year = extPayload.publicationYear?.trim() || "";
  const watermark = extPayload.watermarkWord?.trim() || resolved.chapterLabel;
  const realAuthor = extPayload.author?.trim() || "";
  const realRole =
    extPayload.subjectRole?.trim() ||
    extPayload.subtitle?.trim() ||
    "";
  const realQuote = props.payload.quote?.trim() || "";
  const showProfileCard = Boolean(resolved.mediaUrl || realAuthor || realRole);

  return (
    <PsychSceneShell
      props={props}
      ctx={ctx}
      cueVariant="tape_strip"
      backdropLayer={<KineticWatermarkBackdrop keyword={watermark} direction={direction} />}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        {resolved.caseNumber || institution || year ? (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            {resolved.caseNumber ? (
              <ArchivalTypewriterText
                text={resolved.caseNumber}
                direction={direction}
                accentColor={accent}
              />
            ) : <span />}
            <CredibilitySourceStamp
              institution={institution}
              year={year}
              direction={direction}
              accentColor={accent}
            />
          </div>
        ) : null}

        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : "row",
            gap: 24,
            alignItems: "stretch",
          }}
        >
          {showProfileCard ? (
            <div style={{ flex: 0.85 }}>
              <SubjectProfileCard
                name={realAuthor}
                role={realRole}
                caseNumber={resolved.caseNumber}
                mediaUrl={resolved.mediaUrl}
                focalPoint={resolved.focalPoint}
                direction={direction}
                accentColor={accent}
              />
            </div>
          ) : null}

          <div style={{ flex: 1.25, display: "flex", flexDirection: "column", gap: 16 }}>
            <AcademicPaperCard
              title={resolved.headline}
              abstractText={resolved.body}
              institution={institution}
              year={year}
              direction={direction}
            />
            {realQuote ? (
              isVertical ? (
                <ArchivalTestimonySlip
                  testimony={realQuote}
                  witnessLabel={institution}
                  timestampCode={year}
                  direction={direction}
                />
              ) : (
                <CommonFateGroup mood={template.defaultSpring} delayFrames={8}>
                  <PullQuoteAuthorityFrame
                    quote={realQuote}
                    author={realAuthor}
                    direction={direction}
                    accentColor={accent}
                  />
                </CommonFateGroup>
              )
            ) : null}
          </div>
        </div>
      </div>
    </PsychSceneShell>
  );
};

export const PSYCH_ARCHETYPE_MAP: Record<
  PsychArchetypeId,
  PsychArchetypeComponent
> = {
  OpenLoopUnsolvedHook,
  RedactedBarReveal,
  OdometerShockStat,
  GoalGradientChapterTrack,
  TeaserNextChapterCard,
  IncompleteThreeSlotList,
  SilhouetteToRevealStage,
  CliffhangerCrashGraph,
  RedStringEvidenceBoard,
  MythVsRealitySplitWipe,
  SpotlightEvidenceFocus,
  MagnifierDocumentScan,
  RedInkVerdictSlam,
  SelectiveColorPopFrame,
  VisualAnchorContrast,
  LossAversionWarningPlate,
  ProportionalGapShock,
  LocalRoutePinDropMap,
  HorizontalTimelineSweep,
  CauseEffectMechanismFlow,
  IcebergDepthReveal,
  ProbabilityGaugeDial,
  RadarMatrixBreakdown,
  IsotypeHumanStatGrid,
  AcademicAuthorityDossier,
};
