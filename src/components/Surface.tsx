import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { SHAPE } from '@/theme/tokens';
import { Touchable } from './Touchable';
import { Text } from './Text';
import { useColor, type ColorProp } from './useColor';

type CardProps = { children: React.ReactNode; color?: ColorProp; onPress?: () => void; style?: StyleProp<ViewStyle>; padding?: number; testID?: string };

/** Cartão M3 (raio 28). */
export function Card({ children, color = 'surfaceContainerLowest', onPress, style, padding = 20, testID }: CardProps) {
  const bg = useColor(color);
  const s: StyleProp<ViewStyle> = [{ backgroundColor: bg, borderRadius: SHAPE.extraLarge, padding, marginBottom: 12 }, style];
  if (onPress)
    return (
      <Touchable testID={testID} accessibilityRole="button" onPress={onPress} style={s}>
        {children}
      </Touchable>
    );
  return (
    <View testID={testID} style={s}>
      {children}
    </View>
  );
}

export function Tile({ children, color = 'surfaceContainerLowest', onPress, style }: Omit<CardProps, 'padding'>) {
  return (
    <Card color={color} onPress={onPress} padding={16} style={[{ borderRadius: SHAPE.listOuter, marginBottom: 0, flex: 1 }, style]}>
      {children}
    </Card>
  );
}

export function Grid2({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }, style]}>
      {React.Children.map(children, (c) => (
        <View style={{ width: '48.8%', flexGrow: 1 }}>{c}</View>
      ))}
    </View>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 20, marginBottom: 8, marginHorizontal: 16, minHeight: 20 }}>
      <Text variant="titleSmall" color="primary" accessibilityRole="header">
        {title}
      </Text>
      {action}
    </View>
  );
}

export function Row({ children, gap = 8, style }: { children: React.ReactNode; gap?: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}
