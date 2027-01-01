import React from "react";
import { Video } from "@remotion/media";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES } from "../shared/collage/ArabicKineticText";
import { SafeImg, resolvePublicStaticFile } from "../shared/collage/SafeImg";
import { COLLAGE_PALETTE } from "../shared/collage/collage-engine/palette";
import type {
  MomentumDirection,
  TextBehindSubjectSpec,
  WordImpulseCue,
} from "../shared/collage/types";
import { DepthParallaxStage, type Depth3DMeta } from "./DepthParallaxStage";
import { EditorialSceneStage } from "./EditorialSceneStage";

export interface Blender3DMeta {
  enabled?: boolean;
  ready: boolean;
  archetype?:
    | "obsidian_hourglass"
    | "neural_synapse_core"
    | "domino_chain_reaction"
    | "golden_scale_balance"
    | "monolith_data_pillars"
    | "labyrinth_vault_door"
    | string;
  seed?: number;
  accent_palette?: string;
  hero_metric?: string | null;
  camera_style?: string;
  duration_frames?: number;
  video_url?: string | null;
  fallback_reason?: string;
}

export interface BlenderHeroStageProps {
  blenderMeta?: Blender3DMeta | null;
  /** Phase 2 Depth-Anything-V2 fallback metadata when `blenderMeta.ready !== true` */
  depthMeta?: Depth3DMeta | null;
  /** Original full-bleed editorial media URL fallback */
  fallbackMediaUrl?: string | null;
  durationFrames: number;
  sceneStartFrame?: number;
  accent?: "gold" | "crimson";
  seedKey?: string;
  /** Optional concise 1–3 word borderless Arabic super-tag strictly in upper zone (`top: 12%..22%`) */
  superTag?: string | null;
  focalX?: number;
  focalY?: number;
  entryMomentum?: MomentumDirection | string;
  wordImpulses?: ReadonlyArray<WordImpulseCue>;
  textBehindSubject?: TextBehindSubjectSpec | null;
}

function sanitizeUpperSuperTag(raw: string | null | undefined): string | null {
  const cleaned = String(raw || "")
    .replace(/[«»"'`()\[\]{}…]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 3) return null;
  return words.join(" ");
}

/**
 * Phase 3 Bespoke Ray-Traced 3D Hero Stage (`src/stages/BlenderHeroStage.tsx`).
 *
 * Plays headless Blender 4.2 LTS Cycles CPU rendered `1080x1920 @ 30fps` dark-luxury MP4
 * sequences at 100% full-bleed (`objectFit="cover"`, `muted` — matching `BrollCollageStage`)
 * with ZERO double blur (preserving native Cycles ray-traced motion blur and f/1.8 shallow DoF!).
 *
 * Graceful fallback: if `blenderMeta?.ready !== true` or `video_url` is missing, routes
 * seamlessly to Phase 2 `DepthParallaxStage` (or `EditorialSceneStage`).
 *
 * Upper safe zone: optional 1–3 word borderless Arabic super-tag sits strictly in `top: 12%..22%`
 * so it NEVER obscures the center 3D hero object or collides with `bottom: 24%` captions.
 */
export const BlenderHeroStage: React.FC<BlenderHeroStageProps> = ({
  blenderMeta,
  depthMeta,
  fallbackMediaUrl,
  durationFrames,
  sceneStartFrame = 0,
  accent = "gold",
  seedKey = "blender-hero",
  superTag = null,
  focalX = 0.5,
  focalY = 0.45,
  entryMomentum,
  wordImpulses,
  textBehindSubject = null,
}) => {
  const frame = useCurrentFrame();
  useVideoConfig();

  const videoRef =
    blenderMeta && blenderMeta.ready === true && blenderMeta.video_url
      ? String(blenderMeta.video_url).trim()
      : "";
  const resolvedVideo = videoRef ? resolvePublicStaticFile(videoRef) : undefined;

  // Automatic fail-safe fallback -> Phase 2 DepthParallaxStage -> EditorialSceneStage
  if (!resolvedVideo) {
    if (depthMeta && depthMeta.ready === true && depthMeta.fg_url && depthMeta.bg_inpaint_url) {
      return (
        <DepthParallaxStage
          depthMeta={depthMeta}
          fallbackMediaUrl={fallbackMediaUrl}
          durationFrames={durationFrames}
          sceneStartFrame={sceneStartFrame}
          accent={accent}
          seedKey={seedKey}
          entryMomentum={entryMomentum}
          wordImpulses={wordImpulses}
          textBehindSubject={textBehindSubject}
        />
      );
    }
    return (
      <EditorialSceneStage
        mediaUrl={fallbackMediaUrl || ""}
        alt="editorial fallback"
        durationFrames={durationFrames}
        sceneStartFrame={sceneStartFrame}
        seedKey={seedKey}
        accent={accent}
        focalX={focalX}
        focalY={focalY}
        entryMomentum={entryMomentum}
        wordImpulses={wordImpulses}
      />
    );
  }

  const safeTag = sanitizeUpperSuperTag(superTag);
  const tagFade = Math.min(1, Math.max(0.92, frame / 6));

  return (
    <AbsoluteFill
      data-component="BlenderHeroStage"
      data-archetype={String(blenderMeta?.archetype || "obsidian_hourglass")}
      data-video-src={videoRef}
      data-full-bleed="true"
      data-object-fit="cover"
      style={{
        backgroundColor: COLLAGE_PALETTE.canvasBase,
        overflow: "hidden",
      }}
    >
      {/* Full-bleed native Cycles CPU 3D MP4 (ZERO double blur, ZERO letterbox!) */}
      <Video
        src={resolvedVideo}
        muted
        objectFit="cover"
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
        }}
      />

      {/* Subtle top/bottom studio edge vignette keeping center 3D hero crisp & bright */}
      <div
        aria-hidden
        data-layer="blender-studio-vignette"
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          background:
            "linear-gradient(180deg, rgba(7,9,13,0.42) 0%, rgba(7,9,13,0) 24%, rgba(7,9,13,0) 70%, rgba(7,9,13,0.52) 100%)",
          zIndex: 1,
        }}
      />

      <SafeImg
        src="assets/static_vignette_overlay.png"
        alt=""
        fallback={null}
        aria-hidden
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          pointerEvents: "none",
          zIndex: 2,
        }}
      />

      {/* Optional borderless Arabic super-tag strictly in upper lane (top: 12%..22%) */}
      {safeTag ? (
        <div
          data-layer="blender-super-tag"
          data-safe-zone="upper-12-22pct"
          dir="rtl"
          lang="ar"
          style={{
            position: "absolute",
            top: "14%",
            left: "8%",
            right: "8%",
            display: "flex",
            justifyContent: "center",
            pointerEvents: "none",
            zIndex: 3,
            opacity: tagFade,
          }}
        >
          <span
            style={{
              padding: "8px 26px",
              borderRadius: 999,
              background:
                "radial-gradient(ellipse at center, rgba(11,13,18,0.56) 0%, rgba(11,13,18,0) 78%)",
              color: "#FAF6EE",
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: 52,
              fontWeight: 800,
              lineHeight: 1.15,
              textAlign: "center",
              textShadow:
                "0 6px 24px rgba(0,0,0,0.78), 0 0 28px rgba(212,168,67,0.22)",
            }}
          >
            {safeTag}
          </span>
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
