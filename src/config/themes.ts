import { ATHAR_PALETTE } from "../visual_engine/theme";

export type ThemeId = "power" | "mind" | "habits";

export interface ThemeTokens {
  id: ThemeId;
  /** Primary deep background (canvas) */
  obsidian: string;
  /** Elevated dark charcoal/slate card surface */
  surface: string;
  /** Warm parchment / cream light card surface */
  parchment: string;
  /** Primary signal accent (warm red `#E04F33` / deep signal `#C83E37` / archival gold `#C9A86A`) */
  crimson: string;
  /** Secondary highlight accent (warm gold / brushed gold / warm cream-gold) */
  gold: string;
  /** High-contrast ink for text on light parchment/cream surfaces */
  ink: string;
  /** Muted secondary copy color */
  muted: string;
  /** Accent tuned for dark-mode Word-Pop active word glow */
  activeWordDark: string;
  /** Accent tuned for light-card highlights */
  activeWordLight: string;
  /** Radial primary spotlight tint */
  spotlightPrimary: string;
  /** Radial secondary warm spotlight tint */
  spotlightSecondary: string;
  /** Subtle archival tint overlay applied to documentary photo cutouts */
  photoTintOverlay: string;
  /** Glow shadow for active Word-Pop word */
  activeWordGlow: string;
}

export const THEMES: Record<ThemeId, ThemeTokens> = {
  power: {
    id: "power",
    obsidian: ATHAR_PALETTE.charcoal,
    surface: ATHAR_PALETTE.charcoalElevated,
    parchment: ATHAR_PALETTE.editorialInk,
    crimson: ATHAR_PALETTE.redInk,
    gold: ATHAR_PALETTE.gold,
    ink: ATHAR_PALETTE.archivalInk,
    muted: ATHAR_PALETTE.mutedInk,
    activeWordDark: "#F5C451",
    activeWordLight: "#991B1B",
    spotlightPrimary: ATHAR_PALETTE.redInkSoft,
    spotlightSecondary: ATHAR_PALETTE.goldSoft,
    photoTintOverlay: "rgba(200, 50, 40, 0.14)",
    activeWordGlow: "rgba(212, 164, 76, 0.40)",
  },
  mind: {
    id: "mind",
    obsidian: "#0A0B0D",
    surface: "#16191E",
    parchment: "#F3F0E8",
    crimson: "#E04F33",
    gold: "#C9A86A",
    ink: "#121417",
    muted: "#8E939C",
    activeWordDark: "#C9A86A",
    activeWordLight: "#C83E37",
    spotlightPrimary: "rgba(201, 168, 106, 0.22)",
    spotlightSecondary: "rgba(224, 79, 51, 0.16)",
    photoTintOverlay: "rgba(201, 168, 106, 0.14)",
    activeWordGlow: "rgba(201, 168, 106, 0.42)",
  },
  habits: {
    id: "habits",
    obsidian: "#0A0B0D",
    surface: "#14171C",
    parchment: "#F3F0E8",
    crimson: "#E04F33",
    gold: "#D8B97F",
    ink: "#121417",
    muted: "#8E939C",
    activeWordDark: "#C9A86A",
    activeWordLight: "#C83E37",
    spotlightPrimary: "rgba(201, 168, 106, 0.20)",
    spotlightSecondary: "rgba(224, 79, 51, 0.16)",
    photoTintOverlay: "rgba(201, 168, 106, 0.12)",
    activeWordGlow: "rgba(216, 185, 127, 0.40)",
  },
};

export function resolveTheme(themeId?: string | null): ThemeTokens {
  const key = (themeId || "").trim().toLowerCase();
  if (key === "mind" || key === "habits" || key === "power") {
    return THEMES[key];
  }
  return THEMES.power;
}
