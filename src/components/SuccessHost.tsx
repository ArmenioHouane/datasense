import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, Modal, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useTheme } from '@/theme/ThemeProvider';
import { alpha } from '@/theme/colors';
import { useSuccess } from '@/store/success';
import { Text } from './Text';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Confirmação com ✓ desenhado e confetti. */
export function SuccessHost() {
  const { colors } = useTheme();
  const { visible, title, body } = useSuccess();
  const a = useRef(new Animated.Value(0)).current;
  const draw = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(0)).current;
  const pieces = useMemo(
    () =>
      Array.from({ length: 26 }, (_, k) => {
        const ang = Math.random() * Math.PI * 2;
        const d = 110 + Math.random() * 150;
        return { dx: Math.cos(ang) * d, dy: Math.sin(ang) * d - 60, r: Math.random() * 720 - 360, c: k % 6 };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible],
  );
  useEffect(() => {
    if (!visible) return;
    a.setValue(0);
    draw.setValue(0);
    burst.setValue(0);
    Animated.parallel([
      Animated.spring(a, { toValue: 1, useNativeDriver: true, friction: 6, tension: 80 }),
      Animated.timing(draw, { toValue: 1, duration: 500, delay: 250, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
      Animated.timing(burst, { toValue: 1, duration: 1100, easing: Easing.bezier(0.2, 0.7, 0.3, 1), useNativeDriver: true }),
    ]).start();
  }, [visible, a, draw, burst]);
  if (!visible) return null;
  const confetti = [colors.primary, colors.tertiary, colors.warning, colors.success, colors.error, colors.teal];
  return (
    <Modal transparent visible statusBarTranslucent animationType="fade">
      <View style={[StyleSheet.absoluteFill, { backgroundColor: alpha(colors.background, 0.94), alignItems: 'center', justifyContent: 'center' }]}>
        {pieces.map((p, i) => (
          <Animated.View
            key={i}
            style={{ position: 'absolute', top: '42%', left: '50%', width: 8, height: 12, borderRadius: 2, backgroundColor: confetti[p.c], opacity: burst.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }), transform: [{ translateX: burst.interpolate({ inputRange: [0, 1], outputRange: [0, p.dx] }) }, { translateY: burst.interpolate({ inputRange: [0, 1], outputRange: [0, p.dy] }) }, { rotate: burst.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${p.r}deg`] }) }] }}
          />
        ))}
        <Animated.View style={{ alignItems: 'center', transform: [{ scale: a }], opacity: a }}>
          <Svg width={96} height={96} viewBox="0 0 96 96">
            <Circle cx={48} cy={48} r={46} fill={colors.primary} />
            <AnimatedPath d="M28 49 l13 13 l27 -28" stroke={colors.onPrimary} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" fill="none" strokeDasharray="60 60" strokeDashoffset={draw.interpolate({ inputRange: [0, 1], outputRange: [60, 0] })} />
          </Svg>
          <Text variant="headlineSmall" style={{ marginTop: 18 }}>{title}</Text>
          <Text variant="bodyMedium" color="onSurfaceVariant" align="center" style={{ marginTop: 6, paddingHorizontal: 24 }}>{body}</Text>
        </Animated.View>
      </View>
    </Modal>
  );
}
