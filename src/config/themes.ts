export type ThemeId = "power" | "mind" | "habits";

export interface ThemeTokens {
  id: ThemeId;
  /** Primary deep background (canvas) */
  obsidian: string;
  /** Elevated dark charcoal/slate card surface */
  surface: string;
  /** Warm parchment / cream light card surface */
  parchment: string;
  /** Primary accent (crimson red / steel blue / emerald green) */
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
    obsidian: "#0A0A0A",
    surface: "#141311",
    parchment: "#F3EFE6",
    crimson: "#B91C1C",
    gold: "#C99A2E",
    ink: "#141414",
    muted: "#A3A3A3",
    activeWordDark: "#F5C451",
    activeWordLight: "#991B1B",
    spotlightPrimary: "rgba(185, 28, 28, 0.20)",
    spotlightSecondary: "rgba(201, 154, 46, 0.18)",
    photoTintOverlay: "rgba(185, 28, 28, 0.14)",
    activeWordGlow: "rgba(245, 196, 81, 0.40)",
  },
  mind: {
    id: "mind",
    obsidian: "#080D16",
    surface: "#111927",
    parchment: "#EEF2F6",
    crimson: "#4A89B8",
    gold: "#D4A843",
    ink: "#0F172A",
    muted: "#94A3B8",
    activeWordDark: "#D4A843",
    activeWordLight: "#1E4E79",
    spotlightPrimary: "rgba(74, 137, 184, 0.24)",
    spotlightSecondary: "rgba(212, 168, 67, 0.19)",
    photoTintOverlay: "rgba(74, 137, 184, 0.16)",
    activeWordGlow: "rgba(212, 168, 67, 0.42)",
  },
  habits: {
    id: "habits",
    obsidian: "#090D0B",
    surface: "#141916",
    parchment: "#F5EFE2",
    crimson: "#109668",
    gold: "#E2C892",
    ink: "#121A15",
    muted: "#9CA8A0",
    activeWordDark: "#34D399",
    activeWordLight: "#065F46",
    spotlightPrimary: "rgba(16, 150, 104, 0.22)",
    spotlightSecondary: "rgba(226, 200, 146, 0.18)",
    photoTintOverlay: "rgba(16, 150, 104, 0.14)",
    activeWordGlow: "rgba(52, 211, 153, 0.38)",
  },
};

export function resolveTheme(themeId?: string | null): ThemeTokens {
  const key = (themeId || "").trim().toLowerCase();
  if (key === "mind" || key === "habits" || key === "power") {
    return THEMES[key];
  }
  return THEMES.power;
}
