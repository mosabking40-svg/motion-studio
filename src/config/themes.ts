export type ThemeId = "power" | "mind" | "habits";

export interface ThemeTokens {
  id: ThemeId;
  /** Primary deep background (canvas) */
  obsidian: string;
  /** Elevated dark charcoal/slate card surface */
  surface: string;
  /** Ivory ink / warm parchment light text */
  parchment: string;
  /** Primary signal accent (Signal Red `#E04F33` / `#C83E37`) */
  crimson: string;
  /** Secondary highlight accent (Archival Gold `#C9A86A`) */
  gold: string;
  /** Emerald positive semantic accent */
  emerald: string;
  /** High-contrast dark ink */
  ink: string;
  /** Muted secondary copy color */
  muted: string;
  /** Accent tuned for dark-mode active word illumination */
  activeWordDark: string;
  /** Accent tuned for light-card highlights */
  activeWordLight: string;
  /** Radial primary spotlight tint */
  spotlightPrimary: string;
  /** Radial secondary warm spotlight tint */
  spotlightSecondary: string;
  /** Subtle archival tint overlay applied to documentary photos */
  photoTintOverlay: string;
  /** Glow shadow for active word */
  activeWordGlow: string;
}

export const THEMES: Record<ThemeId, ThemeTokens> = {
  power: {
    id: "power",
    obsidian: "#0A0B0D",
    surface: "#121417",
    parchment: "#F3F0E8",
    crimson: "#E04F33",
    gold: "#C9A86A",
    emerald: "#34C77B",
    ink: "#121417",
    muted: "#8E939C",
    activeWordDark: "#F5E6C4",
    activeWordLight: "#C83E37",
    spotlightPrimary: "rgba(224, 79, 51, 0.16)",
    spotlightSecondary: "rgba(201, 168, 106, 0.18)",
    photoTintOverlay: "rgba(201, 168, 106, 0.10)",
    activeWordGlow: "rgba(201, 168, 106, 0.36)",
  },
  mind: {
    id: "mind",
    obsidian: "#0A0B0D",
    surface: "#121417",
    parchment: "#F3F0E8",
    crimson: "#E04F33",
    gold: "#C9A86A",
    emerald: "#34C77B",
    ink: "#121417",
    muted: "#8E939C",
    activeWordDark: "#F5E6C4",
    activeWordLight: "#C83E37",
    spotlightPrimary: "rgba(201, 168, 106, 0.18)",
    spotlightSecondary: "rgba(224, 79, 51, 0.14)",
    photoTintOverlay: "rgba(201, 168, 106, 0.12)",
    activeWordGlow: "rgba(201, 168, 106, 0.38)",
  },
  habits: {
    id: "habits",
    obsidian: "#0A0B0D",
    surface: "#121417",
    parchment: "#F3F0E8",
    crimson: "#C83E37",
    gold: "#C9A86A",
    emerald: "#34C77B",
    ink: "#121417",
    muted: "#8E939C",
    activeWordDark: "#F5E6C4",
    activeWordLight: "#C83E37",
    spotlightPrimary: "rgba(201, 168, 106, 0.16)",
    spotlightSecondary: "rgba(200, 62, 55, 0.14)",
    photoTintOverlay: "rgba(201, 168, 106, 0.10)",
    activeWordGlow: "rgba(201, 168, 106, 0.36)",
  },
};

export function resolveTheme(themeId?: string | null): ThemeTokens {
  const key = (themeId || "").trim().toLowerCase();
  if (key === "mind" || key === "habits" || key === "power") {
    return THEMES[key];
  }
  return THEMES.power;
}
