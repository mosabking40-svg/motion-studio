/**
 * ACT Layout Contract Helpers (`src/stages/layoutContract.ts`).
 *
 * Guarantees active hero text and diagram bounding boxes NEVER intersect
 * the raised TikTok/Reels subtitle safe band (`bottom: 24%`, cleared above `y >= 1280`
 * on `1080x1920`) and NEVER clip outside viewport bounds `[0..width, 0..height]`.
 */

import type { ActLayoutContract } from "../shared/collage/types";

export const VERTICAL_CANVAS_W = 1080;
export const VERTICAL_CANVAS_H = 1920;
export const VERTICAL_TOP_SAFE_Y = 140;
export const VERTICAL_SUBTITLE_SAFE_Y = 1280;
export const VERTICAL_SIDE_SAFE_X = 64;

export interface ActRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function resolveActSafeBounds(
  width: number,
  height: number,
  contract?: ActLayoutContract | null,
): {
  stageBox: ActRect;
  textZoneY: number;
  subjectZone: ActLayoutContract["subject_zone"];
  textZone: ActLayoutContract["text_zone"];
  subtitleSafeTopY: number;
} {
  const isLandscape = width > height;
  const subtitleSafeTopY = isLandscape ? Math.round(height * 0.80) : VERTICAL_SUBTITLE_SAFE_Y;
  const topY = isLandscape ? 110 : VERTICAL_TOP_SAFE_Y;
  const sideX = isLandscape ? 96 : VERTICAL_SIDE_SAFE_X;
  const maxStageH = Math.max(240, subtitleSafeTopY - topY - 40);
  const stageBox: ActRect = {
    x: sideX,
    y: topY,
    width: Math.max(280, width - sideX * 2),
    height: maxStageH,
  };

  const subjectZone = contract?.subject_zone ?? "center";
  const textZone = contract?.text_zone ?? "bottom_safe";
  const textZoneY =
    textZone === "top"
      ? topY + 24
      : textZone === "center"
        ? topY + Math.round(maxStageH * 0.36)
        : Math.max(topY + 40, subtitleSafeTopY - 190);

  return {
    stageBox,
    textZoneY,
    subjectZone,
    textZone,
    subtitleSafeTopY,
  };
}

/**
 * Maps normalized diagram node coordinates `(x, y)` strictly inside ACT safe stage bounds
 * so labels pinned below each node NEVER enter the raised subtitle safe band (`y >= 1280` on 9:16).
 */
export function computeVectorNodeScreenRect(
  normX: number,
  normY: number,
  width: number,
  height: number,
  nodeSize = 112,
): { cx: number; cy: number; labelBox: ActRect; iconBox: ActRect } {
  const { stageBox, subtitleSafeTopY } = resolveActSafeBounds(width, height);
  const clampedX = Math.max(0.14, Math.min(0.86, Number.isFinite(normX) ? normX : 0.5));
  const clampedY = Math.max(0.18, Math.min(0.64, Number.isFinite(normY) ? normY : 0.42));

  const labelReserveH = 74;
  const cx = stageBox.x + clampedX * stageBox.width;
  const rawCy = stageBox.y + clampedY * (stageBox.height - labelReserveH);
  const maxCy = subtitleSafeTopY - labelReserveH - nodeSize * 0.5 - 24;
  const minCy = stageBox.y + nodeSize * 0.5 + 16;
  const cy = Math.max(minCy, Math.min(maxCy, rawCy));

  const iconBox: ActRect = {
    x: cx - nodeSize * 0.5,
    y: cy - nodeSize * 0.5,
    width: nodeSize,
    height: nodeSize,
  };
  const labelW = Math.min(260, stageBox.width * 0.34);
  const labelX = Math.max(stageBox.x, Math.min(stageBox.x + stageBox.width - labelW, cx - labelW * 0.5));
  const labelBox: ActRect = {
    x: labelX,
    y: cy + nodeSize * 0.5 + 10,
    width: labelW,
    height: 58,
  };

  return { cx, cy, iconBox, labelBox };
}

export function rectsIntersect(a: ActRect, b: ActRect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}
