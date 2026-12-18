import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useTheme } from '@/theme/ThemeProvider';
import { SHAPE } from '@/theme/tokens';
import { haptics } from '@/utils/haptics';
import { useReducedMotion } from '@/utils/motion';
import { Text } from '@/components/Text';
import { Icon, type IconName } from '@/components/icons/Icon';
import type { TabParamList } from './types';

export const TABS: { name: keyof TabParamList; label: string; icon: IconName }[] = [
  { name: 'Home', label: 'Início', icon: 'home' },
  { name: 'Packages', label: 'Pacotes', icon: 'package' },
  { name: 'Usage', label: 'Consumo', icon: 'chart' },
  { name: 'Insights', label: 'Insights', icon: 'bulb' },
  { name: 'Ask', label: 'Perguntar', icon: 'spark' },
];

function Item({ focused, label, icon, onPress, onLongPress, testID }: { focused: boolean; label: string; icon: IconName; onPress: () => void; onLongPress: () => void; testID: string }) {
  const { colors } = useTheme();
  const s = useRef(new Animated.Value(focused ? 1 : 0)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      s.setValue(focused ? 1 : 0);
      return;
    }
    Animated.spring(s, { toValue: focused ? 1 : 0, useNativeDriver: true, friction: 7, tension: 90 }).start();
  }, [focused, s, reduced]);
  return (
    <Pressable testID={testID} accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={label} onPress={onPress} onLongPress={onLongPress} android_ripple={{ color: 'transparent' }} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, paddingTop: 12, paddingBottom: 16 }}>
      <View style={{ width: 56, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: SHAPE.large, overflow: 'hidden' }}>
        <Animated.View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: SHAPE.large, backgroundColor: colors.secondaryContainer, transform: [{ scaleX: s }], opacity: s }} />
        {/* Vista própria: o ícone fica por cima da pílula também no web. */}
        <View style={{ zIndex: 1 }}>
          <Icon name={icon} filled={focused} color={focused ? colors.onSecondaryContainer : colors.onSurfaceVariant} />
        </View>
      </View>
      <Text variant="labelMedium" color={focused ? 'onSurface' : 'onSurfaceVariant'} emphasized={focused}>{label}</Text>
    </Pressable>
  );
}

/** Navigation bar Material 3. */
export function NavigationBar({ state, navigation }: BottomTabBarProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.surfaceContainer, paddingBottom: insets.bottom, paddingHorizontal: 8 }} accessibilityRole="tablist">
      {state.routes.map((route, i) => {
        const tab = TABS.find((t) => t.name === route.name)!;
        const focused = state.index === i;
        return (
          <Item
            key={route.key}
            testID={`tab-${route.name}`}
            focused={focused}
            label={tab.label}
            icon={tab.icon}
            onPress={() => {
              const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!focused && !e.defaultPrevented) {
                haptics.tap();
                navigation.navigate(route.name, route.params);
              }
            }}
            onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
          />
        );
      })}
    </View>
  );
}
