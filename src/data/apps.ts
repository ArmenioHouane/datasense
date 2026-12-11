import type { BrandName } from '@/components/icons/iconPaths';

/** Apps com ícone de marca (pacote Android → ícone e cor). As restantes usam o ícone genérico. */
export const KNOWN_APPS: Record<string, { brand: BrandName; bg: string; chart: string }> = {
  'com.zhiliaoapp.musically': { brand: 'tiktok', bg: '#000000', chart: 'onSurface' },
  'com.ss.android.ugc.trill': { brand: 'tiktok', bg: '#000000', chart: 'onSurface' },
  'com.google.android.youtube': { brand: 'youtube', bg: '#FF0000', chart: '#E53935' },
  'com.whatsapp': { brand: 'whatsapp', bg: '#25D366', chart: '#1E9E4A' },
  'com.whatsapp.w4b': { brand: 'whatsapp', bg: '#25D366', chart: '#1E9E4A' },
  'com.instagram.android': { brand: 'instagram', bg: '#DD2A7B', chart: '#A04BC8' },
  'com.facebook.katana': { brand: 'facebook', bg: '#1877F2', chart: '#1877F2' },
  'com.google.android.gm': { brand: 'gmail', bg: '#EA4335', chart: '#EA4335' },
  'org.telegram.messenger': { brand: 'telegram', bg: '#26A5E4', chart: '#26A5E4' },
};

const FALLBACK = ['#0B57D0', '#7A4FB5', '#006A60', '#8B5000', '#74777F'];

export function appStyle(packageName: string, index: number): { brand: BrandName | null; bg: string; chart: string } {
  const k = KNOWN_APPS[packageName];
  if (k) return k;
  const c = FALLBACK[index % FALLBACK.length]!;
  return { brand: null, bg: c, chart: c };
}
