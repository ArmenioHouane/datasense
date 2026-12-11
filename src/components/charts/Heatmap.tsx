import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, View, type LayoutChangeEvent } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from '../Text';
import { Icon } from '../icons/Icon';

export const HEAT_DAYS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
export const HEAT_DAYS_LONG = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];

/** Nível 0–4 para a escala de cor. */
export function heatLevel(v: number): 0 | 1 | 2 | 3 | 4 {
  return v <= 0 ? 0 : v < 0.3 ? 1 : v < 0.5 ? 2 : v < 0.75 ? 3 : 4;
}

type Props = {
  /** 7 linhas (segunda → domingo) × 24 colunas, valores 0–1. */
  cells: number[][];
  peak: { day: number; hour: number } | null;
  todayRow?: number;
  /** Hora corrente (célula de «agora»), só na semana atual. */
  nowCell?: { day: number; hour: number } | null;
  /** Hora em que mais poupaste face à semana anterior (chama verde). */
  saving?: { day: number; hour: number } | null;
  selected: { day: number; hour: number } | null;
  onSelect: (day: number, hour: number) => void;
  tooltip?: string | null;
};

const PEAK_FLAME = '#FF8A1F';
const LABEL_W = 22;
const GAP = 2;

/** Mapa de calor 7 × 24 com 5 níveis do primário, pico assinalado e tooltip. */
export function Heatmap({ cells, peak, todayRow, nowCell, saving, selected, onSelect, tooltip }: Props) {
  const { colors, heat } = useTheme();
  const [w, setW] = useState(0);
  const cell = w ? (w - LABEL_W - GAP * 23) / 24 : 0;
  const rowH = Math.max(cell, 16);
  const fade = useRef(new Animated.Value(0)).current;
  // O foguinho do pico «respira» algumas vezes e fica quieto: dá vida ao mapa sem distrair.
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }), Animated.timing(pulse, { toValue: 0, duration: 900, useNativeDriver: true })]), { iterations: 4 });
    a.start();
    return () => a.stop();
  }, [pulse]);
  useEffect(() => {
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 450, useNativeDriver: true }).start();
  }, [cells, fade]);
  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} accessibilityLabel="Mapa de horas: consumo por dia e hora">
      {cell > 0 ? (
        <Animated.View style={{ opacity: fade }}>
          <View style={{ flexDirection: 'row', marginLeft: LABEL_W, height: 16 }}>
            {[0, 6, 12, 18].map((h) => (
              <Text key={h} variant="labelSmall" color="onSurfaceVariant" style={{ position: 'absolute', left: h * (cell + GAP), fontSize: 10 }}>{h}h</Text>
            ))}
          </View>
          {cells.map((row, d) => (
            <View key={d} style={{ flexDirection: 'row', alignItems: 'center', marginTop: GAP, height: rowH }}>
              <Text variant="labelSmall" color={d === todayRow ? 'primary' : 'onSurfaceVariant'} emphasized={d === todayRow} style={{ width: LABEL_W }}>{HEAT_DAYS[d]}</Text>
              {row.map((v, h) => {
                const isSel = selected?.day === d && selected?.hour === h;
                const isPeak = peak?.day === d && peak?.hour === h;
                const isSaving = !isPeak && saving?.day === d && saving?.hour === h;
                const isNow = nowCell?.day === d && nowCell?.hour === h;
                return (
                  <Pressable key={h} onPress={() => onSelect(d, h)} hitSlop={1} accessibilityLabel={`${HEAT_DAYS_LONG[d]} ${h}h`} style={{ width: cell, height: cell, marginLeft: h ? GAP : 0, borderRadius: Math.max(2, cell * 0.22), backgroundColor: heat[heatLevel(v)], alignItems: 'center', justifyContent: 'center', borderWidth: isSel || isNow ? 2 : 0, borderColor: isSel ? colors.tertiary : colors.primary, transform: isSel ? [{ scale: 1.18 }] : undefined, zIndex: isSel ? 2 : 0 }}>
                    {isPeak ? (
                      <Animated.View style={{ transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.15] }) }] }}>
                        <Icon name="flame" size={Math.max(10, cell * 0.95)} color={PEAK_FLAME} filled />
                      </Animated.View>
                    ) : isSaving ? (
                      <Icon name="flame" size={Math.max(10, cell * 0.95)} color={colors.success} filled />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
          {selected && tooltip ? (
            <View pointerEvents="none" style={{ position: 'absolute', top: 16 + selected.day * (rowH + GAP) + GAP + (rowH - cell) / 2 - 30, left: Math.min(Math.max(LABEL_W + selected.hour * (cell + GAP) + cell / 2 - 36, 0), w - 72), width: 72, alignItems: 'center', backgroundColor: colors.inverseSurface, borderRadius: 4, paddingVertical: 4 }}>
              <Text variant="bodySmall" color="inverseOnSurface" tabular>{tooltip}</Text>
            </View>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

export function HeatLegend() {
  const { heat } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Text variant="labelSmall" color="onSurfaceVariant">Menos</Text>
      {heat.map((c, i) => (
        <View key={i} style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: c }} />
      ))}
      <Text variant="labelSmall" color="onSurfaceVariant">Mais</Text>
    </View>
  );
}
