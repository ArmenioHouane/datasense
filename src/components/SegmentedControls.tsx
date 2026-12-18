import React, { useEffect, useRef, useState } from 'react';
import { Animated, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { SHAPE } from '@/theme/tokens';
import { Touchable } from './Touchable';
import { Text } from './Text';
import { Icon, type IconName } from './icons/Icon';

export type Option<K extends string | number> = { key: K; label: string; icon?: IconName; testID?: string };

/** Connected button group (M3 Expressive). */
export function ConnectedButtonGroup<K extends string | number>({ options, value, onChange, style }: { options: Option<K>[]; value: K; onChange: (k: K) => void; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return (
    <View style={[{ flexDirection: 'row', gap: 2, marginBottom: 16 }, style]} accessibilityRole="tablist">
      {options.map((o, i) => {
        const on = o.key === value;
        const first = i === 0;
        const last = i === options.length - 1;
        const r = on ? { borderRadius: SHAPE.largeIncreased } : { borderTopLeftRadius: first ? SHAPE.largeIncreased : SHAPE.small, borderBottomLeftRadius: first ? SHAPE.largeIncreased : SHAPE.small, borderTopRightRadius: last ? SHAPE.largeIncreased : SHAPE.small, borderBottomRightRadius: last ? SHAPE.largeIncreased : SHAPE.small };
        return (
          <Touchable key={String(o.key)} testID={o.testID} accessibilityRole="tab" accessibilityLabel={o.label} accessibilityState={{ selected: on }} onPress={() => onChange(o.key)} style={[{ flex: 1, height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: on ? colors.primary : colors.surfaceContainer }, r]}>
            {o.icon ? <Icon name={o.icon} size={18} color={on ? colors.onPrimary : colors.onSurfaceVariant} /> : null}
            <Text variant="labelLarge" color={on ? 'onPrimary' : 'onSurfaceVariant'} numberOfLines={1}>
              {o.label}
            </Text>
          </Touchable>
        );
      })}
    </View>
  );
}

/** Tabs primárias com indicador animado. */
export function PrimaryTabs<K extends string | number>({ options, value, onChange }: { options: Option<K>[]; value: K; onChange: (k: K) => void }) {
  const { colors } = useTheme();
  const [layouts, setLayouts] = useState<Record<string, { x: number; w: number }>>({});
  const left = useRef(new Animated.Value(0)).current;
  const width = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const l = layouts[String(value)];
    if (!l) return;
    const w = Math.min(64, l.w - 16);
    Animated.parallel([Animated.spring(left, { toValue: l.x + (l.w - w) / 2, useNativeDriver: false, friction: 9 }), Animated.spring(width, { toValue: w, useNativeDriver: false, friction: 9 })]).start();
  }, [value, layouts, left, width]);
  const onLayout = (k: K) => (e: LayoutChangeEvent) => {
    const { x, width: w } = e.nativeEvent.layout;
    setLayouts((p) => ({ ...p, [String(k)]: { x, w } }));
  };
  return (
    <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.outlineVariant, marginHorizontal: -16, marginBottom: 16 }} accessibilityRole="tablist">
      {options.map((o) => (
        <View key={String(o.key)} style={{ flex: 1 }} onLayout={onLayout(o.key)}>
          <Touchable testID={o.testID} accessibilityRole="tab" accessibilityLabel={o.label} accessibilityState={{ selected: o.key === value }} onPress={() => onChange(o.key)} style={{ paddingTop: 14, paddingBottom: 12, alignItems: 'center' }}>
            <Text variant="titleSmall" color={o.key === value ? 'primary' : 'onSurfaceVariant'}>
              {o.label}
            </Text>
          </Touchable>
        </View>
      ))}
      <Animated.View style={{ position: 'absolute', bottom: -1, height: 3, borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: colors.primary, left, width }} />
    </View>
  );
}
