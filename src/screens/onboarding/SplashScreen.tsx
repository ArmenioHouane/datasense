import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Easing, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { ExpressiveShape, Icon, Text } from '@/components';

/** Enquanto a sessão guardada é validada no arranque. */
export function SplashScreen() {
  const { colors } = useTheme();
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(a, { toValue: 1, duration: 900, easing: Easing.bezier(0.3, 1.3, 0.5, 1), useNativeDriver: true }).start();
  }, [a]);
  return (
    <View testID="splash" style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ opacity: a, transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }, { rotate: a.interpolate({ inputRange: [0, 1], outputRange: ['-90deg', '0deg'] }) }] }}>
        <ExpressiveShape shape="cookie9" size={160} color="primary" spin={8}>
          <Icon name="data" size={76} color={colors.onPrimary} filled />
        </ExpressiveShape>
      </Animated.View>
      <View style={{ position: 'absolute', bottom: 64, alignItems: 'center', gap: 12 }}>
        <ActivityIndicator color={colors.primary} />
        <Text variant="titleMedium">DataSense</Text>
        <Text variant="bodySmall" color="onSurfaceVariant">Inteligência de consumo de dados</Text>
      </View>
    </View>
  );
}
