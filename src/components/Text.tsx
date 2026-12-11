import React from 'react';
import { Text as RNText, type TextProps, type TextStyle } from 'react-native';
import { TYPE_SCALE, type TypeVariant } from '@/theme/typography';
import { useTheme } from '@/theme/ThemeProvider';
import { useColor, type ColorProp } from './useColor';

type Props = TextProps & { variant?: TypeVariant; color?: ColorProp; emphasized?: boolean; tabular?: boolean; align?: TextStyle['textAlign'] };

export function Text({ variant = 'bodyMedium', color = 'onSurface', emphasized, tabular, align, style, ...rest }: Props) {
  const { fontFamily } = useTheme();
  const c = useColor(color);
  const base = TYPE_SCALE[variant];
  return (
    <RNText
      {...rest}
      style={[base, { color: c, fontFamily }, emphasized && { fontWeight: Number(base.fontWeight) >= 500 ? '700' : '600' }, tabular && { fontVariant: ['tabular-nums'] }, align && { textAlign: align }, style]}
    />
  );
}
