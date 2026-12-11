import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Line, Path, Rect } from 'react-native-svg';
import { useColor, type ColorProp } from '../useColor';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Caminho polar + comprimento real (o react-native-svg não suporta pathLength de forma fiável). */
function polar(c: number, f: (t: number) => number, a0: number, a1: number, step: number): { d: string; len: number } {
  let d = '';
  let len = 0;
  let px = 0;
  let py = 0;
  for (let a = a0; a <= a1 + 1e-6; a += step) {
    const t = (a * Math.PI) / 180;
    const r = f(t);
    const x = c + r * Math.cos(t);
    const y = c + r * Math.sin(t);
    if (d) len += Math.hypot(x - px, y - py);
    d += (d ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
    px = x;
    py = y;
  }
  return { d, len };
}

type RingProps = { percent: number; size: number; stroke?: number; color?: ColorProp; track?: ColorProp; children?: React.ReactNode; animate?: boolean };

/** Indicador circular ondulado (M3 Expressive). */
export function WavyRing({ percent, size, stroke = 10, color = 'primary', track = 'secondaryContainer', children, animate = true }: RingProps) {
  const fg = useColor(color);
  const bg = useColor(track);
  const p = Math.max(0, Math.min(100, percent)) / 100;
  const c = size / 2;
  const r = c - stroke / 2 - 3;
  const amp = Math.max(1.6, stroke * 0.22);
  const gap = ((stroke * 1.4) / r) * (180 / Math.PI);
  const a1 = -90 + 360 * p;
  const wave = useMemo(() => polar(c, (t) => r + amp * Math.sin(10 * t), -90, Math.max(-89, a1), 1.5), [c, r, amp, a1]);
  const trackD = useMemo(() => (p < 1 ? polar(c, () => r, a1 + gap, 270 - gap, 2).d : ''), [c, r, a1, gap, p]);
  const off = useRef(new Animated.Value(animate ? 1 : 0)).current;
  useEffect(() => {
    if (!animate) return;
    off.setValue(1);
    Animated.timing(off, { toValue: 0, duration: 1200, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: false }).start();
  }, [animate, off, percent]);
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        {trackD ? <Path d={trackD} stroke={bg} strokeWidth={stroke} strokeLinecap="round" fill="none" /> : null}
        {p > 0 ? <AnimatedPath d={wave.d} stroke={fg} strokeWidth={stroke} strokeLinecap="round" fill="none" strokeDasharray={`${wave.len} ${wave.len}`} strokeDashoffset={off.interpolate({ inputRange: [0, 1], outputRange: [0, wave.len] })} /> : null}
      </Svg>
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

type BarProps = { percent: number; wavy?: boolean; color?: ColorProp; track?: ColorProp; height?: number };

/** Barra de progresso linear M3 (plana ou ondulada) com “stop indicator”. */
export function LinearProgress({ percent, wavy, color = 'primary', track = 'secondaryContainer', height = 14 }: BarProps) {
  const fg = useColor(color);
  const bg = useColor(track);
  const [w, setW] = useState(0);
  const p = Math.max(0, Math.min(100, percent)) / 100;
  const sw = wavy ? 4 : 6;
  const y = height / 2;
  const x1 = Math.max(sw, w * p);
  // O preenchimento cresce por estado (o clipPath animado não repinta no Android e a barra ficava vazia).
  const grow = useRef(new Animated.Value(0)).current;
  const [cur, setCur] = useState(0);
  useEffect(() => {
    if (!w) return;
    if (process.env.NODE_ENV === 'test') {
      setCur(x1);
      return undefined;
    }
    const id = grow.addListener(({ value }) => setCur(value));
    grow.setValue(0);
    Animated.timing(grow, { toValue: x1, duration: 700, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: false }).start(() => setCur(x1));
    return () => {
      grow.removeListener(id);
      grow.stopAnimation();
    };
  }, [x1, w, grow]);
  const wavePath = useMemo(() => {
    let d = '';
    for (let x = sw / 2; x <= x1 + 22; x += 1) d += (d ? 'L' : 'M') + x + ' ' + (y + 3 * Math.sin((x / 20) * 2 * Math.PI)).toFixed(2);
    return d;
  }, [x1, sw, y]);
  const id = useMemo(() => 'c' + Math.random().toString(36).slice(2, 8), []);
  return (
    <View style={{ height }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}>
      {w > 0 ? (
        <Svg width={w} height={height}>
          <Defs>
            <ClipPath id={id}>
              <Rect x={0} y={0} height={height} width={cur} />
            </ClipPath>
          </Defs>
          {p > 0 ? <G clipPath={`url(#${id})`}>{wavy ? <Path d={wavePath} stroke={fg} strokeWidth={sw} strokeLinecap="round" fill="none" /> : <Line x1={sw / 2} y1={y} x2={x1 - sw / 2} y2={y} stroke={fg} strokeWidth={sw} strokeLinecap="round" />}</G> : null}
          {p < 1 ? (
            <>
              <Line x1={p > 0 ? x1 + sw / 2 + 4 : sw / 2} y1={y} x2={w - sw / 2} y2={y} stroke={bg} strokeWidth={sw} strokeLinecap="round" />
              <Circle cx={w - sw / 2} cy={y} r={2} fill={fg} />
            </>
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}
