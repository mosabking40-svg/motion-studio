import { TRACK_A_SAFE_ZONE } from "../types/studio";
import { ATHAR_PALETTE } from "../visual_engine/theme";

export interface BrandPalette {
  obsidian: string;
  parchment: string;
  gold: string;
  crimson: string;
  ink: string;
  muted: string;
}

export interface BrandFonts {
  display: string;
  accent: string;
  body: string;
}

export interface BrandCanvas {
  width: number;
  height: number;
  /** Default FPS for vertical 9:16 Shorts/TikTok/Reels (60fps silky-smooth motion) */
  fps: number;
  /** Default FPS for long-form 16:9 YouTube (30fps to prevent CI timeouts) */
  youtubeFps: number;
  stopMotionStep: number;
}

export interface TikTokSafeZone {
  top: number;
  bottom: number;
  right: number;
  left: number;
  protectedCaptionBottom: number;
}

export interface BrandConfig {
  channelName: string;
  channelHandle: string;
  logoPath: string;
  showWatermark: boolean;
  palette: BrandPalette;
  fonts: BrandFonts;
  canvas: BrandCanvas;
  tiktokSafeZone: TikTokSafeZone;
}

export const BRAND_CONFIG: BrandConfig = {
  channelName: "أَثَر",
  channelHandle: "@.athar953",
  logoPath: "",
  showWatermark: true,
  palette: {
    obsidian: ATHAR_PALETTE.charcoal,
    parchment: ATHAR_PALETTE.editorialInk,
    gold: ATHAR_PALETTE.gold,
    crimson: ATHAR_PALETTE.redInk,
    ink: ATHAR_PALETTE.archivalInk,
    muted: ATHAR_PALETTE.mutedInk,
  },
  fonts: {
    display: "Amiri",
    accent: "Aref Ruqaa",
    body: "IBM Plex Sans Arabic",
  },
  canvas: {
    width: 1080,
    height: 1920,
    fps: 60,
    youtubeFps: 30,
    stopMotionStep: 2,
  },
  tiktokSafeZone: {
    top: TRACK_A_SAFE_ZONE.top,
    bottom: TRACK_A_SAFE_ZONE.bottom,
    right: TRACK_A_SAFE_ZONE.right,
    left: TRACK_A_SAFE_ZONE.left,
    protectedCaptionBottom: Math.max(TRACK_A_SAFE_ZONE.bottom + 150, 490),
  },
};

/**
 * Scales the stop-motion jitter cadence so tactile film/paper texture keeps ~15fps cadence
 * whether the composition renders at 30fps or 60fps.
 */
export function getStopMotionStep(fps: number): number {
  const safeFps = Math.max(15, fps || BRAND_CONFIG.canvas.fps);
  return Math.max(1, Math.round((safeFps / 30) * BRAND_CONFIG.canvas.stopMotionStep));
}

/**
 * Resolves composition FPS dynamically:
 * - Vertical 9:16 Shorts / TikTok / Reels default to 60 FPS
 * - Long-form 16:9 YouTube defaults to 30 FPS (with optional 60fps override)
 */
export function resolvePlatformFps(
  platform?: string | null,
  explicitFps?: number | null,
): number {
  if (typeof explicitFps === "number" && Number.isFinite(explicitFps) && (explicitFps === 60 || explicitFps === 30)) {
    return explicitFps;
  }
  return (platform || "").trim().toLowerCase() === "youtube"
    ? BRAND_CONFIG.canvas.youtubeFps
    : BRAND_CONFIG.canvas.fps;
}
