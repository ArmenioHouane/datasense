import React from 'react';
import { View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Icon } from './icons/Icon';

export function Radio({ selected }: { selected: boolean }) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="radio" accessibilityState={{ checked: selected }} style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: selected ? colors.primary : colors.onSurfaceVariant, alignItems: 'center', justifyContent: 'center' }}>
      {selected ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary }} /> : null}
    </View>
  );
}

export function Checkbox({ checked }: { checked: boolean }) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="checkbox" accessibilityState={{ checked }} style={{ width: 18, height: 18, borderRadius: 2, borderWidth: checked ? 0 : 2, borderColor: colors.onSurfaceVariant, backgroundColor: checked ? colors.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
      {checked ? <Icon name="check" size={16} color={colors.onPrimary} /> : null}
    </View>
  );
}
