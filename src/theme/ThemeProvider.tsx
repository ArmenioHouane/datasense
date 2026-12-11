import React, { createContext, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';
import { buildScheme, heatScale, type ColorScheme } from './colors';
import { FONT_FAMILY } from './typography';
import { useSessionStore } from '@/store/session';

export type Theme = { dark: boolean; colors: ColorScheme; heat: [string, string, string, string, string]; fontFamily: string | undefined };

const ThemeContext = createContext<Theme | null>(null);

/** O tema vem das definições da conta (sincronizadas com o servidor); sem sessão segue o sistema. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const settings = useSessionStore((s) => s.settings);
  const mode = settings?.theme ?? 'system';
  const seed = settings?.seed ?? 'blue';
  const brandFont = settings?.brandFont ?? false;
  const value = useMemo<Theme>(() => {
    const dark = mode === 'dark' || (mode === 'system' && system === 'dark');
    const colors = buildScheme(dark, seed);
    return { dark, colors, heat: heatScale(colors), fontFamily: brandFont ? FONT_FAMILY.brand : FONT_FAMILY.system };
  }, [mode, seed, system, brandFont]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  const t = useContext(ThemeContext);
  if (!t) throw new Error('useTheme deve ser usado dentro de <ThemeProvider>');
  return t;
}
