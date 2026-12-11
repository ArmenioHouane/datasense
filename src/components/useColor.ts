import { useTheme } from '@/theme/ThemeProvider';
import type { ColorRole } from '@/theme/colors';

/** Aceita um papel de cor do tema ou uma cor literal. */
export type ColorProp = ColorRole | (string & {});

export function useColor(c: ColorProp): string {
  const { colors } = useTheme();
  return (colors as Record<string, string>)[c] ?? c;
}

export function useResolve() {
  const { colors } = useTheme();
  return (c: ColorProp) => (colors as Record<string, string>)[c] ?? c;
}

export type Tone = 'primary' | 'secondary' | 'tertiary' | 'error' | 'warning' | 'success' | 'teal' | 'neutral';

export const TONE: Record<Tone, [ColorRole, ColorRole]> = {
  primary: ['primaryContainer', 'onPrimaryContainer'],
  secondary: ['secondaryContainer', 'onSecondaryContainer'],
  tertiary: ['tertiaryContainer', 'onTertiaryContainer'],
  error: ['errorContainer', 'onErrorContainer'],
  warning: ['warningContainer', 'onWarningContainer'],
  success: ['successContainer', 'onSuccessContainer'],
  teal: ['tealContainer', 'onTealContainer'],
  neutral: ['surfaceContainerHigh', 'onSurfaceVariant'],
};
