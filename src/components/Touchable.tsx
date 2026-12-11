import React from 'react';
import { Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { alpha } from '@/theme/colors';

/** Propriedades do contentor exterior (recorte do ripple, posição, fundo). */
const OUTER = new Set([
  'margin', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight', 'marginHorizontal', 'marginVertical', 'marginStart', 'marginEnd',
  'flex', 'flexGrow', 'flexShrink', 'flexBasis', 'alignSelf', 'position', 'top', 'left', 'right', 'bottom', 'zIndex',
  'width', 'height', 'minWidth', 'maxWidth', 'maxHeight', 'aspectRatio',
  'borderRadius', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius',
  'backgroundColor', 'borderWidth', 'borderColor', 'elevation', 'opacity', 'transform', 'shadowColor', 'shadowOpacity', 'shadowRadius', 'shadowOffset',
]);

type Props = Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; children?: React.ReactNode; rippleColor?: string; pressedStyle?: ViewStyle };

/** Área tocável com ripple Android recortado pelos cantos arredondados. */
export function Touchable({ style, children, rippleColor, pressedStyle, disabled, ...rest }: Props) {
  const { colors } = useTheme();
  const flat = StyleSheet.flatten(style) ?? {};
  const outer: Record<string, unknown> = { overflow: 'hidden' };
  const inner: Record<string, unknown> = { flexGrow: 1 };
  Object.entries(flat).forEach(([k, v]) => {
    (OUTER.has(k) ? outer : inner)[k] = v;
  });
  return (
    <View style={outer as ViewStyle}>
      <Pressable {...rest} disabled={disabled} android_ripple={disabled ? undefined : { color: rippleColor ?? alpha(colors.onSurface, 0.12) }} style={({ pressed }) => [inner as ViewStyle, pressed && pressedStyle]}>
        {children}
      </Pressable>
    </View>
  );
}
