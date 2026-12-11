import React from 'react';
import { ActivityIndicator, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { alpha } from '@/theme/colors';
import { Touchable } from './Touchable';
import { Text } from './Text';
import { Icon, type IconName } from './icons/Icon';

export type ButtonVariant = 'filled' | 'tonal' | 'outlined' | 'text' | 'error' | 'warning';

type Props = {
  label: string; onPress?: () => void; variant?: ButtonVariant; size?: 'small' | 'medium'; icon?: IconName; trailingIcon?: IconName;
  disabled?: boolean; loading?: boolean; fullWidth?: boolean; style?: StyleProp<ViewStyle>; testID?: string;
  /** Substitui a cor do conteúdo (ex.: ação destrutiva num diálogo). */
  color?: string;
};

/** Botão M3 Expressive: cápsula que “achata” ao pressionar. */
export function Button({ label, onPress, variant = 'filled', size = 'medium', icon, trailingIcon, disabled, loading, fullWidth, style, testID, color }: Props) {
  const { colors } = useTheme();
  const h = size === 'small' ? 40 : 56;
  const [bg, fg] = ({ filled: [colors.primary, colors.onPrimary], tonal: [colors.secondaryContainer, colors.onSecondaryContainer], outlined: ['transparent', colors.onSurfaceVariant], text: ['transparent', colors.primary], error: [colors.error, colors.onErrorContainer], warning: [colors.warning, colors.warningContainer] } as const)[variant];
  const fgc = color ?? fg;
  const off = disabled || loading;
  return (
    <Touchable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={onPress}
      disabled={off}
      rippleColor={alpha(fgc, 0.16)}
      pressedStyle={{ transform: [{ scaleX: 0.98 }] }}
      style={[styles.base, { height: h, borderRadius: h / 2, paddingHorizontal: variant === 'text' ? 12 : size === 'small' ? 16 : 24, backgroundColor: bg, opacity: disabled ? 0.38 : 1 }, variant === 'outlined' && { borderWidth: 1, borderColor: colors.outlineVariant }, fullWidth && { alignSelf: 'stretch' }, style]}
    >
      {loading ? <ActivityIndicator color={fgc} size="small" /> : icon ? <Icon name={icon} size={size === 'small' ? 18 : 20} color={fgc} /> : null}
      <Text variant={size === 'small' ? 'labelLarge' : 'titleMedium'} color={fgc} numberOfLines={1}>
        {label}
      </Text>
      {trailingIcon && !loading ? <Icon name={trailingIcon} size={20} color={fgc} /> : null}
    </Touchable>
  );
}

const styles = StyleSheet.create({ base: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 } });
