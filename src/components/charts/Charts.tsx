import React, { useEffect, useRef } from 'react';
import { Animated, Easing, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from '../Text';
import { useResolve, type ColorProp } from '../useColor';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** Donut com segmentos separados. */
export function Donut({ values, colors, size = 128, stroke = 14, children }: { values: number[]; colors: ColorProp[]; size?: number; stroke?: number; children?: React.ReactNode }) {
  const resolve = useResolve();
  const { colors: theme } = useTheme();
  const r = size / 2 - stroke / 2 - 2;
  const C = 2 * Math.PI * r;
  const total = values.reduce((a, b) => a + b, 0);
  const grow = useRef(new Animated.Value(0)).current;
  const key = values.join(',');
  useEffect(() => {
    grow.setValue(0);
    Animated.timing(grow, { toValue: 1, duration: 900, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: false }).start();
  }, [key, grow]);
  let acc = 0;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        {total <= 0 ? <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={theme.surfaceContainerHigh} strokeWidth={stroke} /> : null}
        {total > 0
          ? values.map((v, i) => {
              const frac = v / total;
              const gap = frac > 0.03 ? 0.022 : 0.006;
              const len = Math.max(0.001, frac - gap) * C;
              const offset = -(acc + gap / 2) * C;
              acc += frac;
              return <AnimatedCircle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={resolve(colors[i] ?? 'outline')} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={grow.interpolate({ inputRange: [0, 1], outputRange: [`0 ${C}`, `${len} ${C - len}`] }) as unknown as string} strokeDashoffset={offset} />;
            })
          : null}
      </Svg>
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

type BarsProps = { values: number[]; max?: number; height?: number; gap?: number; highlight?: number; dimLast?: boolean; guide?: number; labels?: string[]; barColor?: ColorProp; style?: StyleProp<ViewStyle> };

/** Barras verticais que crescem em cascata. */
export function BarChart({ values, max, height = 80, gap = 6, highlight, dimLast, guide, labels, barColor = 'primary', style }: BarsProps) {
  const { colors } = useTheme();
  const resolve = useResolve();
  const m = max ?? Math.max(...values, 1);
  const anims = useRef(values.map(() => new Animated.Value(0))).current;
  const key = values.join(',');
  useEffect(() => {
    anims.forEach((a) => a.setValue(0));
    Animated.stagger(40, anims.map((a) => Animated.spring(a, { toValue: 1, useNativeDriver: true, friction: 7, tension: 60 }))).start();
  }, [anims, key]);
  return (
    <View style={style}>
      <View style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap }}>
        {values.map((v, i) => {
          const h = Math.max(4, (Math.min(v, m) / m) * height);
          const bg = i === highlight ? colors.tertiary : dimLast && i === values.length - 1 ? colors.surfaceContainerHigh : resolve(barColor);
          return <Animated.View key={i} style={{ flex: 1, height: h, backgroundColor: bg, borderTopLeftRadius: values.length > 12 ? 4 : 8, borderTopRightRadius: values.length > 12 ? 4 : 8, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, transform: [{ translateY: h / 2 }, { scaleY: anims[i] ?? 1 }, { translateY: -h / 2 }] }} />;
        })}
        {guide != null ? <View style={{ position: 'absolute', left: 0, right: 0, bottom: Math.min(1, guide) * height, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: colors.warning }} /> : null}
      </View>
      {labels ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
          {labels.map((l, i) => (
            <Text key={i} variant="labelSmall" color="onSurfaceVariant" style={{ flex: labels.length === values.length ? 1 : undefined, textAlign: 'center' }}>{l}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}
