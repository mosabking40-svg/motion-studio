import React, { useState } from "react";
import {
  AbsoluteFill,
  Img,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  CameraRig25D,
  CommonFateGroup,
  GazeAlignedFrame,
  MaskedKineticHeadline,
  ParallaxStage,
  PeripheralCue,
  SceneTransitionShell,
  VisualAnchorSlot,
} from "./motionPrimitives";
import {
  BookMockup25D,
  ClosureBracketFrame,
  CommonRegionFolder,
  ContinuityArrowSvg,
  DossierSurface,
  FilmTextureOverlay,
  NewspaperClippingCard,
  SymmetricVsBadge,
  TactileAttachmentOverlay,
} from "./tactilePrimitives";
import {
  DOSSIER_PALETTE,
  SPRING_MOOD_CONFIGS,
  containsArabicScript,
  formatRtlStatText,
  getChannelVisualTokens,
  getTypographicHierarchy,
  getViewportLayout,
  resolveScenePayload,
  stripComparisonMarkerSymbols,
  tokenizeBidiStatSegments,
} from "./tokens";
import { BidiText, resolveFocalObjectPosition } from "./authorityPrimitives";
import type {
  ArchetypeRenderProps,
  DocumentaryArchetypeComponent,
  DocumentaryArchetypeId,
  ResolvedVisualScenePayload,
  TemplateDefinition,
  TextDirection,
} from "./types";

const resolveAccent = (
  template: TemplateDefinition,
  channelDna: ArchetypeRenderProps["channelDna"],
  override?: string,
): string => {
  if (override && override.trim()) {
    return override.trim();
  }
  return getChannelVisualTokens(channelDna, template.accentRole).accent;
};

const extractNumber = (
  raw: string,
): { num: number; suffix: string; prefix: string } | null => {
  const trimmed = raw.replace(/[,٬]/g, "").trim();
  if (!trimmed) {
    return null;
  }
  const rangeMatch = trimmed.match(/^([^0-9.-]*)(-?\d+(?:\.\d+)?)\s*[–—-]\s*(-?\d+(?:\.\d+)?)(.*)$/);
  if (rangeMatch) {
    return {
      prefix: `${rangeMatch[1] ?? ""}${rangeMatch[2]} – `,
      num: Number(rangeMatch[3]) || 0,
      suffix: rangeMatch[4] ?? "",
    };
  }
  const match = trimmed.match(/^([^0-9.-]*)(-?\d+(?:\.\d+)?)(.*)$/);
  if (!match) {
    return null;
  }
  return {
    prefix: match[1] ?? "",
    num: Number(match[2]) || 0,
    suffix: match[3] ?? "",
  };
};

const DeskBackdropPattern: React.FC<{
  width: number;
  height: number;
  accentColor: string;
  ambientPrimary: string;
  ambientSecondary: string;
}> = ({ width, height, accentColor, ambientPrimary, ambientSecondary }) => {
  const cols = [0.15, 0.32, 0.5, 0.68, 0.85];
  const rows = [0.18, 0.38, 0.58, 0.78];

  return (
    <AbsoluteFill
      style={{
        backgroundColor: DOSSIER_PALETTE.canvas,
        backgroundImage: [
          `radial-gradient(circle at 26% 24%, ${ambientPrimary} 0%, transparent 56%)`,
          `radial-gradient(circle at 76% 72%, ${ambientSecondary} 0%, transparent 60%)`,
          "radial-gradient(ellipse at 50% 50%, rgba(25,20,16,0.3) 0%, rgba(11,9,7,0.92) 84%)",
        ].join(", "),
      }}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ position: "absolute", inset: 0 }}
      >
        {cols.map((c) => (
          <line
            key={`col-${c}`}
            x1={Math.round(width * c)}
            y1={0}
            x2={Math.round(width * c)}
            y2={height}
            stroke={DOSSIER_PALETTE.deskGrid}
            strokeWidth={1}
          />
        ))}
        {rows.map((r) => (
          <line
            key={`row-${r}`}
            x1={0}
            y1={Math.round(height * r)}
            x2={width}
            y2={Math.round(height * r)}
            stroke={DOSSIER_PALETTE.deskGrid}
            strokeWidth={1}
          />
        ))}
        <circle
          cx={Math.round(width * 0.8)}
          cy={Math.round(height * 0.22)}
          r={Math.round(Math.min(width, height) * 0.24)}
          fill="none"
          stroke={accentColor}
          strokeWidth={1}
          opacity={0.12}
        />
      </svg>
    </AbsoluteFill>
  );
};

interface SceneContext {
  layout: ReturnType<typeof getViewportLayout>;
  fonts: ReturnType<typeof getTypographicHierarchy>;
  tokens: ReturnType<typeof getChannelVisualTokens>;
  resolved: ResolvedVisualScenePayload;
  accent: string;
  isRtl: boolean;
  isVertical: boolean;
}

type ExtendedPayload = ArchetypeRenderProps["payload"] & {
  citation?: string;
  source?: string;
  subtitle?: string;
};

const readExtendedPayloadField = (
  payload: ArchetypeRenderProps["payload"],
  ...keys: Array<keyof ExtendedPayload>
): string => {
  const ext = payload as ExtendedPayload;
  for (const key of keys) {
    const val = ext[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return "";
};

const stripListPrefix = (val: string): string =>
  String(val || "").replace(/^\s*(?:\d+[.)]\s+|[-•*–—]\s+)/, "").trim();

const isInternalEditorialToken = (val?: string | null): boolean => {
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

const sanitizeCaseLabel = (val?: string | null): string => {
  const clean = String(val || "").trim();
  return !clean || isInternalEditorialToken(clean) ? "" : clean;
};

const useSceneContext = (props: ArchetypeRenderProps): SceneContext => {
  const { template, payload, viewportMode, direction, channelDna, accentColorOverride } = props;
  const layout = getViewportLayout(viewportMode, direction);
  const fonts = getTypographicHierarchy(direction);
  const tokens = getChannelVisualTokens(channelDna, template.accentRole);
  const rawResolved = resolveScenePayload(payload, direction);
  const resolved: ResolvedVisualScenePayload = {
    ...rawResolved,
    caseNumber: sanitizeCaseLabel(payload.caseNumber ?? rawResolved.caseNumber),
    eyebrow: sanitizeCaseLabel(payload.eyebrow ?? rawResolved.eyebrow),
  };
  const accent = resolveAccent(template, channelDna, accentColorOverride);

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

const DossierSceneShell: React.FC<{
  props: ArchetypeRenderProps;
  ctx: SceneContext;
  cueVariant?: "arrow" | "tape_strip" | "red_thread";
  children: React.ReactNode;
}> = ({ props, ctx, cueVariant = "red_thread", children }) => {
  const {
    template,
    viewportMode,
    direction,
    channelDna,
    durationInFrames = 150,
    embeddedInRenderer = false,
  } = props;
  const { layout, tokens, resolved, accent } = ctx;

  const justifyContent =
    template.layoutSlot === "center" || template.layoutSlot === "full_bleed"
      ? "center"
      : "center";

  const stageContent = (
    <>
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

      {/* Safe-Zone Cognitive Whitespace Container (>=30% outer margin preserved) */}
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
          justifyContent,
          alignItems: "center",
          boxSizing: "border-box",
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
        {stageContent}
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
              <DeskBackdropPattern
                width={layout.width}
                height={layout.height}
                accentColor={accent}
                ambientPrimary={tokens.ambientGlowPrimary}
                ambientSecondary={tokens.ambientGlowSecondary}
              />
            }
            foregroundLayer={
              <AbsoluteFill style={{ pointerEvents: "none" }}>
                <div
                  style={{
                    position: "absolute",
                    top: layout.safeZone.top - 22,
                    left: layout.safeZone.left - 18,
                    width: 16,
                    height: 16,
                    borderTop: `1.5px solid ${accent}`,
                    borderLeft: `1.5px solid ${accent}`,
                    opacity: 0.42,
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    bottom: layout.safeZone.bottom - 22,
                    right: layout.safeZone.right - 18,
                    width: 16,
                    height: 16,
                    borderBottom: `1.5px solid ${accent}`,
                    borderRight: `1.5px solid ${accent}`,
                    opacity: 0.42,
                  }}
                />
              </AbsoluteFill>
            }
          >
            {stageContent}
          </ParallaxStage>
        </CameraRig25D>

        <FilmTextureOverlay
          seedKey={`${template.id}-${resolved.seed}`}
          showHalftone
          showDust
        />
      </SceneTransitionShell>
    </AbsoluteFill>
  );
};

const EyebrowTag: React.FC<{
  label: string;
  direction: TextDirection;
  accentColor: string;
}> = ({ label, direction, accentColor }) => {
  const cleanLabel = label?.trim() || "";
  if (!cleanLabel || isInternalEditorialToken(cleanLabel)) {
    return null;
  }
  const fonts = getTypographicHierarchy(direction);
  const isArabic = direction === "rtl" || containsArabicScript(cleanLabel);

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: "6px 14px",
        backgroundColor: "rgba(212, 164, 76, 0.1)",
        border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
        alignSelf: "flex-start",
      }}
    >
      <span
        style={{
          width: 8,
          height: 8,
          backgroundColor: accentColor,
        }}
      />
      <span
        style={{
          fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
          fontSize: isArabic ? 17 : 13,
          fontWeight: 700,
          letterSpacing: isArabic ? 0 : "0.14em",
          color: accentColor,
        }}
      >
        {cleanLabel}
      </span>
    </div>
  );
};

const BodyCopy: React.FC<{
  text: string;
  ctx: SceneContext;
  fontSize?: number;
  color?: string;
  align?: "left" | "right" | "center";
}> = ({ text, ctx, fontSize, color = DOSSIER_PALETTE.mutedInk, align }) => {
  return (
    <div
      dir={ctx.layout.direction}
      style={{
        fontFamily: ctx.fonts.bodySans,
        fontSize: fontSize ?? ctx.layout.typography.bodyPx,
        lineHeight: ctx.layout.typography.lineHeightBody,
        color,
        textAlign: align ?? ctx.layout.textAlign,
      }}
    >
      <BidiText text={text} direction={ctx.layout.direction} />
    </div>
  );
};

type FallbackIllustrationKind = "portrait" | "evidence" | "map" | "archive";

const ArchivalMediaSlot: React.FC<{
  mediaUrl?: string;
  focalPoint?: { x: number; y: number };
  alt: string;
  fallbackKind?: FallbackIllustrationKind;
  accentColor: string;
  direction: TextDirection;
  width?: number | string;
  height?: number | string;
  style?: React.CSSProperties;
}> = ({
  mediaUrl,
  focalPoint,
  alt,
  fallbackKind = "evidence",
  accentColor,
  direction,
  width = "100%",
  height = 280,
  style,
}) => {
  const [failed, setFailed] = useState(false);
  const resolvedObjectPos = resolveFocalObjectPosition(
    focalPoint,
    fallbackKind === "portrait" ? "50% 22%" : "50% 50%",
  );

  if (!mediaUrl || failed) {
    return null;
  }

  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        overflow: "hidden",
        backgroundColor: "#14100D",
        border: `1px solid ${DOSSIER_PALETTE.subtleBorder}`,
        ...style,
      }}
    >
      <Img
        src={mediaUrl}
        alt={alt}
        maxRetries={0}
        onError={() => setFailed(true)}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          objectPosition: resolvedObjectPos,
          display: "block",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage:
            "linear-gradient(180deg, rgba(11,9,7,0.08) 0%, rgba(11,9,7,0.52) 100%)",
          pointerEvents: "none",
        }}
      />
    </div>
  );
};

const isSlotMediaFirst = (
  slot: TemplateDefinition["layoutSlot"],
  isRtl: boolean,
): boolean => {
  if (slot === "left") {
    return !isRtl;
  }
  if (slot === "right") {
    return isRtl;
  }
  return false;
};

/* ============================================================================
 * 1. DossierHeroTitle
 * ============================================================================ */
export const DossierHeroTitle: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const centered = template.layoutSlot === "center" || isVertical;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 34 : 46}
      >
        <ClosureBracketFrame color={accent} padding={isVertical ? 18 : 26}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: centered ? "center" : "flex-start",
              gap: isVertical ? 20 : 24,
              textAlign: centered ? "center" : layout.textAlign,
            }}
          >
            <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.heroPx}
              lineHeight={layout.typography.lineHeightDisplay}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
              textAlign={centered ? "center" : layout.textAlign}
            />
            <div style={{ width: 96, height: 2.5, backgroundColor: accent }} />
            <CommonFateGroup mood={template.defaultSpring} delayFrames={8}>
              <BodyCopy
                text={resolved.subheadline}
                ctx={ctx}
                fontSize={layout.typography.subheadlinePx}
                color={DOSSIER_PALETTE.warmIvory}
                align={centered ? "center" : layout.textAlign}
              />
            </CommonFateGroup>
          </div>
        </ClosureBracketFrame>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 2. EvidenceFileFolder
 * ============================================================================ */
export const EvidenceFileFolder: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const mediaFirst = isSlotMediaFirst(template.layoutSlot, isRtl);
  const hasMedia = Boolean(resolved.mediaUrl);

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <CommonRegionFolder
        tabLabel={resolved.caseNumber || resolved.chapterLabel}
        direction={direction}
        accentColor={accent}
        mood={template.defaultSpring}
      >
        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : mediaFirst ? "row-reverse" : "row",
            gap: isVertical ? 22 : 34,
            alignItems: "center",
          }}
        >
          <div style={{ flex: hasMedia ? 1.2 : 1, display: "flex", flexDirection: "column", gap: 16 }}>
            <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.84}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {resolved.items.slice(0, 3).map((item, idx) => (
                <CommonFateGroup
                  key={`${item}-${idx}`}
                  mood={template.defaultSpring}
                  delayFrames={8 + idx * 5}
                  style={{ display: "flex", alignItems: "flex-start", gap: 12 }}
                >
                  <span
                    dir="ltr"
                    style={{
                      fontFamily: ctx.fonts.dataMono,
                      fontSize: 15,
                      fontWeight: 700,
                      color: accent,
                      paddingTop: 4,
                    }}
                  >
                    0{idx + 1}
                  </span>
                  <BodyCopy text={stripListPrefix(item)} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
                </CommonFateGroup>
              ))}
            </div>
          </div>

          {hasMedia ? (
            <div style={{ flex: 0.9, width: "100%" }}>
              <div style={{ position: "relative", paddingTop: 12 }}>
                <TactileAttachmentOverlay
                  attachment={template.defaultAttachment}
                  direction={direction}
                  accentColor={accent}
                />
                <ArchivalMediaSlot
                  mediaUrl={resolved.mediaUrl}
                  focalPoint={resolved.focalPoint}
                  alt={resolved.headline}
                  fallbackKind="archive"
                  accentColor={accent}
                  direction={direction}
                  height={isVertical ? 250 : 320}
                />
              </div>
            </div>
          ) : null}
        </div>
      </CommonRegionFolder>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 3. NewspaperArchiveCutout
 * ============================================================================ */
export const NewspaperArchiveCutout: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const mediaFirst = isSlotMediaFirst(template.layoutSlot, isRtl);
  const realSource = readExtendedPayloadField(props.payload, "sourceLabel", "citation", "source");

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <div
        style={{
          display: "flex",
          flexDirection: isVertical ? "column" : mediaFirst ? "row-reverse" : "row",
          gap: isVertical ? 28 : 38,
          alignItems: "center",
        }}
      >
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 18 }}>
          <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.9}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <BodyCopy text={resolved.subheadline} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
        </div>

        <div style={{ flex: 1.05, width: "100%" }}>
          <NewspaperClippingCard
            masthead={realSource}
            headline={props.payload.quote?.trim() || resolved.headline}
            excerpt={resolved.body}
            dateLabel={resolved.caseNumber || resolved.chapterLabel}
            direction={direction}
            emphasisWord={resolved.emphasisWord}
            tiltDeg={template.tiltDeg || -1.1}
            attachment={
              template.defaultAttachment === "none"
                ? "masking_tape_top"
                : template.defaultAttachment
            }
          />
        </div>
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 4. BookReferenceStage
 * ============================================================================ */
export const BookReferenceStage: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const mediaFirst = isSlotMediaFirst(template.layoutSlot, isRtl);
  const realBookTitle = props.payload.bookTitle?.trim() || "";
  const realBookSubtitle = readExtendedPayloadField(props.payload, "bookSubtitle", "subtitle");
  const realAuthor = props.payload.author?.trim() || "";
  const realSource =
    readExtendedPayloadField(props.payload, "sourceLabel", "citation", "source") ||
    resolved.eyebrow;
  const realQuote = props.payload.quote?.trim() || "";

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg * 0.6}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 28 : 40}
      >
        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : mediaFirst ? "row" : "row-reverse",
            gap: isVertical ? 28 : 44,
            alignItems: "center",
            paddingTop: template.defaultAttachment === "paperclip" ? 20 : 0,
          }}
        >
          {realBookTitle ? (
            <BookMockup25D
              title={realBookTitle}
              subtitle={realBookSubtitle}
              author={realAuthor}
              direction={direction}
              accentColor={accent}
              width={isVertical ? 220 : 265}
              height={isVertical ? 310 : 380}
            />
          ) : null}

          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 16 }}>
            <EyebrowTag label={realSource} direction={direction} accentColor={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.85}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            {realQuote ? (
              <div
                style={{
                  borderInlineStart: `3px solid ${accent}`,
                  paddingInlineStart: 16,
                }}
              >
                <BodyCopy
                  text={realQuote}
                  ctx={ctx}
                  fontSize={layout.typography.subheadlinePx * 0.92}
                  color={DOSSIER_PALETTE.warmIvory}
                />
              </div>
            ) : null}
            <BodyCopy text={resolved.body} ctx={ctx} />
          </div>
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 5. SymmetricSplitDuel
 * ============================================================================ */
export const SymmetricSplitDuel: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const { comparison } = resolved;

  const leftPositive = comparison.leftVerdict === "positive" && comparison.rightVerdict !== "positive";
  const rightPositive = !leftPositive;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <div style={{ display: "flex", flexDirection: "column", gap: isVertical ? 18 : 26 }}>
        <div style={{ textAlign: "center" }}>
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.85}
            textAlign="center"
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : "row",
            alignItems: "stretch",
            gap: isVertical ? 16 : 22,
          }}
        >
          <DossierSurface
            mood={template.defaultSpring}
            delayFrames={4}
            tiltDeg={-0.7}
            direction={direction}
            accentColor={leftPositive ? accent : DOSSIER_PALETTE.investigationRed}
            padding={24}
            style={{ flex: 1 }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  fontFamily: ctx.fonts.displaySerif,
                  fontSize: layout.typography.subheadlinePx,
                  fontWeight: 700,
                  color: leftPositive ? accent : DOSSIER_PALETTE.investigationRed,
                  borderBottom: `1px solid ${leftPositive ? DOSSIER_PALETTE.editorialGoldHairline : DOSSIER_PALETTE.subtleBorder}`,
                  paddingBottom: 10,
                }}
              >
                {leftPositive
                  ? `✓ ${stripComparisonMarkerSymbols(comparison.leftTitle)}`
                  : `✕ ${stripComparisonMarkerSymbols(comparison.leftTitle)}`}
              </div>
              {comparison.leftItems.slice(0, 3).map((item, idx) => (
                <BodyCopy
                  key={`l-${idx}`}
                  text={`• ${stripListPrefix(item)}`}
                  ctx={ctx}
                  color={leftPositive ? DOSSIER_PALETTE.warmIvory : undefined}
                />
              ))}
            </div>
          </DossierSurface>

          <SymmetricVsBadge
            label={comparison.badge}
            direction={direction}
            accentColor={accent}
          />

          <DossierSurface
            mood={template.defaultSpring}
            delayFrames={9}
            tiltDeg={0.7}
            attachment={template.defaultAttachment}
            direction={direction}
            accentColor={rightPositive ? accent : DOSSIER_PALETTE.investigationRed}
            padding={24}
            style={{ flex: 1 }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  fontFamily: ctx.fonts.displaySerif,
                  fontSize: layout.typography.subheadlinePx,
                  fontWeight: 700,
                  color: rightPositive ? accent : DOSSIER_PALETTE.investigationRed,
                  borderBottom: `1px solid ${rightPositive ? DOSSIER_PALETTE.editorialGoldHairline : DOSSIER_PALETTE.subtleBorder}`,
                  paddingBottom: 10,
                }}
              >
                {rightPositive
                  ? `✓ ${stripComparisonMarkerSymbols(comparison.rightTitle)}`
                  : `✕ ${stripComparisonMarkerSymbols(comparison.rightTitle)}`}
              </div>
              {comparison.rightItems.slice(0, 3).map((item, idx) => (
                <BodyCopy
                  key={`r-${idx}`}
                  text={`• ${stripListPrefix(item)}`}
                  ctx={ctx}
                  color={rightPositive ? DOSSIER_PALETTE.warmIvory : undefined}
                />
              ))}
            </div>
          </DossierSurface>
        </div>
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 6. ThreeCardProximityGrid
 * ============================================================================ */
export const ThreeCardProximityGrid: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const items = resolved.items.slice(0, 3);

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <div style={{ display: "flex", flexDirection: "column", gap: isVertical ? 20 : 28 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.85}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : "row",
            gap: isVertical ? 14 : 20,
          }}
        >
          {items.map((item, idx) => (
            <DossierSurface
              key={`grid-${idx}`}
              mood={template.defaultSpring}
              delayFrames={6 + idx * 5}
              tiltDeg={(idx - 1) * 0.65}
              attachment={idx === 1 ? template.defaultAttachment : "none"}
              direction={direction}
              accentColor={accent}
              padding={isVertical ? 18 : 24}
              style={{ flex: 1 }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div
                  dir="ltr"
                  style={{
                    fontFamily: ctx.fonts.dataMono,
                    fontSize: 22,
                    fontWeight: 700,
                    color: accent,
                  }}
                >
                  0{idx + 1}
                </div>
                <BodyCopy
                  text={stripListPrefix(item)}
                  ctx={ctx}
                  color={DOSSIER_PALETTE.warmIvory}
                />
              </div>
            </DossierSurface>
          ))}
        </div>
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 7. TimelineChronicleStrip
 * ============================================================================ */
export const TimelineChronicleStrip: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const lineGrow = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: SPRING_MOOD_CONFIGS[template.defaultSpring],
  });
  const nodes = resolved.timeline.slice(0, 4);

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg * 0.5}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 26 : 36}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 26 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.8}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
          </div>

          <div style={{ position: "relative" }}>
            {!isVertical ? (
              <div
                style={{
                  position: "absolute",
                  top: 20,
                  left: 0,
                  right: 0,
                  height: 2,
                  backgroundColor: "rgba(244,239,230,0.14)",
                }}
              >
                <div
                  style={{
                    width: `${(lineGrow * 100).toFixed(1)}%`,
                    height: "100%",
                    backgroundColor: accent,
                  }}
                />
              </div>
            ) : null}

            <div
              style={{
                display: "flex",
                flexDirection: isVertical ? "column" : "row",
                gap: isVertical ? 16 : 22,
              }}
            >
              {nodes.map((node, idx) => (
                <CommonFateGroup
                  key={`tl-${idx}`}
                  mood={template.defaultSpring}
                  delayFrames={8 + idx * 6}
                  style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    paddingInlineStart: isVertical ? 14 : 0,
                    borderInlineStart: isVertical
                      ? `2px solid ${node.highlighted ? accent : DOSSIER_PALETTE.subtleBorder}`
                      : undefined,
                  }}
                >
                  <div
                    dir="ltr"
                    style={{
                      display: "inline-flex",
                      alignSelf: "flex-start",
                      padding: "4px 10px",
                      backgroundColor: node.highlighted ? accent : "#211B16",
                      color: node.highlighted ? "#0B0907" : DOSSIER_PALETTE.warmIvory,
                      fontFamily: ctx.fonts.dataMono,
                      fontSize: 15,
                      fontWeight: 700,
                    }}
                  >
                    {node.date}
                  </div>
                  <div
                    style={{
                      fontFamily: ctx.fonts.displaySerif,
                      fontSize: layout.typography.subheadlinePx * 0.88,
                      fontWeight: 700,
                      color: DOSSIER_PALETTE.warmIvory,
                    }}
                  >
                    {node.label}
                  </div>
                  {node.detail ? <BodyCopy text={node.detail} ctx={ctx} fontSize={18} /> : null}
                </CommonFateGroup>
              ))}
            </div>
          </div>
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 8. MapCoordinateDossier
 * ============================================================================ */
export const MapCoordinateDossier: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const mediaFirst = isSlotMediaFirst(template.layoutSlot, isRtl);
  const hasMedia = Boolean(resolved.mediaUrl);
  const realCoords = props.payload.coordinates?.trim() || "";
  const realLocation = props.payload.locationLabel?.trim() || "";

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <div
        style={{
          display: "flex",
          flexDirection: isVertical ? "column" : mediaFirst ? "row" : "row-reverse",
          gap: isVertical ? 22 : 34,
          alignItems: "center",
        }}
      >
        {hasMedia || realCoords || realLocation ? (
          <DossierSurface
            mood={template.defaultSpring}
            tiltDeg={template.tiltDeg}
            attachment={template.defaultAttachment}
            direction={direction}
            accentColor={accent}
            padding={16}
            style={{ flex: 1, width: "100%" }}
          >
            <ArchivalMediaSlot
              mediaUrl={resolved.mediaUrl}
              focalPoint={resolved.focalPoint}
              alt={realLocation || resolved.headline}
              fallbackKind="map"
              accentColor={accent}
              direction={direction}
              height={isVertical ? 240 : 340}
            />
            {realLocation || realCoords ? (
              <div
                style={{
                  marginTop: hasMedia ? 12 : 0,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span
                  style={{
                    fontFamily: ctx.fonts.bodySans,
                    fontSize: 16,
                    fontWeight: 600,
                    color: DOSSIER_PALETTE.warmIvory,
                  }}
                >
                  {realLocation}
                </span>
                <span
                  dir="ltr"
                  style={{
                    fontFamily: ctx.fonts.dataMono,
                    fontSize: 13,
                    color: accent,
                  }}
                >
                  {realCoords}
                </span>
              </div>
            ) : null}
          </DossierSurface>
        ) : null}

        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 16 }}>
          <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.86}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <BodyCopy text={resolved.body} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
        </div>
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 9. ArchivalPhotoPinboard
 * ============================================================================ */
export const ArchivalPhotoPinboard: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const mediaFirst = isSlotMediaFirst(template.layoutSlot, isRtl);
  const hasMedia = Boolean(resolved.mediaUrl);
  const realSource = readExtendedPayloadField(props.payload, "sourceLabel", "citation", "source");

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <div
        style={{
          display: "flex",
          flexDirection: isVertical ? "column" : mediaFirst ? "row" : "row-reverse",
          gap: isVertical ? 24 : 38,
          alignItems: "center",
        }}
      >
        {hasMedia ? (
          <DossierSurface
            variant="paper"
            mood={template.defaultSpring}
            tiltDeg={template.tiltDeg || -1.2}
            attachment={
              template.defaultAttachment === "none" ? "pushpin" : template.defaultAttachment
            }
            direction={direction}
            accentColor={DOSSIER_PALETTE.investigationRed}
            padding={16}
            style={{ flex: 0.95, width: "100%" }}
          >
            <GazeAlignedFrame direction={direction}>
              <ArchivalMediaSlot
                mediaUrl={resolved.mediaUrl}
                focalPoint={resolved.focalPoint}
                alt={resolved.headline}
                fallbackKind="portrait"
                accentColor={accent}
                direction={direction}
                height={isVertical ? 260 : 340}
              />
            </GazeAlignedFrame>
            {realSource ? (
              <div
                style={{
                  paddingTop: 12,
                  fontFamily: ctx.fonts.bodySans,
                  fontSize: 16,
                  fontWeight: 700,
                  color: DOSSIER_PALETTE.archivalInk,
                  textAlign: layout.textAlign,
                }}
              >
                {realSource}
              </div>
            ) : null}
          </DossierSurface>
        ) : null}

        <div style={{ flex: 1.05, display: "flex", flexDirection: "column", gap: 16 }}>
          <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.88}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <BodyCopy text={resolved.subheadline} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
        </div>
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 10. KeyStatMonolith
 * ============================================================================ */
export const KeyStatMonolith: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const countSpring = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: SPRING_MOOD_CONFIGS[template.defaultSpring],
  });
  const parsed = extractNumber(resolved.statValue);
  const currentNum = parsed
    ? countSpring >= 0.992
      ? parsed.num
      : Math.round(parsed.num * countSpring)
    : 0;
  const formatted = parsed
    ? formatRtlStatText(
        `${parsed.prefix}${currentNum}${parsed.suffix}`,
        direction,
      )
    : "";
  const formattedHasArabic = Boolean(formatted && direction === "rtl" && containsArabicScript(formatted));
  const formattedSegments =
    formatted && formattedHasArabic ? tokenizeBidiStatSegments(formatted) : null;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg * 0.4}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 32 : 44}
      >
        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : "row",
            alignItems: "center",
            gap: isVertical ? 22 : 46,
          }}
        >
          {parsed && formatted ? (
            <ClosureBracketFrame color={accent} padding={24}>
              <div
                dir={formattedHasArabic ? "rtl" : "ltr"}
                style={{
                  fontFamily: formattedHasArabic ? ctx.fonts.bodySans : ctx.fonts.dataMono,
                  fontSize: formattedHasArabic
                    ? Math.round(layout.typography.statPx * 0.62)
                    : layout.typography.statPx,
                  fontWeight: 700,
                  lineHeight: formattedHasArabic ? 1.15 : 1,
                  color: accent,
                  whiteSpace: "nowrap",
                  unicodeBidi: "isolate",
                }}
              >
                {formattedSegments
                  ? formattedSegments.map((seg, sIdx) =>
                      seg.isNumericLtr ? (
                        <span
                          key={`knum-${sIdx}`}
                          dir="ltr"
                          style={{ unicodeBidi: "isolate", display: "inline-block" }}
                        >
                          {seg.text}
                        </span>
                      ) : (
                        <React.Fragment key={`ktxt-${sIdx}`}>{seg.text}</React.Fragment>
                      ),
                    )
                  : formatted}
              </div>
            </ClosureBracketFrame>
          ) : null}

          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
            <EyebrowTag
              label={parsed ? resolved.statLabel : resolved.eyebrow}
              direction={direction}
              accentColor={accent}
            />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.8}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <BodyCopy text={resolved.body} ctx={ctx} />
          </div>
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 11. EditorialQuoteFrame
 * ============================================================================ */
export const EditorialQuoteFrame: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const realAuthor = props.payload.author?.trim() || "";
  const realSource = readExtendedPayloadField(props.payload, "sourceLabel", "citation", "source");

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 32 : 46}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 20,
            paddingTop: template.defaultAttachment === "paperclip" ? 20 : 0,
          }}
        >
          <div
            dir="ltr"
            style={{
              fontFamily: ctx.fonts.displaySerif,
              fontSize: 74,
              lineHeight: 0.7,
              color: accent,
              alignSelf: "flex-start",
            }}
          >
            “
          </div>
          <MaskedKineticHeadline
            text={props.payload.quote?.trim() || resolved.quote}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.84}
            lineHeight={layout.typography.lineHeightDisplay}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          {realAuthor || realSource ? (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderTop: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
                paddingTop: 16,
                marginTop: 6,
              }}
            >
              <span
                style={{
                  fontFamily: ctx.fonts.bodySans,
                  fontSize: layout.typography.subheadlinePx * 0.85,
                  fontWeight: 700,
                  color: DOSSIER_PALETTE.warmIvory,
                }}
              >
                {realAuthor}
              </span>
              <span
                dir="ltr"
                style={{
                  fontFamily: ctx.fonts.dataMono,
                  fontSize: 13,
                  color: accent,
                }}
              >
                {realSource}
              </span>
            </div>
          ) : null}
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 12. SubjectBriefCard
 * ============================================================================ */
export const SubjectBriefCard: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;
  const mediaFirst = isSlotMediaFirst(template.layoutSlot, isRtl);
  const hasMedia = Boolean(resolved.mediaUrl);

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 24 : 34}
      >
        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : mediaFirst ? "row" : "row-reverse",
            gap: isVertical ? 20 : 32,
            alignItems: "center",
            paddingTop: template.defaultAttachment === "paperclip" ? 20 : 0,
          }}
        >
          {hasMedia ? (
            <GazeAlignedFrame direction={direction} style={{ width: isVertical ? "100%" : 280 }}>
              <ArchivalMediaSlot
                mediaUrl={resolved.mediaUrl}
                focalPoint={resolved.focalPoint}
                alt={resolved.headline}
                fallbackKind="portrait"
                accentColor={accent}
                direction={direction}
                height={isVertical ? 230 : 300}
              />
            </GazeAlignedFrame>
          ) : null}

          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
            <EyebrowTag
              label={resolved.caseNumber || resolved.eyebrow}
              direction={direction}
              accentColor={accent}
            />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.8}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <BodyCopy text={resolved.body} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
          </div>
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 13. ProcessFlowChain
 * ============================================================================ */
export const ProcessFlowChain: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const steps = resolved.items.slice(0, 3);

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <div style={{ display: "flex", flexDirection: "column", gap: isVertical ? 20 : 28 }}>
        <MaskedKineticHeadline
          text={resolved.headline}
          direction={direction}
          mood={template.defaultSpring}
          fontSize={layout.typography.displayPx * 0.84}
          textAlign="center"
          emphasisWord={resolved.emphasisWord}
          emphasisColor={accent}
        />

        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : "row",
            alignItems: "center",
            gap: isVertical ? 14 : 16,
          }}
        >
          {steps.map((step, idx) => (
            <React.Fragment key={`flow-${idx}`}>
              <DossierSurface
                mood={template.defaultSpring}
                delayFrames={5 + idx * 6}
                tiltDeg={0}
                direction={direction}
                accentColor={accent}
                padding={20}
                style={{ flex: 1, width: "100%" }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <span
                    dir="ltr"
                    style={{
                      fontFamily: ctx.fonts.dataMono,
                      fontSize: 13,
                      fontWeight: 700,
                      color: accent,
                    }}
                  >
                    STEP 0{idx + 1}
                  </span>
                  <BodyCopy text={stripListPrefix(step)} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
                </div>
              </DossierSurface>
              {idx < steps.length - 1 && !isVertical ? (
                <ContinuityArrowSvg
                  direction={direction}
                  color={accent}
                  width={76}
                  height={32}
                  delayFrames={10 + idx * 5}
                />
              ) : null}
            </React.Fragment>
          ))}
        </div>
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 14. ChecklistEvidenceSheet
 * ============================================================================ */
export const ChecklistEvidenceSheet: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <DossierSurface
        variant="paper"
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={
          template.defaultAttachment === "none"
            ? "paperclip"
            : template.defaultAttachment
        }
        tornEdge="torn_bottom"
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 28 : 38}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18, paddingTop: 22 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              borderBottom: "2px solid #191511",
              paddingBottom: 10,
            }}
          >
            <span
              style={{
                fontFamily: ctx.fonts.displaySerif,
                fontSize: layout.typography.subheadlinePx,
                fontWeight: 700,
                color: DOSSIER_PALETTE.archivalInk,
              }}
            >
              {resolved.headline}
            </span>
            {resolved.caseNumber ? (
              <span
                dir="ltr"
                style={{
                  fontFamily: ctx.fonts.dataMono,
                  fontSize: 13,
                  fontWeight: 700,
                  color:
                    template.accentRole === "red"
                      ? DOSSIER_PALETTE.investigationRed
                      : "#4B3A1B",
                }}
              >
                {resolved.caseNumber}
              </span>
            ) : null}
          </div>

          {resolved.items.slice(0, 3).map((item, idx) => {
            const check = spring({
              frame: Math.max(0, frame - (10 + idx * 6)),
              fps,
              config: SPRING_MOOD_CONFIGS.impact,
            });
            return (
              <div
                key={`chk-${idx}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  borderBottom: "1px dashed rgba(25,21,17,0.22)",
                  paddingBottom: 12,
                }}
              >
                <div
                  style={{
                    width: 24,
                    height: 24,
                    border: "2px solid #191511",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <svg width={16} height={16} viewBox="0 0 16 16">
                    <polyline
                      points="2,9 6,13 14,3"
                      fill="none"
                      stroke={DOSSIER_PALETTE.investigationRed}
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity={check}
                    />
                  </svg>
                </div>
                <BodyCopy text={stripListPrefix(item)} ctx={ctx} color={DOSSIER_PALETTE.archivalInk} />
              </div>
            );
          })}
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 15. AnnotatedDocumentPage
 * ============================================================================ */
export const AnnotatedDocumentPage: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const realSource = readExtendedPayloadField(props.payload, "sourceLabel", "citation", "source");

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <DossierSurface
        variant="paper"
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={template.defaultAttachment}
        tornEdge="deckle"
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 28 : 42}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 16,
            paddingTop: template.defaultAttachment === "paperclip" ? 22 : 0,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span
              dir={ctx.isRtl ? "rtl" : "ltr"}
              style={{
                fontFamily: ctx.isRtl ? ctx.fonts.bodySans : ctx.fonts.dataMono,
                fontSize: ctx.isRtl ? 14 : 12,
                fontWeight: 700,
                padding: "4px 10px",
                backgroundColor:
                  template.accentRole === "red"
                    ? DOSSIER_PALETTE.investigationRed
                    : "#191511",
                color: DOSSIER_PALETTE.warmIvory,
              }}
            >
              {ctx.isRtl
                ? resolved.caseNumber
                  ? `مستند أ • ${resolved.caseNumber}`
                  : "مستند أ"
                : resolved.caseNumber
                  ? `EXHIBIT A • ${resolved.caseNumber}`
                  : "EXHIBIT A"}
            </span>
            {realSource ? (
              <span
                style={{
                  fontFamily: ctx.fonts.dataMono,
                  fontSize: 12,
                  color: "#574D41",
                }}
              >
                {realSource}
              </span>
            ) : null}
          </div>

          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.78}
            color={DOSSIER_PALETTE.archivalInk}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={DOSSIER_PALETTE.investigationRed}
          />

          <div
            style={{
              padding: 16,
              backgroundColor: "rgba(212, 164, 76, 0.22)",
              borderInlineStart: `4px solid ${DOSSIER_PALETTE.investigationRed}`,
            }}
          >
            <BodyCopy text={resolved.quote} ctx={ctx} color={DOSSIER_PALETTE.archivalInk} />
          </div>

          <BodyCopy text={resolved.body} ctx={ctx} color="#3B332A" />
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 16. CaseNumberIntroSlate
 * ============================================================================ */
export const CaseNumberIntroSlate: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: isVertical ? 22 : 28,
          textAlign: "center",
        }}
      >
        <div
          dir="ltr"
          style={{
            fontFamily: ctx.fonts.dataMono,
            fontSize: isVertical ? 48 : 64,
            fontWeight: 700,
            letterSpacing: "0.14em",
            color: accent,
            borderTop: `2px solid ${accent}`,
            borderBottom: `2px solid ${accent}`,
            padding: "10px 28px",
          }}
        >
          {resolved.caseNumber || resolved.chapterLabel}
        </div>
        <MaskedKineticHeadline
          text={resolved.headline}
          direction={direction}
          mood={template.defaultSpring}
          fontSize={layout.typography.heroPx * 0.92}
          textAlign="center"
          emphasisWord={resolved.emphasisWord}
          emphasisColor={accent}
        />
        <BodyCopy
          text={resolved.subheadline}
          ctx={ctx}
          color={DOSSIER_PALETTE.mutedInk}
          align="center"
        />
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 17. HeadlineCalloutBanner
 * ============================================================================ */
export const HeadlineCalloutBanner: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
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
            borderInlineStart: `6px solid ${accent}`,
            paddingInlineStart: 24,
            display: "flex",
            flexDirection: "column",
            gap: 16,
          }}
        >
          <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.heroPx * 0.88}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <BodyCopy text={resolved.subheadline} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 18. TwoColumnEvidenceMatrix
 * ============================================================================ */
export const TwoColumnEvidenceMatrix: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const rows = [
    ...resolved.comparison.leftItems.slice(0, 2).map((l, i) => ({
      left: l,
      right: resolved.comparison.rightItems[i] ?? resolved.items[i] ?? "",
    })),
  ];

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg * 0.5}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 22 : 34}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.78}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 16,
              borderBottom: `1px solid ${accent}`,
              paddingBottom: 10,
            }}
          >
            <div style={{ fontFamily: ctx.fonts.dataMono, fontSize: 15, fontWeight: 700, color: accent }}>
              {resolved.comparison.leftTitle}
            </div>
            <div style={{ fontFamily: ctx.fonts.dataMono, fontSize: 15, fontWeight: 700, color: accent }}>
              {resolved.comparison.rightTitle}
            </div>
          </div>
          {rows.map((row, idx) => (
            <div
              key={`mx-${idx}`}
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 16,
                padding: "12px 0",
                borderBottom: `1px solid ${DOSSIER_PALETTE.subtleBorder}`,
              }}
            >
              <BodyCopy text={row.left} ctx={ctx} />
              <BodyCopy text={row.right} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
            </div>
          ))}
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 19. HistoricalDateMarker
 * ============================================================================ */
export const HistoricalDateMarker: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const yearBadge =
    props.payload.timeline?.[0]?.date?.trim() ||
    props.payload.publicationYear?.trim() ||
    "";

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <div
        style={{
          display: "flex",
          flexDirection: isVertical ? "column" : "row",
          alignItems: isVertical ? "flex-start" : "center",
          gap: isVertical ? 20 : 42,
        }}
      >
        {yearBadge ? (
          <div
            dir="ltr"
            style={{
              fontFamily: ctx.fonts.displaySerif,
              fontSize: isVertical ? 88 : 118,
              fontWeight: 800,
              lineHeight: 0.95,
              color: accent,
              borderInlineEnd: isVertical ? undefined : `2px solid ${accent}`,
              paddingInlineEnd: isVertical ? 0 : 34,
            }}
          >
            {yearBadge}
          </div>
        ) : null}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
          <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.84}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <BodyCopy text={resolved.body} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
        </div>
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 20. SourceCitationSlip
 * ============================================================================ */
export const SourceCitationSlip: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;
  const realSource = readExtendedPayloadField(props.payload, "sourceLabel", "citation", "source");
  const realAuthor = props.payload.author?.trim() || "";

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <DossierSurface
        variant="paper"
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={
          template.defaultAttachment === "none" ? "paperclip" : template.defaultAttachment
        }
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 28 : 38}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 22 }}>
          {realSource || resolved.caseNumber ? (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                borderBottom: `2px solid ${DOSSIER_PALETTE.investigationRed}`,
                paddingBottom: 8,
              }}
            >
              <span
                dir="ltr"
                style={{
                  fontFamily: ctx.fonts.dataMono,
                  fontSize: 13,
                  fontWeight: 700,
                  color: DOSSIER_PALETTE.investigationRed,
                }}
              >
                {realSource}
              </span>
              {resolved.caseNumber ? (
                <span
                  dir="ltr"
                  style={{
                    fontFamily: ctx.fonts.dataMono,
                    fontSize: 12,
                    color: "#574D41",
                  }}
                >
                  {resolved.caseNumber}
                </span>
              ) : null}
            </div>
          ) : null}
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.76}
            color={DOSSIER_PALETTE.archivalInk}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={DOSSIER_PALETTE.investigationRed}
          />
          <BodyCopy text={props.payload.quote?.trim() || resolved.body} ctx={ctx} color="#2C261F" />
          {realAuthor ? (
            <div
              style={{
                fontFamily: ctx.fonts.bodySans,
                fontSize: 16,
                fontWeight: 700,
                color: DOSSIER_PALETTE.archivalInk,
              }}
            >
              — {realAuthor}
            </div>
          ) : null}
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 21. LayeredStackCards
 * ============================================================================ */
export const LayeredStackCards: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="tape_strip">
      <div style={{ position: "relative", padding: isVertical ? 14 : 24 }}>
        <div
          style={{
            position: "absolute",
            inset: 12,
            backgroundColor: "#1D1712",
            border: `1px solid ${DOSSIER_PALETTE.subtleBorder}`,
            rotate: "-1.3deg",
          }}
        />
        <div
          style={{
            position: "absolute",
            inset: 6,
            backgroundColor: "#211A14",
            border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
            rotate: "1.1deg",
          }}
        />
        <DossierSurface
          mood={template.defaultSpring}
          tiltDeg={template.tiltDeg * 0.4}
          attachment={template.defaultAttachment}
          direction={direction}
          accentColor={accent}
          padding={isVertical ? 28 : 40}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
            <MaskedKineticHeadline
              text={resolved.headline}
              direction={direction}
              mood={template.defaultSpring}
              fontSize={layout.typography.displayPx * 0.84}
              emphasisWord={resolved.emphasisWord}
              emphasisColor={accent}
            />
            <BodyCopy text={resolved.subheadline} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
          </div>
        </DossierSurface>
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 22. MinimalBreatherCanvas
 * ============================================================================ */
export const MinimalBreatherCanvas: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 24,
          padding: isVertical ? 16 : 44,
        }}
      >
        <ClosureBracketFrame color={accent} size={32} padding={isVertical ? 24 : 38}>
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.heroPx * 0.9}
            textAlign="center"
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
        </ClosureBracketFrame>
        <div style={{ width: 64, height: 2, backgroundColor: accent }} />
        <BodyCopy text={resolved.subheadline} ctx={ctx} align="center" />
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 23. VerdictSummaryDossier
 * ============================================================================ */
export const VerdictSummaryDossier: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical, isRtl } = ctx;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <DossierSurface
        mood={template.defaultSpring}
        tiltDeg={template.tiltDeg}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 26 : 38}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <EyebrowTag label={resolved.eyebrow} direction={direction} accentColor={accent} />
            <div
              style={{
                padding: "4px 12px",
                border: `2px solid ${DOSSIER_PALETTE.investigationRed}`,
                color: DOSSIER_PALETTE.investigationRed,
                fontFamily: isRtl ? ctx.fonts.bodySans : ctx.fonts.dataMono,
                fontSize: 13,
                fontWeight: 700,
                rotate: "-3deg",
              }}
            >
              {isRtl ? "الخلاصة" : "VERDICT"}
            </div>
          </div>
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood={template.defaultSpring}
            fontSize={layout.typography.displayPx * 0.82}
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {resolved.items.slice(0, 3).map((item, idx) => (
              <div
                key={`v-${idx}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "10px 14px",
                  backgroundColor: "rgba(244,239,230,0.04)",
                  borderInlineStart: `3px solid ${accent}`,
                }}
              >
                <BodyCopy text={item} ctx={ctx} color={DOSSIER_PALETTE.warmIvory} />
              </div>
            ))}
          </div>
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 24. SideBySidePortraitPair
 * ============================================================================ */
export const SideBySidePortraitPair: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="red_thread">
      <div style={{ display: "flex", flexDirection: "column", gap: isVertical ? 18 : 26 }}>
        <MaskedKineticHeadline
          text={resolved.headline}
          direction={direction}
          mood={template.defaultSpring}
          fontSize={layout.typography.displayPx * 0.82}
          textAlign="center"
          emphasisWord={resolved.emphasisWord}
          emphasisColor={accent}
        />

        <div
          style={{
            display: "flex",
            flexDirection: isVertical ? "column" : "row",
            alignItems: "center",
            gap: isVertical ? 14 : 24,
          }}
        >
          <DossierSurface
            mood={template.defaultSpring}
            tiltDeg={-0.9}
            attachment="masking_tape_top"
            direction={direction}
            accentColor={accent}
            padding={14}
            style={{ flex: 1, width: "100%" }}
          >
            <GazeAlignedFrame direction={direction} textSide="end">
              <ArchivalMediaSlot
                mediaUrl={resolved.mediaUrl}
                focalPoint={resolved.focalPoint}
                alt={resolved.comparison.leftTitle}
                fallbackKind="portrait"
                accentColor={accent}
                direction={direction}
                height={isVertical ? 180 : 250}
              />
            </GazeAlignedFrame>
            <div style={{ paddingTop: 10 }}>
              <BodyCopy
                text={resolved.comparison.leftTitle}
                ctx={ctx}
                color={DOSSIER_PALETTE.warmIvory}
                align="center"
              />
            </div>
          </DossierSurface>

          <SymmetricVsBadge
            label={resolved.comparison.badge}
            direction={direction}
            accentColor={accent}
          />

          <DossierSurface
            mood={template.defaultSpring}
            tiltDeg={0.9}
            attachment="masking_tape_top"
            direction={direction}
            accentColor={accent}
            padding={14}
            style={{ flex: 1, width: "100%" }}
          >
            <GazeAlignedFrame direction={direction} textSide="start" mirrorArtworkTowardText>
              <ArchivalMediaSlot
                mediaUrl={resolved.mediaUrl}
                focalPoint={resolved.focalPoint}
                alt={resolved.comparison.rightTitle}
                fallbackKind="portrait"
                accentColor={DOSSIER_PALETTE.investigationRed}
                direction={direction}
                height={isVertical ? 180 : 250}
              />
            </GazeAlignedFrame>
            <div style={{ paddingTop: 10 }}>
              <BodyCopy
                text={resolved.comparison.rightTitle}
                ctx={ctx}
                color={accent}
                align="center"
              />
            </div>
          </DossierSurface>
        </div>
      </div>
    </DossierSceneShell>
  );
};

/* ============================================================================
 * 25. ClosingThesisPlate
 * ============================================================================ */
export const ClosingThesisPlate: DocumentaryArchetypeComponent = (props) => {
  const ctx = useSceneContext(props);
  const { template, direction } = props;
  const { layout, resolved, accent, isVertical } = ctx;

  return (
    <DossierSceneShell props={props} ctx={ctx} cueVariant="arrow">
      <DossierSurface
        mood="contemplative"
        tiltDeg={0}
        attachment={template.defaultAttachment}
        direction={direction}
        accentColor={accent}
        padding={isVertical ? 34 : 48}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 22,
            textAlign: "center",
          }}
        >
          <div
            dir="ltr"
            style={{
              fontFamily: ctx.fonts.dataMono,
              fontSize: 13,
              letterSpacing: "0.18em",
              color: accent,
            }}
          >
            {resolved.caseNumber
              ? `${resolved.chapterLabel} • ${resolved.caseNumber}`
              : resolved.chapterLabel}
          </div>
          <div style={{ width: "42%", height: 1, backgroundColor: accent, opacity: 0.6 }} />
          <MaskedKineticHeadline
            text={resolved.headline}
            direction={direction}
            mood="contemplative"
            fontSize={layout.typography.heroPx * 0.9}
            textAlign="center"
            emphasisWord={resolved.emphasisWord}
            emphasisColor={accent}
          />
          <BodyCopy
            text={resolved.quote}
            ctx={ctx}
            color={DOSSIER_PALETTE.warmIvory}
            align="center"
          />
          <div style={{ width: "26%", height: 1.5, backgroundColor: accent }} />
        </div>
      </DossierSurface>
    </DossierSceneShell>
  );
};

export const DOCUMENTARY_ARCHETYPE_MAP: Record<
  DocumentaryArchetypeId,
  DocumentaryArchetypeComponent
> = {
  DossierHeroTitle,
  EvidenceFileFolder,
  NewspaperArchiveCutout,
  BookReferenceStage,
  SymmetricSplitDuel,
  ThreeCardProximityGrid,
  TimelineChronicleStrip,
  MapCoordinateDossier,
  ArchivalPhotoPinboard,
  KeyStatMonolith,
  EditorialQuoteFrame,
  SubjectBriefCard,
  ProcessFlowChain,
  ChecklistEvidenceSheet,
  AnnotatedDocumentPage,
  CaseNumberIntroSlate,
  HeadlineCalloutBanner,
  TwoColumnEvidenceMatrix,
  HistoricalDateMarker,
  SourceCitationSlip,
  LayeredStackCards,
  MinimalBreatherCanvas,
  VerdictSummaryDossier,
  SideBySidePortraitPair,
  ClosingThesisPlate,
};
