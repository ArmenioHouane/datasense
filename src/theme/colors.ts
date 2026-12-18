/**
 * Papéis de cor Material 3 (Expressive) usados pelo DataSense.
 * “warning”, “success” e “teal” são papéis personalizados da app.
 */
export type ColorScheme = {
  primary: string; onPrimary: string; primaryContainer: string; onPrimaryContainer: string;
  secondaryContainer: string; onSecondaryContainer: string;
  tertiary: string; onTertiary: string; tertiaryContainer: string; onTertiaryContainer: string;
  error: string; errorContainer: string; onErrorContainer: string;
  flame: string;
  warning: string; warningContainer: string; onWarningContainer: string;
  success: string; successContainer: string; onSuccessContainer: string;
  teal: string; tealContainer: string; onTealContainer: string;
  background: string; surfaceContainerLowest: string; surfaceContainerLow: string; surfaceContainer: string; surfaceContainerHigh: string; surfaceContainerHighest: string;
  onSurface: string; onSurfaceVariant: string; outline: string; outlineVariant: string;
  inverseSurface: string; inverseOnSurface: string; inversePrimary: string; scrim: string; shadow: string;
};

export type ColorRole = keyof ColorScheme;

export const lightBase: ColorScheme = {
  primary: '#0B57D0', onPrimary: '#FFFFFF', primaryContainer: '#D8E2FF', onPrimaryContainer: '#001A41',
  secondaryContainer: '#DAE2F9', onSecondaryContainer: '#131C2B',
  tertiary: '#7A4FB5', onTertiary: '#FFFFFF', tertiaryContainer: '#EEDCFF', onTertiaryContainer: '#2A0B52',
  error: '#BA1A1A', errorContainer: '#FFDAD6', onErrorContainer: '#410002',
  flame: '#FF8A1F',
  warning: '#8B5000', warningContainer: '#FFDCBE', onWarningContainer: '#2D1600',
  success: '#146C2E', successContainer: '#C4EED0', onSuccessContainer: '#00210B',
  teal: '#006A60', tealContainer: '#C2F0E8', onTealContainer: '#00201C',
  background: '#F1F3F9', surfaceContainerLowest: '#FFFFFF', surfaceContainerLow: '#F7F8FD', surfaceContainer: '#EBEEF4', surfaceContainerHigh: '#E5E8EE', surfaceContainerHighest: '#DFE2E8',
  onSurface: '#1A1B20', onSurfaceVariant: '#44474F', outline: '#74777F', outlineVariant: '#C4C6D0',
  inverseSurface: '#2F3036', inverseOnSurface: '#F1F0F7', inversePrimary: '#ADC6FF', scrim: 'rgba(0,0,0,0.36)', shadow: '#000000',
};

export const darkBase: ColorScheme = {
  primary: '#ADC6FF', onPrimary: '#002E69', primaryContainer: '#004494', onPrimaryContainer: '#D8E2FF',
  secondaryContainer: '#3E4759', onSecondaryContainer: '#DAE2F9',
  tertiary: '#DCB8FF', onTertiary: '#41187A', tertiaryContainer: '#5A3290', onTertiaryContainer: '#F0DBFF',
  error: '#FFB4AB', errorContainer: '#93000A', onErrorContainer: '#FFDAD6',
  flame: '#FFA13D',
  warning: '#FFB95C', warningContainer: '#693C00', onWarningContainer: '#FFDCBE',
  success: '#8BD7A0', successContainer: '#005322', onSuccessContainer: '#A7F4BA',
  teal: '#80D5C8', tealContainer: '#005048', onTealContainer: '#A0F2E4',
  background: '#111318', surfaceContainerLowest: '#1E2126', surfaceContainerLow: '#191C20', surfaceContainer: '#24272D', surfaceContainerHigh: '#2B2E34', surfaceContainerHighest: '#34373D',
  onSurface: '#E2E2E9', onSurfaceVariant: '#C4C6D0', outline: '#8E9099', outlineVariant: '#44474F',
  inverseSurface: '#E2E2E9', inverseOnSurface: '#2F3036', inversePrimary: '#0B57D0', scrim: 'rgba(0,0,0,0.55)', shadow: '#000000',
};

type SeedRoles = Pick<ColorScheme, 'primary' | 'onPrimary' | 'primaryContainer' | 'onPrimaryContainer' | 'secondaryContainer' | 'onSecondaryContainer'>;
export type SeedId = 'blue' | 'green' | 'violet' | 'orange';

/** Sementes Material You. */
export const SEEDS: Record<SeedId, { label: string; swatch: string; light: SeedRoles; dark: SeedRoles }> = {
  blue: { label: 'Azul', swatch: '#0B57D0', light: { primary: '#0B57D0', onPrimary: '#FFFFFF', primaryContainer: '#D8E2FF', onPrimaryContainer: '#001A41', secondaryContainer: '#DAE2F9', onSecondaryContainer: '#131C2B' }, dark: { primary: '#ADC6FF', onPrimary: '#002E69', primaryContainer: '#004494', onPrimaryContainer: '#D8E2FF', secondaryContainer: '#3E4759', onSecondaryContainer: '#DAE2F9' } },
  green: { label: 'Verde', swatch: '#3A6A1E', light: { primary: '#3A6A1E', onPrimary: '#FFFFFF', primaryContainer: '#BBF294', onPrimaryContainer: '#072100', secondaryContainer: '#D9E7CB', onSecondaryContainer: '#131F0D' }, dark: { primary: '#A0D57B', onPrimary: '#123800', primaryContainer: '#225107', onPrimaryContainer: '#BBF294', secondaryContainer: '#3D4A36', onSecondaryContainer: '#D9E7CB' } },
  violet: { label: 'Violeta', swatch: '#6750A4', light: { primary: '#6750A4', onPrimary: '#FFFFFF', primaryContainer: '#EADDFF', onPrimaryContainer: '#21005D', secondaryContainer: '#E8DEF8', onSecondaryContainer: '#1D192B' }, dark: { primary: '#D0BCFF', onPrimary: '#381E72', primaryContainer: '#4F378B', onPrimaryContainer: '#EADDFF', secondaryContainer: '#4A4458', onSecondaryContainer: '#E8DEF8' } },
  orange: { label: 'Laranja', swatch: '#8F4C00', light: { primary: '#8F4C00', onPrimary: '#FFFFFF', primaryContainer: '#FFDCC2', onPrimaryContainer: '#2E1500', secondaryContainer: '#F2DFD1', onSecondaryContainer: '#251A11' }, dark: { primary: '#FFB77C', onPrimary: '#4D2600', primaryContainer: '#6D3900', onPrimaryContainer: '#FFDCC2', secondaryContainer: '#52443A', onSecondaryContainer: '#F2DFD1' } },
};

export function buildScheme(dark: boolean, seed: SeedId): ColorScheme {
  const base = dark ? darkBase : lightBase;
  return { ...base, ...(dark ? SEEDS[seed].dark : SEEDS[seed].light) };
}

function parseHex(h: string): [number, number, number] {
  const v = h.replace('#', '');
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

/** Mistura duas cores hex. */
export function mix(a: string, b: string, amountOfA: number): string {
  const pa = parseHex(a);
  const pb = parseHex(b);
  return '#' + [0, 1, 2].map((i) => Math.round(pa[i]! * amountOfA + pb[i]! * (1 - amountOfA)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function alpha(hex: string, a: number): string {
  if (!hex.startsWith('#')) return hex;
  const [r, g, b] = parseHex(hex);
  return `rgba(${r},${g},${b},${a})`;
}

/** Cinco níveis do mapa de calor: superfície → primário. */
export function heatScale(c: ColorScheme): [string, string, string, string, string] {
  return [c.surfaceContainerHigh, mix(c.primary, c.surfaceContainerLowest, 0.22), mix(c.primary, c.surfaceContainerLowest, 0.45), mix(c.primary, c.surfaceContainerLowest, 0.7), c.primary];
}
