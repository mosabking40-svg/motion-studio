import React, { createContext, useContext } from "react";
import { resolveTheme, type ThemeId, type ThemeTokens } from "../../config/themes";

const ThemeContext = createContext<ThemeTokens>(resolveTheme("power"));

export const ThemeProvider: React.FC<{
  themeId?: ThemeId | string | null;
  children: React.ReactNode;
}> = ({ themeId, children }) => {
  const theme = resolveTheme(themeId);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
};

export const useTheme = (): ThemeTokens => useContext(ThemeContext);
