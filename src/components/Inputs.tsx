import React, { useRef, useState } from 'react';
import { PanResponder, Pressable, TextInput, View, type LayoutChangeEvent, type TextInputProps } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { SHAPE } from '@/theme/tokens';
import { haptics } from '@/utils/haptics';
import { Text } from './Text';
import { Icon } from './icons/Icon';

/** Search bar M3. */
export function SearchBar({ value, onChangeText, placeholder, testID, trailing }: { value: string; onChangeText: (t: string) => void; placeholder: string; testID?: string; trailing?: React.ReactNode }) {
  const { colors, fontFamily } = useTheme();
  return (
    <View style={{ height: 56, borderRadius: SHAPE.extraLarge, backgroundColor: colors.surfaceContainerHigh, flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 18, paddingRight: 6, marginBottom: 16 }}>
      <Icon name="search" color="onSurfaceVariant" />
      <TextInput testID={testID} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.onSurfaceVariant} accessibilityLabel={placeholder} returnKeyType="search" style={{ flex: 1, fontSize: 16, letterSpacing: 0.5, color: colors.onSurface, fontFamily, paddingVertical: 0 }} />
      {value ? (
        <Text variant="labelLarge" color="primary" onPress={() => onChangeText('')} style={{ padding: 12 }} accessibilityRole="button">
          Limpar
        </Text>
      ) : (
        trailing
      )}
    </View>
  );
}

type FieldProps = TextInputProps & { label: string; error?: string | null; readOnly?: boolean; helper?: string; password?: boolean };

/** Campo de texto “outlined” com etiqueta sobre a borda, erro e mostrar/ocultar palavra-passe. */
export function TextField({ label, error, readOnly, helper, password, style, onFocus, onBlur, ...rest }: FieldProps) {
  const { colors, fontFamily } = useTheme();
  const [focus, setFocus] = useState(false);
  const [show, setShow] = useState(false);
  const border = error ? colors.error : focus ? colors.primary : colors.outline;
  return (
    <View style={{ marginBottom: error || helper ? 8 : 18 }}>
      <View style={{ borderRadius: 6, borderWidth: focus || error ? 2 : 1, borderColor: border, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ position: 'absolute', top: -9, left: 12, paddingHorizontal: 4, backgroundColor: colors.surfaceContainerLow }}>
          <Text variant="bodySmall" color={error ? 'error' : focus ? 'primary' : 'onSurfaceVariant'}>{label}</Text>
        </View>
        <TextInput
          {...rest}
          editable={!readOnly}
          secureTextEntry={password && !show}
          autoCapitalize={password ? 'none' : rest.autoCapitalize}
          autoCorrect={password ? false : rest.autoCorrect}
          accessibilityLabel={label}
          onFocus={(e) => {
            setFocus(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocus(false);
            onBlur?.(e);
          }}
          placeholderTextColor={colors.onSurfaceVariant}
          style={[{ flex: 1, fontSize: 16, lineHeight: 24, letterSpacing: 0.5, color: readOnly ? colors.onSurfaceVariant : colors.onSurface, fontFamily, padding: 0, textAlignVertical: 'top' }, style]}
        />
        {password ? (
          <Pressable onPress={() => setShow((v) => !v)} accessibilityRole="button" accessibilityLabel={show ? 'Ocultar palavra-passe' : 'Mostrar palavra-passe'} hitSlop={10}>
            <Icon name={show ? 'visibilityOff' : 'visibility'} size={22} />
          </Pressable>
        ) : null}
      </View>
      {error || helper ? (
        <Text variant="bodySmall" color={error ? 'error' : 'onSurfaceVariant'} style={{ marginTop: 4, marginLeft: 16, marginBottom: 6 }}>
          {error ?? helper}
        </Text>
      ) : null}
    </View>
  );
}

type SliderProps = { value: number; min: number; max: number; step: number; onChange: (v: number) => void; onCommit?: (v: number) => void; format?: (v: number) => string; accessibilityLabel: string; testID?: string };

/** Slider M3 Expressive. `onCommit` é chamado ao largar (ex.: gravar no servidor). */
export function Slider({ value, min, max, step, onChange, onCommit, format = (v) => String(v), accessibilityLabel, testID }: SliderProps) {
  const { colors } = useTheme();
  const [w, setW] = useState(0);
  const [drag, setDrag] = useState(false);
  const wRef = useRef(0);
  const xRef = useRef(0);
  const last = useRef(value);
  const cb = useRef({ onChange, onCommit });
  cb.current = { onChange, onCommit };
  const at = (x: number) => {
    const k = Math.max(0, Math.min(1, x / (wRef.current || 1)));
    return Math.round((min + k * (max - min)) / step) * step;
  };
  const emit = (v: number) => {
    if (v !== last.current) haptics.tap();
    last.current = v;
    cb.current.onChange(v);
  };
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        xRef.current = e.nativeEvent.locationX;
        setDrag(true);
        emit(at(xRef.current));
      },
      onPanResponderMove: (_, g) => emit(at(xRef.current + g.dx)),
      onPanResponderRelease: () => {
        setDrag(false);
        cb.current.onCommit?.(last.current);
      },
      onPanResponderTerminate: () => setDrag(false),
    }),
  ).current;
  const k = (value - min) / (max - min);
  const x = k * w;
  return (
    <View
      testID={testID}
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min, max, now: value, text: format(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        const v = Math.max(min, Math.min(max, value + (e.nativeEvent.actionName === 'increment' ? step : -step)));
        onChange(v);
        onCommit?.(v);
      }}
      onLayout={(e: LayoutChangeEvent) => {
        setW(e.nativeEvent.layout.width);
        wRef.current = e.nativeEvent.layout.width;
      }}
      style={{ height: 44, justifyContent: 'center' }}
      {...pan.panHandlers}
    >
      <View pointerEvents="none" style={{ position: 'absolute', left: Math.min(w, x + 6), right: 0, height: 16, borderRadius: 8, backgroundColor: colors.secondaryContainer }} />
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, width: Math.max(0, x - 6), height: 16, borderTopLeftRadius: 8, borderBottomLeftRadius: 8, borderTopRightRadius: 2, borderBottomRightRadius: 2, backgroundColor: colors.primary }} />
      <View pointerEvents="none" style={{ position: 'absolute', left: x - 2, width: 4, height: 44, borderRadius: 2, backgroundColor: colors.primary }} />
      {drag ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: -34, left: x - 28, width: 56, alignItems: 'center', backgroundColor: colors.inverseSurface, borderRadius: 16, paddingVertical: 4 }}>
          <Text variant="labelLarge" color="inverseOnSurface">{format(value)}</Text>
        </View>
      ) : null}
    </View>
  );
}
