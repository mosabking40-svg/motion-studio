import React from "react";
import { useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { useCaptionLayer } from "./ArabicKineticText";

export const YOUTUBE_SAFE_ZONE = {
  top: 96,
  bottom: 78,
  left: 84,
  right: 84,
} as const;

export const SAFE_ZONE_BOUNDS = {
  top: BRAND_CONFIG.tiktokSafeZone.top,
  bottom: BRAND_CONFIG.tiktokSafeZone.bottom,
  left: BRAND_CONFIG.tiktokSafeZone.left,
  right: BRAND_CONFIG.tiktokSafeZone.right,
  width:
    BRAND_CONFIG.canvas.width -
    BRAND_CONFIG.tiktokSafeZone.left -
    BRAND_CONFIG.tiktokSafeZone.right,
  height:
    BRAND_CONFIG.canvas.height -
    BRAND_CONFIG.tiktokSafeZone.top -
    BRAND_CONFIG.tiktokSafeZone.bottom,
} as const;

export interface SafeZoneBoxProps {
  children: React.ReactNode;
  style?: React.CSSProperties;
  debugGuides?: boolean;
  dir?: "rtl" | "ltr";
  reserveCaptionZone?: boolean;
}

/**
 * Constrains all critical typography and focal UI inside TikTok's 9:16 safe bounds
 * (and >= 540px protected bottom caption zone during video playback) or YouTube's 16:9 margins.
 */
export const SafeZoneBox: React.FC<SafeZoneBoxProps> = ({
  children,
  style,
  debugGuides = false,
  dir = "rtl",
  reserveCaptionZone,
}) => {
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;
  const captionLayer = useCaptionLayer();
  const protectCaption = reserveCaptionZone ?? (!isLandscape && captionLayer.reserveCaptionZone);
  const baseZone = isLandscape ? YOUTUBE_SAFE_ZONE : BRAND_CONFIG.tiktokSafeZone;
  const requestedTop = typeof style?.paddingTop === "number" ? style.paddingTop : 0;
  const requestedBottom = typeof style?.paddingBottom === "number" ? style.paddingBottom : 0;
  const paddingTop = isLandscape ? style?.paddingTop : Math.max(baseZone.top, requestedTop);
  const paddingBottom = isLandscape
    ? style?.paddingBottom
    : Math.max(
        protectCaption ? Math.max(baseZone.bottom, 340) : baseZone.bottom,
        requestedBottom,
      );
  const paddingLeft = isLandscape ? (style?.paddingLeft ?? baseZone.left) : baseZone.left;
  const paddingRight = isLandscape ? (style?.paddingRight ?? baseZone.right) : baseZone.right;

  return (
    <div
      dir={dir}
      style={{
        position: "absolute",
        top: isLandscape ? baseZone.top : 0,
        bottom: isLandscape ? baseZone.bottom : 0,
        left: isLandscape ? baseZone.left : 0,
        right: isLandscape ? baseZone.right : 0,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        alignItems: "center",
        boxSizing: "border-box",
        overflow: protectCaption ? "hidden" : undefined,
        border: debugGuides ? "2px dashed rgba(234, 179, 8, 0.55)" : undefined,
        ...style,
        paddingTop,
        paddingBottom,
        paddingLeft,
        paddingRight,
      }}
    >
      {children}
    </div>
  );
};
