import React, { createContext, useContext } from "react";
import { EDITORIAL_TOKENS, type ResolvedTrackBTheme } from "./types";

const DEFAULT_RESOLVED_THEME: ResolvedTrackBTheme = {
  bg: EDITORIAL_TOKENS.bg,
  bgGradient: EDITORIAL_TOKENS.bgGradient,
  card: EDITORIAL_TOKENS.card,
  cardElevated: EDITORIAL_TOKENS.cardElevated,
  border: EDITORIAL_TOKENS.border,
  gridLine: EDITORIAL_TOKENS.gridLine,
  crimson: EDITORIAL_TOKENS.crimson,
  crimsonMuted: EDITORIAL_TOKENS.crimsonMuted,
  gold: EDITORIAL_TOKENS.gold,
  goldMuted: EDITORIAL_TOKENS.goldMuted,
  teal: EDITORIAL_TOKENS.teal,
  textPrimary: EDITORIAL_TOKENS.textPrimary,
  textSecondary: EDITORIAL_TOKENS.textSecondary,
  textMuted: EDITORIAL_TOKENS.textMuted,
};

export const TrackBThemeContext = createContext<ResolvedTrackBTheme>(
  DEFAULT_RESOLVED_THEME
);

export const useTrackBTheme = (): ResolvedTrackBTheme =>
  useContext(TrackBThemeContext);

export const TrackBThemeProvider: React.FC<{
  theme: ResolvedTrackBTheme;
  children: React.ReactNode;
}> = ({ theme, children }) =>
  React.createElement(TrackBThemeContext.Provider, { value: theme }, children);
