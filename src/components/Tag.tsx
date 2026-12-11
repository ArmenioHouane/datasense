import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';
import { Icon, type IconName } from './icons/Icon';
import { TONE, type Tone } from './useColor';

type Props = { label: string; tone?: Tone | 'solid'; icon?: IconName; style?: StyleProp<ViewStyle>; /** Cor do conteúdo (fundo personalizado). */ color?: string };

export function Tag({ label, tone = 'neutral', icon, style, color }: Props) {
  const { colors } = useTheme();
  const [bg, base] = tone === 'solid' ? [colors.primary, colors.onPrimary] : [colors[TONE[tone][0]], colors[TONE[tone][1]]];
  const fg = color ?? base;
  return (
    <View style={[{ height: 24, borderRadius: 12, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', backgroundColor: bg }, style]}>
      {icon ? <Icon name={icon} size={14} color={fg} filled /> : null}
      <Text variant="labelMedium" color={fg} style={{ letterSpacing: 0.4 }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}
