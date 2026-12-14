import React, { useRef } from 'react';
import { Animated, ScrollView, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import type { ColorRole } from '@/theme/colors';
import { Button, ExpressiveShape, Icon, Text, type IconName, type ShapeName } from '@/components';
import { useDeviceStore } from '@/store/device';
import { useSessionStore } from '@/store/session';
import { useAction } from '@/rn/resource';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';

type Blob = { shape: ShapeName; bg: ColorRole; fg: ColorRole; icon: IconName; size: number; x: number; y: number };
const PAGES: { blobs: Blob[]; title: string; body: string }[] = [
  { blobs: [{ shape: 'cookie9', bg: 'primary', fg: 'onPrimary', icon: 'data', size: 180, x: 30, y: 10 }, { shape: 'clover', bg: 'tertiaryContainer', fg: 'onTertiaryContainer', icon: 'spark', size: 120, x: 232, y: 40 }, { shape: 'sunny', bg: 'warningContainer', fg: 'onWarningContainer', icon: 'hourglass', size: 130, x: 96, y: 196 }], title: 'Compra internet de olhos abertos', body: 'Escolhe o teu pacote no catálogo, indica a hora de ativação e o DataSense faz o resto.' },
  { blobs: [{ shape: 'burst', bg: 'tealContainer', fg: 'onTealContainer', icon: 'balance', size: 170, x: 40, y: 40 }, { shape: 'cookie4', bg: 'primaryContainer', fg: 'onPrimaryContainer', icon: 'chart', size: 130, x: 200, y: 170 }], title: 'Vê para onde vão os teus MB', body: 'Conciliamos o que compraste, o que a operadora conta e o que o telemóvel mede — app a app, hora a hora.' },
  { blobs: [{ shape: 'clover', bg: 'successContainer', fg: 'onSuccessContainer', icon: 'savings', size: 170, x: 120, y: 20 }, { shape: 'cookie9', bg: 'warningContainer', fg: 'onWarningContainer', icon: 'notificationsActive', size: 120, x: 40, y: 190 }, { shape: 'sunny', bg: 'tertiaryContainer', fg: 'onTertiaryContainer', icon: 'shield', size: 110, x: 230, y: 200 }], title: 'Avisos antes de perderes dados', body: 'Alertas de expiração, ritmo de uso e o pacote ideal para o teu padrão. A tua conta guarda o histórico em segurança.' },
];

export function WelcomeScreen({ navigation }: RootScreenProps<'Welcome'>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const page = useDeviceStore((s) => s.welcomePage);
  const setPage = useDeviceStore((s) => s.setWelcomePage);
  const reason = useSessionStore((s) => s.reason);
  const guest = useAction(() => useSessionStore.getState().continueAsGuest(), snackbar);
  const ref = useRef<ScrollView>(null);
  const x = useRef(new Animated.Value(page * width)).current;
  const go = (p: number) => {
    ref.current?.scrollTo({ x: p * width, animated: true });
    setPage(p);
  };
  const onEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => setPage(Math.round(e.nativeEvent.contentOffset.x / width));
  return (
    <View style={{ flex: 1, backgroundColor: colors.surfaceContainerLow, paddingTop: insets.top }}>
      {reason === 'expired' ? (
        <View style={{ marginHorizontal: 16, marginTop: 8, padding: 12, borderRadius: 16, backgroundColor: colors.errorContainer }}>
          <Text variant="bodyMedium" color="onErrorContainer">A sessão terminou. Entra novamente para continuar.</Text>
        </View>
      ) : null}
      <Animated.ScrollView ref={ref} horizontal pagingEnabled showsHorizontalScrollIndicator={false} contentOffset={{ x: page * width, y: 0 }} onMomentumScrollEnd={onEnd} onScroll={Animated.event([{ nativeEvent: { contentOffset: { x } } }], { useNativeDriver: true })} scrollEventThrottle={16}>
        {PAGES.map((p, i) => (
          <View key={i} style={{ width, paddingHorizontal: 24 }}>
            <View style={{ height: 360, marginTop: 16 }}>
              {p.blobs.map((b, k) => (
                <Animated.View key={k} style={{ position: 'absolute', left: (b.x / 412) * width, top: b.y, transform: [{ translateX: x.interpolate({ inputRange: [(i - 1) * width, i * width, (i + 1) * width], outputRange: [60 * (k + 1), 0, -60 * (k + 1)] }) }] }}>
                  <ExpressiveShape shape={b.shape} size={b.size} color={b.bg} spin={20 + k * 6}>
                    <Icon name={b.icon} size={Math.round(b.size * 0.4)} color={colors[b.fg]} filled />
                  </ExpressiveShape>
                </Animated.View>
              ))}
            </View>
            <Text variant="displaySmall" style={{ marginTop: 8 }}>{p.title}</Text>
            <Text variant="bodyLarge" color="onSurfaceVariant" style={{ marginTop: 12 }}>{p.body}</Text>
          </View>
        ))}
      </Animated.ScrollView>
      <View style={{ paddingHorizontal: 24, paddingBottom: 24 + insets.bottom }}>
        <View style={{ flexDirection: 'row', gap: 6, marginBottom: 24 }}>
          {PAGES.map((_, i) => (
            <View key={i} style={{ height: 8, width: i === page ? 24 : 8, borderRadius: 4, backgroundColor: i === page ? colors.primary : colors.outlineVariant }} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button testID="welcome-login" label="Já tenho conta" variant="outlined" style={{ flex: 1 }} onPress={() => navigation.navigate('Login')} />
          <Button testID="welcome-next" label={page < PAGES.length - 1 ? 'Seguinte' : 'Criar conta'} trailingIcon="forward" style={{ flex: 1 }} onPress={() => (page < PAGES.length - 1 ? go(page + 1) : navigation.navigate('Register'))} />
        </View>
        <Button testID="welcome-guest" label="Continuar como convidado" variant="text" fullWidth loading={guest.busy} style={{ marginTop: 8 }} onPress={() => void guest.run()} />
      </View>
    </View>
  );
}
