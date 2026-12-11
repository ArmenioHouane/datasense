import React, { useEffect, useRef } from 'react';
import { Animated, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { useSnackbar } from '@/store/snackbar';
import { Text } from './Text';

/** Snackbar global (com ação, ex.: “Desfazer”). */
export function SnackbarHost({ aboveNavBar }: { aboveNavBar: boolean }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const msg = useSnackbar((s) => s.current);
  const dismiss = useSnackbar((s) => s.dismiss);
  const ty = useRef(new Animated.Value(160)).current;
  useEffect(() => {
    if (!msg) {
      Animated.timing(ty, { toValue: 160, duration: 200, useNativeDriver: true }).start();
      return;
    }
    Animated.spring(ty, { toValue: 0, useNativeDriver: true, friction: 9 }).start();
    const t = setTimeout(() => dismiss(msg.id), msg.duration);
    return () => clearTimeout(t);
  }, [msg, ty, dismiss]);
  if (!msg) return null;
  return (
    <Animated.View accessibilityLiveRegion="polite" style={{ position: 'absolute', left: 16, right: 16, bottom: (aboveNavBar ? 96 : 16) + insets.bottom, transform: [{ translateY: ty }], backgroundColor: colors.inverseSurface, borderRadius: 8, paddingLeft: 16, paddingRight: 8, minHeight: 48, flexDirection: 'row', alignItems: 'center', elevation: 6 }}>
      <Text variant="bodyMedium" color="inverseOnSurface" style={{ flex: 1, paddingVertical: 14 }}>
        {msg.text}
      </Text>
      <Pressable
        testID="snackbar-action"
        accessibilityRole="button"
        onPress={() => {
          dismiss(msg.id);
          msg.onAction?.();
        }}
        style={{ paddingHorizontal: 12, paddingVertical: 10 }}
      >
        <Text variant="labelLarge" color="inversePrimary">
          {msg.actionLabel ?? 'OK'}
        </Text>
      </Pressable>
    </Animated.View>
  );
}
