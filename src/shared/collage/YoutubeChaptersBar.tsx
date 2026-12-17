import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { YOUTUBE_SAFE_ZONE } from "./SafeZoneBox";
import { useTheme } from "./ThemeContext";
import type { SceneTiming, VideoChapterSpec, VideoSceneSpec } from "./types";

export interface DerivedChapterSegment {
  index: number;
  chapterNumber: number;
  title: string;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  startSceneIndex: number;
  bumperFrames: number;
}

const stripDiacritics = (text: string): string =>
  (text || "").replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "").trim();

export const deriveYoutubeChapters = (
  scenes: VideoSceneSpec[],
  sceneTimings: SceneTiming[],
  totalFrames: number,
  fps: number,
  explicitChapters?: VideoChapterSpec[],
): DerivedChapterSegment[] => {
  if (!scenes || scenes.length === 0) return [];

  const timingMap = new Map<string, SceneTiming>();
  for (const st of sceneTimings || []) {
    timingMap.set(st.sceneId, st);
  }

  const getTiming = (idx: number): { startFrame: number; endFrame: number; bumperFrames: number } => {
    const sc = scenes[idx];
    const found = timingMap.get(sc.id);
    if (found) {
      return {
        startFrame: found.startFrame,
        endFrame: found.endFrame,
        bumperFrames: found.bumperFrames ?? 0,
      };
    }
    const perScene = Math.max(1, Math.round(totalFrames / scenes.length));
    const sf = idx * perScene;
    const ef = idx === scenes.length - 1 ? totalFrames : Math.min(totalFrames, (idx + 1) * perScene);
    return { startFrame: sf, endFrame: ef, bumperFrames: 0 };
  };

  const segments: DerivedChapterSegment[] = [];
  let prevTitle = "";

  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const t = getTiming(i);
    const rawTitle = stripDiacritics(sc.chapterTitle || "");
    const explicitCh = explicitChapters?.find((c) => c.startSceneId === sc.id);
    const title = rawTitle || stripDiacritics(explicitCh?.title || "");
    const startsNew =
      i === 0 ||
      Boolean(sc.isChapterStart) ||
      Boolean(explicitCh) ||
      (title.length > 0 && title !== prevTitle);

    if (startsNew || segments.length === 0) {
      const chNum = sc.chapterNumber ?? explicitCh?.index ?? segments.length + 1;
      const resolvedTitle = title || `الفصل ${String(chNum).padStart(2, "0")}`;
      segments.push({
        index: segments.length,
        chapterNumber: chNum,
        title: resolvedTitle,
        startFrame: t.startFrame,
        endFrame: t.endFrame,
        durationFrames: Math.max(1, t.endFrame - t.startFrame),
        startSceneIndex: i,
        bumperFrames: i > 0 ? (t.bumperFrames > 0 ? t.bumperFrames : Math.round(1.0 * fps)) : 0,
      });
      prevTitle = resolvedTitle;
    } else {
      const last = segments[segments.length - 1];
      last.endFrame = Math.max(last.endFrame, t.endFrame);
      last.durationFrames = Math.max(1, last.endFrame - last.startFrame);
    }
  }

  return segments;
};

/**
 * Goal-Gradient Hypothesis: Sleek minimal bottom Chapters Progress Bar for 16:9 YouTube videos,
 * displaying all episode chapter titles with an animated active progress fill synced to the timeline.
 */
export const YoutubeChaptersBar: React.FC<{
  scenes: VideoSceneSpec[];
  sceneTimings: SceneTiming[];
  explicitChapters?: VideoChapterSpec[];
}> = ({ scenes, sceneTimings, explicitChapters }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const theme = useTheme();
  const isLandscape = width > height;

  const chapters = useMemo(
    () => deriveYoutubeChapters(scenes, sceneTimings, durationInFrames, fps, explicitChapters),
    [scenes, sceneTimings, durationInFrames, fps, explicitChapters],
  );

  if (!isLandscape || chapters.length < 2) {
    return null;
  }

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        position: "absolute",
        bottom: 14,
        left: YOUTUBE_SAFE_ZONE.left,
        right: YOUTUBE_SAFE_ZONE.right,
        display: "flex",
        alignItems: "stretch",
        gap: 10,
        padding: "8px 14px",
        borderRadius: 10,
        backgroundColor: "rgba(10, 10, 10, 0.78)",
        border: `1px solid rgba(255, 255, 255, 0.12)`,
        boxShadow: "0 10px 28px rgba(0, 0, 0, 0.55)",
        pointerEvents: "none",
        zIndex: 460,
      }}
    >
      {chapters.map((ch) => {
        const isCompleted = frame >= ch.endFrame;
        const isActive = frame >= ch.startFrame && frame < ch.endFrame;
        const fillPct = isCompleted
          ? 100
          : isActive
            ? interpolate(frame, [ch.startFrame, ch.endFrame], [0, 100], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
              })
            : 0;

        return (
          <div
            key={ch.index}
            style={{
              flex: chapters.length <= 6 ? "1 1 0" : Math.max(1, ch.durationFrames),
              minWidth: 0,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 5,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                minWidth: 0,
              }}
            >
              <span
                dir="ltr"
                style={{
                  unicodeBidi: "isolate",
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 13,
                  fontWeight: 700,
                  color: isActive ? theme.obsidian : isCompleted ? theme.gold : theme.muted,
                  backgroundColor: isActive ? theme.gold : "rgba(255,255,255,0.08)",
                  padding: "1px 6px",
                  borderRadius: 4,
                  fontVariantNumeric: "tabular-nums",
                  flexShrink: 0,
                }}
              >
                {String(ch.chapterNumber).padStart(2, "0")}
              </span>
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 15,
                  fontWeight: isActive ? 700 : 600,
                  lineHeight: 1.25,
                  color: isActive ? theme.parchment : isCompleted ? "rgba(243,239,230,0.82)" : theme.muted,
                  whiteSpace: "nowrap",
                }}
              >
                {ch.title}
              </span>
            </div>

            <div
              style={{
                width: "100%",
                height: 4,
                borderRadius: 99,
                backgroundColor: "rgba(255, 255, 255, 0.14)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${fillPct.toFixed(2)}%`,
                  height: "100%",
                  marginLeft: "auto",
                  borderRadius: 99,
                  background: isActive
                    ? `linear-gradient(270deg, ${theme.crimson}, ${theme.gold})`
                    : theme.gold,
                  opacity: isCompleted ? 0.72 : 1,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

/**
 * Unified 1.2s isolated chapter transition card (`ChapterTransitionCard`) between 16:9 chapters:
 * Inner typography cleanly clears BEFORE background dissolves out, eliminating transparent text bleed.
 */
export const ChapterTransitionCard: React.FC<{
  scenes: VideoSceneSpec[];
  sceneTimings: SceneTiming[];
  explicitChapters?: VideoChapterSpec[];
}> = ({ scenes, sceneTimings, explicitChapters }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const theme = useTheme();
  const isLandscape = width > height;

  const chapters = useMemo(
    () => deriveYoutubeChapters(scenes, sceneTimings, durationInFrames, fps, explicitChapters),
    [scenes, sceneTimings, durationInFrames, fps, explicitChapters],
  );

  if (!isLandscape || chapters.length < 2) {
    return null;
  }

  const fixedCardFrames = Math.round(0.9 * fps); // Unified 0.9s opaque transition card
  const activeBumper = chapters.find((ch) => {
    if (ch.index === 0 || ch.bumperFrames <= 0) return false;
    const clampedDur = Math.max(fixedCardFrames, Math.min(fixedCardFrames, ch.bumperFrames));
    return frame >= ch.startFrame && frame < ch.startFrame + clampedDur;
  });

  if (!activeBumper) return null;

  const bumperDur = fixedCardFrames;
  const localFrame = frame - activeBumper.startFrame;
  const bgFadeInEnd = Math.max(2, Math.round(0.14 * fps));
  const bgFadeOutStart = Math.max(bgFadeInEnd + 4, bumperDur - Math.round(0.18 * fps));

  const bgFadeIn = interpolate(localFrame, [0, bgFadeInEnd], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const bgFadeOut = interpolate(localFrame, [bgFadeOutStart, bumperDur], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const bgOpacity = Math.min(bgFadeIn, bgFadeOut);

  // Content fades in after background is opaque and clears strictly before bgFadeOutStart (zero transparent bleed)
  const contentFadeIn = interpolate(localFrame, [bgFadeInEnd, bgFadeInEnd + Math.max(3, Math.round(0.12 * fps))], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const contentFadeOut = interpolate(
    localFrame,
    [Math.max(bgFadeInEnd + 2, bgFadeOutStart - Math.round(0.16 * fps)), bgFadeOutStart],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const contentOpacity = Math.min(contentFadeIn, contentFadeOut);

  const pop = spring({
    frame: localFrame,
    fps,
    config: { damping: 14, stiffness: 210, mass: 0.75 },
  });
  const ruleWidthPct = interpolate(localFrame, [2, Math.max(10, Math.round(bumperDur * 0.55))], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });

  return (
    <AbsoluteFill
      data-component="ChapterTransitionCard"
      data-transition-sec="0.9"
      style={{
        backgroundColor: "#0A0B0D",
        backgroundImage: `radial-gradient(circle at 50% 48%, rgba(201, 168, 106, 0.14) 0%, #0A0B0D 72%)`,
        opacity: bgOpacity,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 24,
        zIndex: 700,
        pointerEvents: "none",
      }}
    >
      <div
        dir="rtl"
        lang="ar"
        style={{
          padding: "8px 26px",
          borderRadius: 6,
          backgroundColor: theme.crimson,
          border: `2px solid ${theme.gold}`,
          color: theme.parchment,
          fontFamily: ARABIC_FONT_FAMILIES.body,
          fontSize: 28,
          fontWeight: 700,
          opacity: contentOpacity,
          scale: `${(0.88 + pop * 0.12).toFixed(4)}`,
        }}
      >
        <span>الفصل </span>
        <span dir="ltr" style={{ unicodeBidi: "isolate", fontVariantNumeric: "tabular-nums" }}>
          {String(activeBumper.chapterNumber).padStart(2, "0")}
        </span>
      </div>

      <div
        dir="rtl"
        lang="ar"
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.display,
          fontSize: 70,
          fontWeight: 700,
          color: theme.parchment,
          textAlign: "center",
          maxWidth: 1320,
          lineHeight: 1.35,
          opacity: contentOpacity,
          translate: `0px ${((1 - pop) * 18).toFixed(1)}px`,
          textShadow: "0 8px 32px rgba(0, 0, 0, 0.85)",
        }}
      >
        {activeBumper.title}
      </div>

      <div
        style={{
          width: 480,
          height: 4,
          backgroundColor: "rgba(255,255,255,0.14)",
          borderRadius: 99,
          overflow: "hidden",
          opacity: contentOpacity,
        }}
      >
        <div
          style={{
            width: `${ruleWidthPct.toFixed(1)}%`,
            height: "100%",
            margin: "0 auto",
            background: `linear-gradient(90deg, ${theme.crimson}, ${theme.gold})`,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};

export const ChapterBumperOverlay = ChapterTransitionCard;
