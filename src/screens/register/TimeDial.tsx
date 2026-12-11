import React from 'react';
import { Pressable, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from '@/components';

const SIZE = 256;
const C = SIZE / 2;
const OUTER: [number, number][] = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => [h, 100]);
const INNER: [number, number][] = [0, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23].map((h) => [h, 64]);
const MINUTES: [number, number][] = Array.from({ length: 12 }, (_, i) => [i * 5, 100]);

/** Mostrador do time picker M3 (24 h em dois anéis; minutos de 5 em 5). */
export function TimeDial({ mode, value, onSelect }: { mode: 'h' | 'm'; value: number; onSelect: (v: number) => void }) {
  const { colors } = useTheme();
  const items = mode === 'h' ? [...OUTER, ...INNER] : MINUTES;
  let hand = { len: 100, ang: 0 };
  const nodes = items.map(([v, r], i) => {
    const k = i % 12;
    const a = k * 30;
    const rad = ((a - 90) * Math.PI) / 180;
    const on = mode === 'h' ? v === value : Math.round(value / 5) % 12 === k;
    if (on) hand = { len: r, ang: a };
    return (
      <Pressable key={`${mode}${v}`} testID={`dial-${mode}${v}`} accessibilityRole="button" accessibilityLabel={mode === 'h' ? `${v} horas` : `${v} minutos`} onPress={() => onSelect(v)} style={{ position: 'absolute', left: C + r * Math.cos(rad) - 22, top: C + r * Math.sin(rad) - 22, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', zIndex: 2 }}>
        <Text variant={r < 100 ? 'bodySmall' : 'bodyLarge'} color={on ? 'onPrimary' : r < 100 ? 'onSurfaceVariant' : 'onSurface'} tabular>{mode === 'h' ? (v === 0 ? '00' : v) : String(v).padStart(2, '0')}</Text>
      </Pressable>
    );
  });
  return (
    <View style={{ width: SIZE, height: SIZE, borderRadius: C, backgroundColor: colors.surfaceContainerHigh, alignSelf: 'center' }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: C - 1, top: C, width: 2, height: hand.len, backgroundColor: colors.primary, transformOrigin: 'top', transform: [{ rotate: `${hand.ang + 180}deg` }] }}>
        <View style={{ position: 'absolute', bottom: -24, left: -23, width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary }} />
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: C - 4, top: C - 4, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary }} />
      {nodes}
    </View>
  );
}
