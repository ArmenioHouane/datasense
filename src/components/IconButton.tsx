import React from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Touchable } from './Touchable';
import { Icon, type IconName } from './icons/Icon';
import type { ColorProp } from './useColor';

type Props = { icon: IconName; onPress?: () => void; accessibilityLabel: string; variant?: 'standard' | 'tonal' | 'filled'; color?: ColorProp; size?: number; filled?: boolean; style?: StyleProp<ViewStyle>; testID?: string; disabled?: boolean };

export function IconButton({ icon, onPress, accessibilityLabel, variant = 'standard', color, size = 48, filled, style, testID, disabled }: Props) {
  const { colors } = useTheme();
  const bg = variant === 'filled' ? colors.primary : variant === 'tonal' ? colors.surfaceContainer : 'transparent';
  const fg = color ?? (variant === 'filled' ? colors.onPrimary : colors.onSurfaceVariant);
  return (
    <Touchable testID={testID} disabled={disabled} accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.38 : 1 }, style]}>
      <Icon name={icon} size={variant === 'standard' ? 24 : 22} color={fg} filled={filled} />
    </Touchable>
  );
}
