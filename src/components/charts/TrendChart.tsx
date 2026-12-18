import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { SHAPE } from '@/theme/tokens';
import { haptics } from '@/utils/haptics';
import { useReducedMotion } from '@/utils/motion';
import { Text } from '../Text';
import { useColor, useResolve, type ColorProp } from '../useColor';
import { useTheme } from '@/theme/ThemeProvider';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export type TrendProjection = {
  /** Dias até acabar (a linha tracejada estende-se até lá, no máximo 14). */
  days: number;
  /** Consumo diário esperado (mesma unidade dos valores). */
  perDay: number;
  /** Texto de destaque, p. ex. «Acaba em ~3 dias». */
  label: string;
};

type Props = {
  values: number[];
  /** Rótulo de cada ponto (tooltip e eixo). */
  labels?: string[];
  height?: number;
  format?: (v: number) => string;
  color?: ColorProp;
  /** Linha de referência (p. ex. consumo diário ideal). */
  guide?: number;
  guideLabel?: string;
  projection?: TrendProjection | null;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

const PAD_X = 8;
const PAD_T = 10;
const PAD_B = 8;
const TIP_H = 28;

/** Gráfico de linha/área para séries diárias, com arrasto (scrub) e linha de projeção opcional. */
export function TrendChart({ values, labels, height = 140, format = (v) => String(Math.round(v * 100) / 100), color = 'primary', guide, guideLabel, projection, accessibilityLabel, style }: Props) {
  const { colors } = useTheme();
  const line = useColor(color);
  const resolve = useResolve();
  const reduced = useReducedMotion();
  const [w, setW] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const n = values.length;
  const extra = projection && n ? Math.min(14, Math.max(1, Math.ceil(projection.days))) : 0;
  const N = n + extra;
  const top = Math.max(...values, projection?.perDay ?? 0, guide ?? 0, 0.0001) * 1.12;
  const step = N > 1 && w ? (w - PAD_X * 2) / (N - 1) : 0;
  const X = (i: number) => PAD_X + i * step;
  const Y = (v: number) => PAD_T + (1 - Math.min(v, top) / top) * (height - PAD_T - PAD_B);

  const geo = useMemo(() => {
    if (!w || !n) return null;
    let d = '';
    let len = 0;
    values.forEach((v, i) => {
      const x = X(i);
      const y = Y(v);
      if (i) len += Math.hypot(x - X(i - 1), y - Y(values[i - 1]!));
      d += (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
    });
    const area = `${d}L${X(n - 1).toFixed(1)} ${height - PAD_B}L${X(0).toFixed(1)} ${height - PAD_B}Z`;
    const proj = extra ? `M${X(n - 1).toFixed(1)} ${Y(values[n - 1]!).toFixed(1)}L${X(N - 1).toFixed(1)} ${Y(projection!.perDay).toFixed(1)}` : '';
    return { d, area, len: Math.max(1, len), proj };
  }, [w, n, N, values, top, height, extra, projection?.perDay]); // eslint-disable-line react-hooks/exhaustive-deps

  // Entrada só ao montar (a linha desenha-se); mudanças de dados atualizam o traço sem recomeçar.
  const reveal = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      reveal.setValue(1);
      return undefined;
    }
    const a = Animated.timing(reveal, { toValue: 1, duration: 900, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: false });
    a.start();
    return () => a.stop();
  }, [reveal, reduced]);

  const live = useRef({ n, w, step });
  live.current = { n, w, step };
  const x0 = useRef(0);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (hide.current && clearTimeout(hide.current)), []);
  const idxAt = (x: number) => {
    const { n: nn, step: s } = live.current;
    return nn && s ? Math.max(0, Math.min(nn - 1, Math.round((x - PAD_X) / s))) : 0;
  };
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: (e) => {
        if (hide.current) clearTimeout(hide.current);
        x0.current = e.nativeEvent.locationX;
        haptics.tap();
        setSel(idxAt(x0.current));
      },
      onPanResponderMove: (_, g) => setSel(idxAt(x0.current + g.dx)),
      onPanResponderRelease: () => {
        hide.current = setTimeout(() => setSel(null), 2200);
      },
      onPanResponderTerminate: () => setSel(null),
    }),
  ).current;

  const peak = n ? values.reduce((b, v, i) => (v > values[b]! ? i : b), 0) : 0;
  const summary = accessibilityLabel ?? (n ? `Gráfico de linha com ${n} dias. Máximo ${format(values[peak]!)}${labels?.[peak] ? ` em ${labels[peak]}` : ''}.${projection ? ` ${projection.label}.` : ''}` : 'Gráfico de linha sem dados');
  const cx = sel != null ? X(sel) : 0;
  const axis = n > 1 && labels ? [0, Math.floor((n - 1) / 2), n - 1] : n === 1 && labels ? [0] : [];
  const gradId = useMemo(() => 'tg' + Math.random().toString(36).slice(2, 7), []);
  return (
    <View style={[style, { paddingTop: TIP_H }]} accessible accessibilityRole="image" accessibilityLabel={summary}>
      <View style={{ height }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
        {geo ? (
          <Svg width={w} height={height}>
            <Defs>
              <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={line} stopOpacity={0.32} />
                <Stop offset="1" stopColor={line} stopOpacity={0.02} />
              </LinearGradient>
            </Defs>
            <Line x1={PAD_X} x2={w - PAD_X} y1={height - PAD_B} y2={height - PAD_B} stroke={colors.outlineVariant} strokeWidth={1} />
            {guide != null ? <Line x1={PAD_X} x2={w - PAD_X} y1={Y(guide)} y2={Y(guide)} stroke={colors.warning} strokeWidth={1.5} strokeDasharray="5 4" /> : null}
            <AnimatedPath d={geo.area} fill={`url(#${gradId})`} opacity={reveal} />
            <AnimatedPath d={geo.d} stroke={line} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" strokeDasharray={`${geo.len} ${geo.len}`} strokeDashoffset={reveal.interpolate({ inputRange: [0, 1], outputRange: [geo.len, 0] }) as unknown as number} />
            {geo.proj ? <Path d={geo.proj} stroke={colors.warning} strokeWidth={2} strokeDasharray="2 6" strokeLinecap="round" fill="none" /> : null}
            {geo.proj ? <Circle cx={X(N - 1)} cy={Y(projection!.perDay)} r={4} fill={colors.warning} /> : null}
            <Circle cx={X(n - 1)} cy={Y(values[n - 1]!)} r={3.5} fill={line} />
            {sel != null ? (
              <>
                <Line x1={cx} x2={cx} y1={PAD_T} y2={height - PAD_B} stroke={colors.outline} strokeWidth={1} />
                <Circle cx={cx} cy={Y(values[sel]!)} r={5} fill={resolve(color)} stroke={colors.surfaceContainerLowest} strokeWidth={2} />
              </>
            ) : null}
          </Svg>
        ) : null}
        {n ? <View style={StyleSheet.absoluteFill} {...pan.panHandlers} /> : null}
        {sel != null && w ? (
          <View pointerEvents="none" style={{ position: 'absolute', top: -TIP_H, left: Math.min(Math.max(cx - 55, 0), Math.max(0, w - 110)), width: 110, alignItems: 'center', backgroundColor: colors.inverseSurface, borderRadius: SHAPE.small, paddingVertical: 3 }}>
            <Text variant="labelSmall" color="inverseOnSurface" tabular numberOfLines={1}>{labels?.[sel] ? `${labels[sel]} · ` : ''}{format(values[sel]!)}</Text>
          </View>
        ) : null}
      </View>
      {axis.length && w ? (
        <View style={{ height: 16, marginTop: 6 }}>
          {axis.map((i) => (
            <Text key={i} variant="labelSmall" color="onSurfaceVariant" style={{ position: 'absolute', left: Math.min(Math.max(X(i) - 24, 0), Math.max(0, w - 48)), width: 48, textAlign: 'center' }}>{labels![i]}</Text>
          ))}
        </View>
      ) : null}
      {guide != null && guideLabel ? <Text variant="labelSmall" color="warning" style={{ marginTop: 2 }}>- - {guideLabel}</Text> : null}
      {projection ? <Text variant="labelMedium" color="warning" style={{ marginTop: 6 }}>{projection.label}</Text> : null}
    </View>
  );
}
