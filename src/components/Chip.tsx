import React from 'react';
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Touchable } from './Touchable';
import { Text } from './Text';
import { Icon, type IconName } from './icons/Icon';

type ChipProps = { label: string; selected?: boolean; onPress?: () => void; icon?: IconName; count?: number; testID?: string };

/** Filter chip M3. */
export function FilterChip({ label, selected, onPress, icon, count, testID }: ChipProps) {
  const { colors } = useTheme();
  return (
    <Touchable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!selected }} onPress={onPress} style={[styles.chip, selected ? { backgroundColor: colors.secondaryContainer, paddingLeft: 8 } : { borderWidth: 1, borderColor: colors.outlineVariant }]}>
      {selected ? <Icon name="check" size={18} color={colors.onSecondaryContainer} /> : icon ? <Icon name={icon} size={18} color={colors.onSurfaceVariant} /> : null}
      <Text variant="labelLarge" color={selected ? 'onSecondaryContainer' : 'onSurfaceVariant'}>
        {label}
      </Text>
      {count != null ? (
        <View style={[styles.count, { backgroundColor: selected ? colors.surfaceContainerLowest : colors.surfaceContainerHigh }]}>
          <Text variant="labelSmall" color={selected ? 'onSecondaryContainer' : 'onSurfaceVariant'} tabular>
            {count}
          </Text>
        </View>
      ) : null}
    </Touchable>
  );
}

export function ChipRow({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[{ marginHorizontal: -16, flexGrow: 0 }, style]} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chip: { height: 32, borderRadius: 8, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  count: { borderRadius: 8, paddingHorizontal: 6, minWidth: 20, alignItems: 'center' },
});
