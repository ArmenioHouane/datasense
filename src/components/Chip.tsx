import React, { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { alpha } from '@/theme/colors';
import { SHAPE } from '@/theme/tokens';
import { Text } from './Text';
import { Icon, type IconName } from './icons/Icon';

type ChipProps = { label: string; selected?: boolean; onPress?: () => void; icon?: IconName; count?: number; testID?: string };

/** Filter chip M3. Um só Pressable (sem camadas) para o conteúdo nunca ficar escondido ao selecionar. */
export function FilterChip({ label, selected, onPress, icon, count, testID }: ChipProps) {
  const { colors } = useTheme();
  const fg = selected ? colors.onSecondaryContainer : colors.onSurfaceVariant;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      android_ripple={{ color: alpha(colors.onSurface, 0.12) }}
      style={[styles.chip, selected ? { backgroundColor: colors.secondaryContainer, borderColor: colors.secondaryContainer, paddingLeft: 8 } : { borderColor: colors.outlineVariant }]}
    >
      {selected ? <Icon name="check" size={18} color={fg} /> : icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text variant="labelLarge" color={fg} numberOfLines={1}>
        {label}
      </Text>
      {count != null ? (
        <View style={[styles.count, { backgroundColor: selected ? colors.surfaceContainerLowest : colors.surfaceContainerHigh }]}>
          <Text variant="labelSmall" color={fg} tabular>
            {count}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Linha de chips com scroll horizontal; `selectedIndex` leva o chip selecionado para a vista. */
export function ChipRow({ children, style, selectedIndex }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; selectedIndex?: number }) {
  const ref = useRef<ScrollView>(null);
  const spots = useRef<Record<number, { x: number; w: number }>>({});
  const width = useRef(0);
  const reveal = (i: number | undefined) => {
    const s = i == null ? undefined : spots.current[i];
    if (s && width.current) ref.current?.scrollTo({ x: Math.max(0, s.x + s.w / 2 - width.current / 2), animated: true });
  };
  return (
    <ScrollView ref={ref} horizontal showsHorizontalScrollIndicator={false} fadingEdgeLength={24} onLayout={(e) => { width.current = e.nativeEvent.layout.width; reveal(selectedIndex); }} style={[{ marginHorizontal: -16, flexGrow: 0 }, style]} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
      {React.Children.toArray(children).map((c, i) => (
        <View key={i} onLayout={(e) => { spots.current[i] = { x: e.nativeEvent.layout.x, w: e.nativeEvent.layout.width }; if (i === selectedIndex) reveal(i); }}>
          {c}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chip: { height: 32, borderRadius: SHAPE.small, borderWidth: 1, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8, overflow: 'hidden' },
  count: { borderRadius: SHAPE.small, paddingHorizontal: 6, minWidth: 20, alignItems: 'center' },
});
