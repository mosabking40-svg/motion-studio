import React, { createContext, useContext } from "react";
import { BRAND_CONFIG } from "../../config/brand";
import { resolveTheme, type ThemeId, type ThemeTokens } from "../../config/themes";

const ThemeContext = createContext<ThemeTokens>(resolveTheme("power"));
const ChannelHandleContext = createContext<string>(BRAND_CONFIG.channelHandle);

export const ThemeProvider: React.FC<{
  themeId?: ThemeId | string | null;
  channelHandle?: string | null;
  children: React.ReactNode;
}> = ({ themeId, channelHandle, children }) => {
  const theme = resolveTheme(themeId);
  const resolvedHandle =
    typeof channelHandle === "string" && channelHandle.trim()
      ? channelHandle.trim()
      : BRAND_CONFIG.channelHandle;
  return (
    <ThemeContext.Provider value={theme}>
      <ChannelHandleContext.Provider value={resolvedHandle}>
        {children}
      </ChannelHandleContext.Provider>
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeTokens => useContext(ThemeContext);
export const useChannelHandle = (): string => useContext(ChannelHandleContext);
