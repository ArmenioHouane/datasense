import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { SHAPE } from '@/theme/tokens';
import { Touchable } from './Touchable';
import { Text } from './Text';
import { Icon, type IconName } from './icons/Icon';
import { TONE, type Tone } from './useColor';

type Pos = 'only' | 'first' | 'middle' | 'last';

/** Lista agrupada Android 16: 2 dp entre itens, cantos 24/6. */
export function ListGroup({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const items = React.Children.toArray(children).filter(React.isValidElement) as React.ReactElement<ListItemProps>[];
  return (
    <View style={[{ marginBottom: 16 }, style]}>
      {items.map((el, i) => {
        const pos: Pos = items.length === 1 ? 'only' : i === 0 ? 'first' : i === items.length - 1 ? 'last' : 'middle';
        return React.cloneElement(el, { position: pos, key: el.key ?? i });
      })}
    </View>
  );
}

export type ListItemProps = {
  title: React.ReactNode; subtitle?: React.ReactNode; overline?: string; leading?: React.ReactNode; trailing?: React.ReactNode; chevron?: boolean;
  onPress?: () => void; selected?: boolean; disabled?: boolean; children?: React.ReactNode; minHeight?: number; position?: Pos; testID?: string; accessibilityLabel?: string;
};

export function ListItem({ title, subtitle, overline, leading, trailing, chevron, onPress, selected, disabled, children, minHeight = 64, position = 'only', testID, accessibilityLabel }: ListItemProps) {
  const { colors } = useTheme();
  const top = position === 'first' || position === 'only' ? SHAPE.listOuter : SHAPE.listInner;
  const bottom = position === 'last' || position === 'only' ? SHAPE.listOuter : SHAPE.listInner;
  const radius = selected ? { borderRadius: SHAPE.listOuter } : { borderTopLeftRadius: top, borderTopRightRadius: top, borderBottomLeftRadius: bottom, borderBottomRightRadius: bottom };
  const style = [
    { backgroundColor: selected ? colors.primaryContainer : colors.surfaceContainerLowest, marginBottom: position === 'last' || position === 'only' ? 0 : 2, minHeight, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 16, opacity: disabled ? 0.45 : 1 },
    radius,
  ];
  const content = (
    <>
      {leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        {overline ? <Text variant="labelSmall" color="onSurfaceVariant">{overline}</Text> : null}
        {typeof title === 'string' ? <Text variant="titleMedium" color={selected ? 'onPrimaryContainer' : 'onSurface'}>{title}</Text> : title}
        {typeof subtitle === 'string' ? <Text variant="bodyMedium" color={selected ? 'onPrimaryContainer' : 'onSurfaceVariant'}>{subtitle}</Text> : subtitle}
        {children}
      </View>
      {trailing ? <View style={{ alignSelf: 'center' }}>{trailing}</View> : chevron || (onPress && chevron !== false) ? <Icon name="chevronRight" color="onSurfaceVariant" /> : null}
    </>
  );
  if (onPress)
    return (
      <Touchable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? (typeof title === 'string' ? title : undefined)} accessibilityState={{ selected: !!selected, disabled: !!disabled }} disabled={disabled} onPress={onPress} style={style}>
        {content}
      </Touchable>
    );
  return (
    <View testID={testID} style={style}>
      {content}
    </View>
  );
}

export function LeadingIcon({ name, tone = 'secondary', filled, size = 40, square }: { name: IconName; tone?: Tone; filled?: boolean; size?: number; square?: boolean }) {
  const { colors } = useTheme();
  const [bg, fg] = TONE[tone];
  return (
    <View style={{ width: size, height: size, borderRadius: square ? 12 : size / 2, backgroundColor: colors[bg], alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={Math.round(size * 0.55)} color={colors[fg]} filled={filled} />
    </View>
  );
}
