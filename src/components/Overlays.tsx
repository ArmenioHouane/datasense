import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Modal, PanResponder, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { MOTION, SHAPE } from '@/theme/tokens';
import { Text } from './Text';
import { Button } from './Button';
import { Icon, type IconName } from './icons/Icon';

type SheetProps = { visible: boolean; onClose: () => void; children: React.ReactNode; testID?: string };

/** Bottom sheet modal M3 (scrim, voltar do sistema ou arrastar a pega para fechar). */
export function BottomSheet({ visible, onClose, children, testID }: SheetProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const ty = useRef(new Animated.Value(1000)).current;
  const scrim = useRef(new Animated.Value(0)).current;
  const drag = useRef(new Animated.Value(0)).current;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      drag.setValue(0);
      Animated.parallel([Animated.timing(ty, { toValue: 0, duration: MOTION.sheetIn, easing: Easing.bezier(0.05, 0.7, 0.1, 1), useNativeDriver: true }), Animated.timing(scrim, { toValue: 1, duration: MOTION.medium - 50, useNativeDriver: true })]).start();
    } else if (mounted) {
      Animated.parallel([Animated.timing(ty, { toValue: 1000, duration: MOTION.sheetOut, easing: Easing.bezier(0.3, 0, 0.8, 0.15), useNativeDriver: true }), Animated.timing(scrim, { toValue: 0, duration: MOTION.sheetOut, useNativeDriver: true })]).start(() => setMounted(false));
    }
  }, [visible, mounted, ty, scrim, drag]);

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dy > 6,
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_, g) => {
        if (g.dy > 90 || g.vy > 1.2) closeRef.current();
        else Animated.spring(drag, { toValue: 0, useNativeDriver: true, friction: 8 }).start();
      },
    }),
  ).current;

  if (!mounted) return null;
  return (
    <Modal transparent visible statusBarTranslucent navigationBarTranslucent animationType="none" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={StyleSheet.absoluteFill}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim, opacity: scrim }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Fechar" />
        </Animated.View>
        <Animated.View testID={testID} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '88%', backgroundColor: colors.surfaceContainerLow, borderTopLeftRadius: SHAPE.extraLarge, borderTopRightRadius: SHAPE.extraLarge, transform: [{ translateY: Animated.add(ty, drag) }] }}>
          <View {...pan.panHandlers} style={{ paddingTop: 16, paddingBottom: 20, alignItems: 'center' }} accessibilityRole="adjustable" accessibilityLabel="Arrastar para fechar">
            <View style={{ width: 32, height: 4, borderRadius: 2, backgroundColor: colors.outline, opacity: 0.55 }} />
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 + insets.bottom }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export type DialogAction = { label: string; onPress: () => void; tone?: 'primary' | 'error'; testID?: string; loading?: boolean };
type DialogProps = { visible: boolean; onClose: () => void; icon?: IconName; title: string; body?: string; children?: React.ReactNode; actions?: DialogAction[]; iconTone?: 'primary' | 'error' };

/** Diálogo básico M3. */
export function Dialog({ visible, onClose, icon, title, body, children, actions = [], iconTone = 'primary' }: DialogProps) {
  const { colors } = useTheme();
  const [mounted, setMounted] = useState(visible);
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (visible) {
      setMounted(true);
      Animated.timing(a, { toValue: 1, duration: MOTION.medium + 80, easing: Easing.bezier(0.05, 0.7, 0.1, 1), useNativeDriver: true }).start();
    } else if (mounted) Animated.timing(a, { toValue: 0, duration: MOTION.short + 30, useNativeDriver: true }).start(() => setMounted(false));
  }, [visible, mounted, a]);
  if (!mounted) return null;
  return (
    <Modal transparent visible statusBarTranslucent animationType="none" onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim, opacity: a }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>
      <KeyboardAvoidingView behavior="padding" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 28 }]} pointerEvents="box-none">
        <Animated.View style={{ backgroundColor: colors.surfaceContainerHigh, borderRadius: SHAPE.extraLarge, padding: 24, opacity: a, transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] }) }] }}>
          {icon ? (
            <View style={{ alignItems: 'center', marginBottom: 16 }}>
              <Icon name={icon} color={iconTone === 'error' ? colors.error : colors.primary} filled />
            </View>
          ) : null}
          {title ? <Text variant="headlineSmall" align={icon ? 'center' : 'left'}>{title}</Text> : null}
          {body ? <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginTop: 16 }}>{body}</Text> : null}
          {children ? <View style={{ marginTop: title ? 16 : 0 }}>{children}</View> : null}
          {actions.length ? (
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
              {actions.map((ac) => (
                <Button key={ac.label} testID={ac.testID} label={ac.label} variant="text" size="small" loading={ac.loading} onPress={ac.onPress} color={ac.tone === 'error' ? colors.error : undefined} />
              ))}
            </View>
          ) : null}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
