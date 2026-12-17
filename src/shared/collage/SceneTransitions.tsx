import React from "react";
import { AbsoluteFill, interpolate, spring, useVideoConfig } from "remotion";
import { useTheme } from "./ThemeContext";
import type { TransitionKind, VideoSceneSpec } from "./types";

export const TRANSITION_SEQUENCE: TransitionKind[] = [
  "whip_pan",
  "light_leak",
  "paper_rip",
  "punch_zoom",
];

/**
 * Smooth 6-8 frame transition duration at 60fps for spring-eased cuts.
 */
export const getTransitionDurationFrames = (fps: number): number =>
  fps >= 50 ? 8 : 5;

/**
 * Alternates cleanly across all 4 documentary transition kinds and never repeats consecutive cuts.
 */
export const resolveSceneTransitionKind = (
  scene: VideoSceneSpec | undefined,
  sceneIndex: number,
  prevTransition: TransitionKind | null,
): TransitionKind => {
  if (sceneIndex <= 0) return "whip_pan";

  let preferred: TransitionKind;
  if (scene?.transition && TRANSITION_SEQUENCE.includes(scene.transition)) {
    preferred = scene.transition;
  } else {
    const id = (scene?.id ?? "").toLowerCase();
    const layout = (scene?.template ?? "").trim().toLowerCase();
    if (
      layout === "pause_dossier" ||
      layout === "book_reveal" ||
      id.includes("dossier") ||
      id.includes("book") ||
      id.includes("real-world")
    ) {
      preferred = "paper_rip";
    } else if (
      layout === "peak_quote" ||
      id.includes("quote") ||
      id.includes("peak") ||
      id.includes("philosoph")
    ) {
      preferred = "light_leak";
    } else if (
      layout === "comparison" ||
      layout === "stat_timeline" ||
      id.includes("twist") ||
      id.includes("tension") ||
      id.includes("blueprint")
    ) {
      preferred = "punch_zoom";
    } else {
      preferred = TRANSITION_SEQUENCE[(sceneIndex - 1) % TRANSITION_SEQUENCE.length];
    }
  }

  if (preferred === prevTransition) {
    const idx = TRANSITION_SEQUENCE.indexOf(preferred);
    return TRANSITION_SEQUENCE[(idx + 1) % TRANSITION_SEQUENCE.length];
  }
  return preferred;
};

/**
 * Wraps an entering scene with a lightweight 5-6 frame motion-blur / zoom / clip transition.
 * Zero CSS filter cost on all frames after the opening transition window.
 */
export const SceneTransitionWrapper: React.FC<{
  sceneIndex: number;
  transitionKind: TransitionKind;
  localFrame: number;
  children: React.ReactNode;
}> = ({ sceneIndex, transitionKind, localFrame, children }) => {
  const { fps } = useVideoConfig();
  const dur = getTransitionDurationFrames(fps);

  if (sceneIndex <= 0 || localFrame >= dur || localFrame < 0) {
    return <AbsoluteFill>{children}</AbsoluteFill>;
  }

  const rawT = interpolate(localFrame, [0, dur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const springT = spring({
    frame: localFrame,
    fps,
    durationInFrames: dur,
    config: { damping: 18, stiffness: 220, mass: 0.7 },
  });
  const easeOut = Math.max(0, Math.min(1, springT));
  const inv = 1 - easeOut;

  let transform = "translate3d(0px, 0px, 0px)";
  let filter: string | undefined;
  let clipPath: string | undefined;
  const opacity = interpolate(rawT, [0, 0.35, 1], [0.72, 0.96, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  if (transitionKind === "whip_pan") {
    const isHorizontal = sceneIndex % 2 === 1;
    const dx = isHorizontal ? inv * (sceneIndex % 4 === 1 ? 150 : -150) : 0;
    const dy = !isHorizontal ? inv * 120 : 0;
    transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px) scale(${(1.03 - easeOut * 0.03).toFixed(4)})`;
    const blurPx = inv * 5.8;
    filter = blurPx > 0.25 ? `blur(${blurPx.toFixed(2)}px)` : undefined;
  } else if (transitionKind === "punch_zoom") {
    const sc = 0.88 + easeOut * 0.12;
    transform = `translate3d(0px, 0px, 0px) scale(${sc.toFixed(4)})`;
    const blurPx = inv * 4.5;
    filter = blurPx > 0.25 ? `blur(${blurPx.toFixed(2)}px)` : undefined;
  } else if (transitionKind === "paper_rip") {
    const sweep = (easeOut * 112).toFixed(1);
    const tooth1 = Math.max(0, easeOut * 112 - 5).toFixed(1);
    const tooth2 = Math.min(100, easeOut * 112 + 3).toFixed(1);
    clipPath = `polygon(0% 0%, ${sweep}% 0%, ${tooth1}% 24%, ${tooth2}% 52%, ${tooth1}% 78%, ${sweep}% 100%, 0% 100%)`;
    transform = `translate3d(${(inv * 28).toFixed(1)}px, 0px, 0px)`;
    const blurPx = inv * 2.6;
    filter = blurPx > 0.25 ? `blur(${blurPx.toFixed(2)}px)` : undefined;
  } else if (transitionKind === "light_leak") {
    const sc = 1.045 - easeOut * 0.045;
    transform = `translate3d(${(inv * -18).toFixed(1)}px, 0px, 0px) scale(${sc.toFixed(4)})`;
    const blurPx = inv * 2.2;
    filter = blurPx > 0.25 ? `blur(${blurPx.toFixed(2)}px)` : undefined;
  }

  return (
    <AbsoluteFill
      style={{
        opacity,
        transform,
        filter,
        clipPath,
        willChange: "transform, opacity",
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

/**
 * Top transition accent overlay active ONLY during the 5-6 frame transition window.
 */
export const SceneTransitionOverlay: React.FC<{
  sceneIndex: number;
  transitionKind: TransitionKind;
  localFrame: number;
}> = ({ sceneIndex, transitionKind, localFrame }) => {
  const { fps } = useVideoConfig();
  const theme = useTheme();
  const dur = getTransitionDurationFrames(fps);

  if (sceneIndex <= 0 || localFrame < 0 || localFrame >= dur) {
    return null;
  }

  const rawT = interpolate(localFrame, [0, dur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const easeOut = 1 - Math.pow(1 - rawT, 2.4);

  if (transitionKind === "light_leak") {
    const leakAlpha = interpolate(rawT, [0, 0.35, 1], [0.15, 0.62, 0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    const shiftX = interpolate(rawT, [0, 1], [-22, 118]);
    return (
      <AbsoluteFill style={{ pointerEvents: "none", overflow: "hidden", zIndex: 35 }}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            opacity: leakAlpha,
            mixBlendMode: "screen",
            background: `radial-gradient(ellipse 68% 85% at ${shiftX.toFixed(1)}% 46%, rgba(245, 158, 11, 0.72) 0%, ${theme.crimson}88 38%, rgba(0, 0, 0, 0) 74%)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (transitionKind === "paper_rip") {
    const sweepGlow = interpolate(rawT, [0, 0.35, 1], [0.42, 0.22, 0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    const sweepX = easeOut * 100;
    return (
      <AbsoluteFill style={{ pointerEvents: "none", overflow: "hidden", zIndex: 35 }}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            opacity: sweepGlow,
            background: `radial-gradient(ellipse 32% 90% at ${sweepX.toFixed(1)}% 50%, ${theme.gold}44 0%, rgba(0, 0, 0, 0) 70%)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  // Brief velocity gleam for whip_pan / punch_zoom
  const streakAlpha = interpolate(rawT, [0, 0.3, 1], [0.34, 0.24, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <AbsoluteFill style={{ pointerEvents: "none", overflow: "hidden", zIndex: 35 }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          opacity: streakAlpha,
          background:
            transitionKind === "punch_zoom"
              ? `radial-gradient(circle at 50% 48%, rgba(255,255,255,0) 42%, ${theme.crimson}44 100%)`
              : `linear-gradient(90deg, rgba(0,0,0,0) 0%, ${theme.gold}30 48%, rgba(0,0,0,0) 100%)`,
        }}
      />
    </AbsoluteFill>
  );
};
