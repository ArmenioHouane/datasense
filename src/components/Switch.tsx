import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { Icon } from './icons/Icon';

type Props = { value: boolean; onValueChange: (v: boolean) => void; accessibilityLabel?: string; testID?: string; disabled?: boolean };

/** Switch M3. */
export function Switch({ value, onValueChange, accessibilityLabel, testID, disabled }: Props) {
  const { colors } = useTheme();
  const a = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(a, { toValue: value ? 1 : 0, useNativeDriver: false, friction: 7, tension: 120 }).start();
  }, [value, a]);
  const left = a.interpolate({ inputRange: [0, 1], outputRange: [8, 24] });
  const size = a.interpolate({ inputRange: [0, 1], outputRange: [16, 24] });
  const top = a.interpolate({ inputRange: [0, 1], outputRange: [8, 4] });
  return (
    <Pressable testID={testID} disabled={disabled} accessibilityRole="switch" accessibilityState={{ checked: value, disabled: !!disabled }} accessibilityLabel={accessibilityLabel} onPress={() => { haptics.tap(); onValueChange(!value); }} hitSlop={8} style={[styles.track, value ? { backgroundColor: colors.primary } : { backgroundColor: colors.surfaceContainerHighest, borderWidth: 2, borderColor: colors.outline }, disabled && { opacity: 0.38 }]}>
      <Animated.View style={[styles.thumb, { left: value ? left : Animated.subtract(left, 2), top: value ? top : Animated.subtract(top, 2), width: size, height: size, backgroundColor: value ? colors.onPrimary : colors.outline }]}>
        {value ? <Icon name="check" size={16} color={colors.onPrimaryContainer} /> : null}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({ track: { width: 52, height: 32, borderRadius: 16 }, thumb: { position: 'absolute', borderRadius: 12, alignItems: 'center', justifyContent: 'center' } });
