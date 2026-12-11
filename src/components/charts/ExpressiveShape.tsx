import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useColor, type ColorProp } from '../useColor';

export type ShapeName = 'cookie9' | 'cookie4' | 'clover' | 'sunny' | 'burst';
const SHAPES: Record<ShapeName, [lobes: number, depth: number]> = { cookie9: [9, 0.07], cookie4: [4, 0.1], clover: [4, 0.16], sunny: [8, 0.09], burst: [12, 0.05] };

/** r(θ) = R(1 − d) + R·d·cos(nθ) — aproxima as formas do M3 Expressive. */
export function shapePath(name: ShapeName, size = 100): string {
  const [n, k] = SHAPES[name];
  const c = size / 2;
  let d = '';
  for (let a = 0; a <= 360; a += 2) {
    const t = (a * Math.PI) / 180;
    const r = c * (1 - k) + c * k * Math.cos(n * t);
    d += (d ? 'L' : 'M') + (c + r * Math.cos(t)).toFixed(2) + ' ' + (c + r * Math.sin(t)).toFixed(2);
  }
  return d + 'Z';
}

type Props = { shape: ShapeName; size: number; color: ColorProp; children?: React.ReactNode; spin?: number; style?: StyleProp<ViewStyle> };

export function ExpressiveShape({ shape, size, color, children, spin, style }: Props) {
  const fill = useColor(color);
  const d = useMemo(() => shapePath(shape, 100), [shape]);
  const rot = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!spin) return;
    const loop = Animated.loop(Animated.timing(rot, { toValue: 1, duration: spin * 1000, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [spin, rot]);
  const rotate = rot.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <View style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Animated.View style={{ position: 'absolute', width: size, height: size, transform: [{ rotate }] }}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Path d={d} fill={fill} />
        </Svg>
      </Animated.View>
      {/* Vista própria: o conteúdo fica por cima da forma também no web. */}
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>{children}</View>
    </View>
  );
}
