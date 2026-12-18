import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useTheme } from '@/theme/ThemeProvider';
import { SHAPE } from '@/theme/tokens';
import { haptics } from '@/utils/haptics';
import { useReducedMotion } from '@/utils/motion';
import { Text } from '../Text';
import { useResolve, type ColorProp } from '../useColor';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const EASE = Easing.bezier(0.2, 0.8, 0.2, 1);

type Seg = { start: number; len: number; round: boolean };

/** Posição (px ao longo da circunferência) e comprimento de cada segmento; os muito curtos usam pontas planas. */
function layoutSegs(values: number[], C: number, stroke: number): Seg[] {
  const total = values.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0) return [];
  const gapPx = Math.max(3, stroke * 0.35);
  let acc = 0;
  return values.map((raw) => {
    const arc = (Math.max(0, raw) / total) * C;
    // Pontas redondas acrescentam stroke/2 de cada lado: só cabem em segmentos largos (senão sobrepõem os vizinhos).
    const round = arc > stroke + gapPx + 2;
    const len = arc <= 0 ? 0.001 : round ? arc - gapPx - stroke : Math.max(1.5, arc - gapPx);
    const start = acc + (arc - len) / 2;
    acc += arc;
    return { start, len, round };
  });
}

type DonutProps = {
  values: number[];
  colors: ColorProp[];
  size?: number;
  stroke?: number;
  children?: React.ReactNode;
  /** Nome de cada segmento (centro ao tocar e resumo de acessibilidade). */
  labels?: string[];
  /** Formata o valor mostrado no centro ao selecionar um segmento. */
  format?: (v: number) => string;
  onSelect?: (index: number | null) => void;
  accessibilityLabel?: string;
};

/** Donut com segmentos separados, tocável: tocar num segmento destaca-o e mostra o nome e o valor no centro. */
export function Donut({ values, colors, size = 128, stroke = 14, children, labels, format = (v) => String(Math.round(v * 100) / 100), onSelect, accessibilityLabel }: DonutProps) {
  const resolve = useResolve();
  const { colors: theme } = useTheme();
  const reduced = useReducedMotion();
  const r = size / 2 - stroke / 2 - 2;
  const C = 2 * Math.PI * r;
  const total = values.reduce((a, b) => a + Math.max(0, b), 0);
  const key = values.join(',');
  const segs = React.useMemo(() => layoutSegs(values, C, stroke), [key, C, stroke]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState<number | null>(null);

  // Um par de valores animados por segmento: ao mudar, deslizam do estado atual para o novo (entrada só no mount).
  const pool = useRef<{ start: Animated.Value; len: Animated.Value }[]>([]);
  const entered = useRef(false);
  while (pool.current.length < segs.length) {
    const s = segs[pool.current.length]!;
    pool.current.push({ start: new Animated.Value(s.start), len: new Animated.Value(0) });
  }
  useEffect(() => {
    const anims: Animated.CompositeAnimation[] = [];
    pool.current.forEach((p, i) => {
      const s = segs[i] ?? { start: 0, len: 0.001 };
      if (reduced) {
        p.start.setValue(s.start);
        p.len.setValue(s.len);
        return;
      }
      const d = entered.current ? 500 : 900;
      anims.push(Animated.timing(p.start, { toValue: s.start, duration: d, easing: EASE, useNativeDriver: false }), Animated.timing(p.len, { toValue: s.len, duration: d, easing: EASE, useNativeDriver: false }));
    });
    entered.current = true;
    if (!anims.length) return undefined;
    const a = Animated.parallel(anims);
    a.start();
    return () => a.stop();
  }, [segs, reduced]);
  useEffect(() => {
    if (sel != null && sel >= values.length) setSel(null);
  }, [sel, values.length]);

  const pick = (x: number, y: number): number | null => {
    const dx = x - size / 2;
    const dy = y - size / 2;
    const dist = Math.hypot(dx, dy);
    if (total <= 0 || dist < r - stroke / 2 - 6 || dist > r + stroke / 2 + 14) return null;
    let ang = Math.atan2(dy, dx) + Math.PI / 2;
    if (ang < 0) ang += 2 * Math.PI;
    const f = ang / (2 * Math.PI);
    let acc = 0;
    for (let i = 0; i < values.length; i++) {
      acc += Math.max(0, values[i]!) / total;
      if (f <= acc && values[i]! > 0) return i;
    }
    return null;
  };
  const select = (i: number | null) => {
    const next = i === sel ? null : i;
    if (next != null) haptics.tap();
    setSel(next);
    onSelect?.(next);
  };

  const summary = accessibilityLabel ?? (labels && total > 0 ? `Gráfico circular: ${values.map((v, i) => `${labels[i] ?? `Segmento ${i + 1}`} ${Math.round((v / total) * 100)}%`).join(', ')}` : total > 0 ? `Gráfico circular com ${values.length} segmentos` : 'Gráfico circular sem dados');
  const selLabel = sel != null ? labels?.[sel] : undefined;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessible accessibilityRole="image" accessibilityLabel={summary}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        {total <= 0 ? <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={theme.surfaceContainerHigh} strokeWidth={stroke} /> : null}
        {total > 0
          ? pool.current.map((p, i) => {
              const s = segs[i];
              const on = sel == null || sel === i;
              return (
                <AnimatedCircle
                  key={i}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={resolve(colors[i] ?? 'outline')}
                  strokeWidth={sel === i ? stroke + 4 : stroke}
                  strokeLinecap={s?.round === false ? 'butt' : 'round'}
                  opacity={on ? 1 : 0.3}
                  strokeDasharray={p.len.interpolate({ inputRange: [0, C], outputRange: [`0 ${C}`, `${C} 0`], extrapolate: 'clamp' }) as unknown as string}
                  strokeDashoffset={Animated.multiply(p.start, -1) as unknown as number}
                />
              );
            })
          : null}
      </Svg>
      <View style={{ alignItems: 'center', justifyContent: 'center', maxWidth: size - stroke * 2 - 8 }} pointerEvents="none">
        {sel != null && selLabel != null ? (
          <>
            <Text variant="labelMedium" color="onSurfaceVariant" numberOfLines={1}>{selLabel}</Text>
            <Text variant="titleLarge" tabular numberOfLines={1}>{format(values[sel] ?? 0)}</Text>
            <Text variant="labelSmall" color="onSurfaceVariant" tabular>{total > 0 ? Math.round(((values[sel] ?? 0) / total) * 100) : 0}%</Text>
          </>
        ) : (
          children
        )}
      </View>
      {total > 0 ? <Pressable style={StyleSheet.absoluteFill} importantForAccessibility="no" onPress={(e) => select(pick(e.nativeEvent.locationX, e.nativeEvent.locationY))} /> : null}
    </View>
  );
}

/** Eixo de 24 h para gráficos por hora: rótulos nas posições reais das barras (0, 6, 12, 18, 23). */
export const HOUR_AXIS = { labels: ['0h', '6h', '12h', '18h', '23h'], at: [0, 6, 12, 18, 23] } as const;

/** «0h»…«23h» para o tooltip dos gráficos por hora. */
export const HOUR_TICKS: string[] = Array.from({ length: 24 }, (_, i) => `${i}h`);

type BarsProps = {
  values: number[];
  max?: number;
  height?: number;
  gap?: number;
  highlight?: number;
  dimLast?: boolean;
  guide?: number;
  /** Rótulos do eixo: um por barra, ou menos (posicionados em `labelAt` ou espaçados por igual). */
  labels?: readonly string[];
  /** Índices das barras onde cada rótulo do eixo fica centrado. */
  labelAt?: readonly number[];
  barColor?: ColorProp;
  style?: StyleProp<ViewStyle>;
  /** Valores reais mostrados no tooltip (os `values` podem ter um mínimo visual). */
  tooltipValues?: number[];
  /** Rótulo de cada barra no tooltip (omisso: `labels` quando há um por barra). */
  tooltipLabels?: string[];
  format?: (v: number) => string;
  /** Toque/arrasto mostra um tooltip (omisso: ligado). */
  interactive?: boolean;
  onSelect?: (index: number | null) => void;
  accessibilityLabel?: string;
};

const TIP_H = 28;

/** Barras verticais: crescem em cascata ao montar, deslizam ao mudar os valores e têm tooltip ao tocar/arrastar. */
export function BarChart({ values, max, height = 80, gap = 6, highlight, dimLast, guide, labels, labelAt, barColor = 'primary', style, tooltipValues, tooltipLabels, format = (v) => String(Math.round(v * 100) / 100), interactive = true, onSelect, accessibilityLabel }: BarsProps) {
  const { colors } = useTheme();
  const resolve = useResolve();
  const reduced = useReducedMotion();
  const n = values.length;
  const m = max ?? Math.max(...values, 1);
  const [w, setW] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const targets = values.map((v) => Math.max(4, (Math.min(v, m) / m) * height));
  const hs = useRef<Animated.Value[]>([]);
  const entered = useRef(false);
  while (hs.current.length < n) hs.current.push(new Animated.Value(0));
  const key = targets.join(',');
  useEffect(() => {
    const list = hs.current.slice(0, n);
    if (reduced) {
      list.forEach((a, i) => a.setValue(targets[i]!));
      entered.current = true;
      return undefined;
    }
    const anims = list.map((a, i) => Animated.timing(a, { toValue: targets[i]!, duration: entered.current ? 400 : 550, easing: EASE, useNativeDriver: false }));
    const first = !entered.current;
    entered.current = true;
    const run = first ? Animated.stagger(25, anims) : Animated.parallel(anims);
    run.start();
    return () => run.stop();
  }, [key, n, reduced]); // eslint-disable-line react-hooks/exhaustive-deps

  // Arrasto (scrub): o toque devolve o índice da barra por baixo do dedo.
  const live = useRef({ n, w, interactive, onSelect });
  live.current = { n, w, interactive, onSelect };
  const x0 = useRef(0);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (hide.current && clearTimeout(hide.current)), []);
  const idxAt = (x: number) => {
    const { n: nn, w: ww } = live.current;
    return nn && ww ? Math.max(0, Math.min(nn - 1, Math.floor((x / ww) * nn))) : 0;
  };
  const show = (i: number | null) => {
    setSel(i);
    live.current.onSelect?.(i);
  };
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => live.current.interactive,
      onMoveShouldSetPanResponder: (_, g) => live.current.interactive && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: (e) => {
        if (hide.current) clearTimeout(hide.current);
        x0.current = e.nativeEvent.locationX;
        haptics.tap();
        show(idxAt(x0.current));
      },
      onPanResponderMove: (_, g) => show(idxAt(x0.current + g.dx)),
      onPanResponderRelease: () => {
        hide.current = setTimeout(() => show(null), 2200);
      },
      onPanResponderTerminate: () => show(null),
    }),
  ).current;

  const tipLabel = (i: number) => tooltipLabels?.[i] ?? (labels && labels.length === n ? labels[i] : undefined);
  const real = (i: number) => tooltipValues?.[i] ?? values[i] ?? 0;
  const top = values.length ? values.reduce((b, _v, i) => (real(i) > real(b) ? i : b), 0) : 0;
  const summary = accessibilityLabel ?? (n ? `Gráfico de barras com ${n} valores. Máximo: ${format(real(top))}${tipLabel(top) ? ` em ${tipLabel(top)}` : ''}` : 'Gráfico de barras sem dados');
  const cx = sel != null && w ? ((sel + 0.5) / n) * w : 0;
  const perBar = !!labels && labels.length === n && !labelAt;
  const LW = 34;
  return (
    <View style={[style, interactive ? { paddingTop: TIP_H } : null]} accessible accessibilityRole="image" accessibilityLabel={summary}>
      <View style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
        {values.map((_v, i) => {
          const bg = i === highlight ? colors.tertiary : dimLast && i === n - 1 ? colors.surfaceContainerHigh : resolve(barColor);
          const rad = n > 12 ? SHAPE.extraSmall : SHAPE.small;
          return <Animated.View key={i} style={{ flex: 1, height: hs.current[i]!, backgroundColor: bg, opacity: sel == null || sel === i ? 1 : 0.45, borderTopLeftRadius: rad, borderTopRightRadius: rad, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 }} />;
        })}
        {guide != null ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: Math.min(1, guide) * height, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: colors.warning }} /> : null}
        {interactive && n ? <View style={StyleSheet.absoluteFill} {...pan.panHandlers} /> : null}
        {sel != null && w ? (
          <View pointerEvents="none" style={{ position: 'absolute', top: -TIP_H, left: Math.min(Math.max(cx - 46, 0), Math.max(0, w - 92)), width: 92, alignItems: 'center', backgroundColor: colors.inverseSurface, borderRadius: SHAPE.small, paddingVertical: 3 }}>
            <Text variant="labelSmall" color="inverseOnSurface" tabular numberOfLines={1}>{tipLabel(sel) ? `${tipLabel(sel)} · ` : ''}{format(real(sel))}</Text>
          </View>
        ) : null}
      </View>
      {labels ? (
        perBar ? (
          <View style={{ flexDirection: 'row', gap, marginTop: 6 }}>
            {labels.map((l, i) => (
              <Text key={i} variant="labelSmall" color="onSurfaceVariant" style={{ flex: 1, textAlign: 'center' }}>{l}</Text>
            ))}
          </View>
        ) : (
          <View style={{ height: 16, marginTop: 6 }}>
            {w
              ? labels.map((l, k) => {
                  const idx = labelAt?.[k] ?? Math.round((k * (n - 1)) / Math.max(1, labels.length - 1));
                  const c = ((idx + 0.5) / n) * w;
                  return (
                    <Text key={k} variant="labelSmall" color="onSurfaceVariant" style={{ position: 'absolute', left: Math.min(Math.max(c - LW / 2, 0), Math.max(0, w - LW)), width: LW, textAlign: 'center' }}>{l}</Text>
                  );
                })
              : null}
          </View>
        )
      ) : null}
    </View>
  );
}
