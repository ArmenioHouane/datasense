/** Formas (raios em dp) — Material 3 Expressive. */
export const SHAPE = { none: 0, extraSmall: 4, small: 8, medium: 12, large: 16, largeIncreased: 20, extraLarge: 28, listOuter: 24, listInner: 6, full: 999 } as const;
export const SPACE = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;
export const MOTION = { short: 150, medium: 300, long: 450, sheetIn: 500, sheetOut: 280 } as const;
export const MIN_TOUCH = 48;
/** Identidade das operadoras (fixa); `light`/`dark` são os pares ícone/fundo dos chips em cada tema. */
export const OPERATOR_BRAND = {
  vodacom: { brand: '#E60000', light: { fg: '#B3261E', bg: '#FFDAD6' }, dark: { fg: '#FFB4AB', bg: '#93000A' } },
  movitel: { brand: '#F7A600', light: { fg: '#8B5000', bg: '#FFE0B2' }, dark: { fg: '#FFB95C', bg: '#693C00' } },
  tmcel: { brand: '#0072BC', light: { fg: '#001A41', bg: '#D8E2FF' }, dark: { fg: '#ADC6FF', bg: '#00419E' } },
} as const;
