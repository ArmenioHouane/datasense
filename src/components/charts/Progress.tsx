import React, { useMemo, useState } from 'react';
import { Animated, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useTweenValue } from '@/utils/motion';
import { useColor, type ColorProp } from '../useColor';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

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

/**
 * Indicador circular ondulado (M3 Expressive).
 * A onda completa e a pista são fixas; só a fração visível é animada (dasharray). Assim uma mudança de valor
 * desliza do valor antigo para o novo (sem voltar a zero) e a entrada só acontece ao montar.
 */
export function WavyRing({ percent, size, stroke = 10, color = 'primary', track = 'secondaryContainer', children, animate = true }: RingProps) {
  const fg = useColor(color);
  const bg = useColor(track);
  const p = Math.max(0, Math.min(100, percent)) / 100;
  const c = size / 2;
  const r = c - stroke / 2 - 3;
  const amp = Math.max(1.6, stroke * 0.22);
  const wave = useMemo(() => polar(c, (t) => r + amp * Math.sin(10 * t), -90, 269, 1.5), [c, r, amp]);
  const ring = useMemo(() => polar(c, () => r, -90, 269.99, 2), [c, r]);
  const gapLen = stroke * 1.4;
  const trackFull = Math.max(0.01, ring.len - 2 * gapLen);
  const kEnd = Math.max(0.05, trackFull / ring.len);
  const prog = useTweenValue(p, { duration: animate ? 800 : 0, enterFrom: animate ? 0 : undefined });
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <AnimatedPath
          d={ring.d}
          stroke={bg}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          opacity={prog.interpolate({ inputRange: [0, kEnd - 0.02, kEnd], outputRange: [1, 1, 0], extrapolate: 'clamp' })}
          strokeDasharray={prog.interpolate({ inputRange: [0, kEnd], outputRange: [`${trackFull} ${ring.len * 2}`, `0.01 ${ring.len * 2}`], extrapolate: 'clamp' }) as unknown as string}
          strokeDashoffset={prog.interpolate({ inputRange: [0, kEnd], outputRange: [-gapLen, -gapLen - trackFull], extrapolate: 'clamp' }) as unknown as number}
        />
        <AnimatedPath
          d={wave.d}
          stroke={fg}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          opacity={prog.interpolate({ inputRange: [0, 0.004], outputRange: [0, 1], extrapolate: 'clamp' })}
          strokeDasharray={prog.interpolate({ inputRange: [0, 1], outputRange: [`0.01 ${wave.len * 2}`, `${wave.len} ${wave.len * 2}`] }) as unknown as string}
        />
      </Svg>
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

type BarProps = { percent: number; wavy?: boolean; color?: ColorProp; track?: ColorProp; height?: number };

/**
 * Barra de progresso linear M3 (plana ou ondulada) com «stop indicator».
 * Sem clipPath nem estado por frame: o preenchimento e a pista são traços SVG com dasharray animado,
 * por isso funcionam em qualquer percentagem (incl. ~98 %) e deslizam do valor antigo para o novo.
 */
export function LinearProgress({ percent, wavy, color = 'primary', track = 'secondaryContainer', height = 14 }: BarProps) {
  const fg = useColor(color);
  const bg = useColor(track);
  const [w, setW] = useState(0);
  const p = Math.max(0, Math.min(100, percent)) / 100;
  const sw = wavy ? 4 : 6;
  const y = height / 2;
  const prog = useTweenValue(p, { duration: 700, enterFrom: 0 });
  const geo = useMemo(() => {
    if (w <= sw * 3) return null;
    const x0 = sw / 2;
    const x1 = w - sw / 2;
    const flatLen = x1 - x0;
    let fill = `M${x0} ${y}L${x1} ${y}`;
    let fillLen = flatLen;
    if (wavy) {
      fill = '';
      fillLen = 0;
      let px = 0;
      let py = 0;
      for (let x = x0; x <= x1 + 0.5; x += 1) {
        const yy = y + 3 * Math.sin((x / 20) * 2 * Math.PI);
        if (fill) fillLen += Math.hypot(x - px, yy - py);
        fill += (fill ? 'L' : 'M') + x + ' ' + yy.toFixed(2);
        px = x;
        py = yy;
      }
    }
    // Pista: traço plano desenhado da direita para a esquerda (começa sempre no fim da barra).
    const gapLen = sw + 4;
    const kEnd = Math.max(0.05, (flatLen - gapLen) / flatLen);
    return { fill, fillLen, rail: `M${x1} ${y}L${x0} ${y}`, flatLen, gapLen, kEnd, cx: x1 };
  }, [w, sw, y, wavy]);
  return (
    <View style={{ height }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}>
      {geo ? (
        <Svg width={w} height={height}>
          <AnimatedPath
            d={geo.rail}
            stroke={bg}
            strokeWidth={sw}
            strokeLinecap="round"
            fill="none"
            opacity={prog.interpolate({ inputRange: [0, geo.kEnd - 0.01, geo.kEnd], outputRange: [1, 1, 0], extrapolate: 'clamp' })}
            strokeDasharray={prog.interpolate({ inputRange: [0, geo.kEnd], outputRange: [`${geo.flatLen - geo.gapLen} ${w * 2}`, `0.01 ${w * 2}`], extrapolate: 'clamp' }) as unknown as string}
          />
          <AnimatedCircle cx={geo.cx} cy={y} r={2} fill={fg} opacity={prog.interpolate({ inputRange: [0, geo.kEnd - 0.01, geo.kEnd], outputRange: [1, 1, 0], extrapolate: 'clamp' })} />
          <AnimatedPath
            d={geo.fill}
            stroke={fg}
            strokeWidth={sw}
            strokeLinecap="round"
            fill="none"
            opacity={prog.interpolate({ inputRange: [0, 0.004], outputRange: [0, 1], extrapolate: 'clamp' })}
            strokeDasharray={prog.interpolate({ inputRange: [0, 1], outputRange: [`0.01 ${geo.fillLen * 2}`, `${geo.fillLen} ${geo.fillLen * 2}`] }) as unknown as string}
          />
        </Svg>
      ) : null}
    </View>
  );
}
