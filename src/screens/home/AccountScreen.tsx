import { APP_VERSION } from '@/config/appInfo';
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { Avatar, Button, ConnectedButtonGroup, Dialog, ExpressiveShape, Icon, IconButton, Text, Touchable, type IconName } from '@/components';
import type { Settings } from '@/api/types';
import { fmt } from '@/domain/format';
import { operatorOf, useCatalogStore } from '@/store/catalog';
import { useDataStore } from '@/store/data';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps, RootStackParamList } from '@/navigation/types';
import { EditProfileSheet } from './EditProfileSheet';

const THEMES: { key: Settings['theme']; label: string; icon: IconName }[] = [
  { key: 'light', label: 'Claro', icon: 'lightMode' },
  { key: 'dark', label: 'Escuro', icon: 'darkMode' },
  { key: 'system', label: 'Sistema', icon: 'autoMode' },
];

const LINKS: { icon: IconName; label: string; to: keyof RootStackParamList | 'Packages' }[] = [
  { icon: 'package', label: 'Os meus pacotes', to: 'Packages' },
  { icon: 'bell', label: 'Notificações e alertas', to: 'SettingsAlerts' },
  { icon: 'settings', label: 'Definições', to: 'Settings' },
  { icon: 'privacy', label: 'Dados e privacidade', to: 'SettingsPrivacy' },
  { icon: 'help', label: 'Ajuda e feedback', to: 'SettingsAbout' },
];

/** Conta — estilo Google Play: perfil, resumo do mês, tema, atalhos e terminar sessão. */
export function AccountScreen({ navigation }: RootScreenProps<'Account'>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const user = useSessionStore((s) => s.user)!;
  const theme = useSessionStore((s) => s.settings?.theme ?? 'system');
  const updateSettings = useSessionStore((s) => s.updateSettings);
  const logout = useSessionStore((s) => s.logout);
  const catalog = useCatalogStore((s) => s.catalog);
  const month = useDataStore((s) => s.months.at(-1));
  const resetData = useDataStore((s) => s.reset);
  const [edit, setEdit] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [themeBusy, setThemeBusy] = useState(false);
  const pending = useDataStore((s) => s.pendingOps.length);

  const changeTheme = async (t: Settings['theme']) => {
    if (themeBusy || t === theme) return;
    setThemeBusy(true);
    try {
      if (await updateSettings({ theme: t })) snackbar(`Tema: ${THEMES.find((x) => x.key === t)!.label.toLowerCase()}`);
    } finally {
      setThemeBusy(false);
    }
  };

  const go = (to: (typeof LINKS)[number]['to']) => {
    if (to === 'Packages') navigation.popTo('Main', { screen: 'Packages' });
    else navigation.replace(to as 'Settings');
  };

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim, opacity: 0.35 }]} onPress={() => navigation.goBack()} accessibilityLabel="Fechar" />
      <View style={{ position: 'absolute', left: 8, right: 8, top: insets.top + 8, bottom: insets.bottom + 16, backgroundColor: colors.surfaceContainerLow, borderRadius: 28, overflow: 'hidden' }}>
        <ScrollView contentContainerStyle={{ padding: 8, paddingBottom: 20 }}>
          <View style={{ height: 56, flexDirection: 'row', alignItems: 'center' }}>
            <IconButton testID="acct-close" icon="close" accessibilityLabel="Fechar" onPress={() => navigation.goBack()} />
            <View style={{ position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 }} pointerEvents="none">
              <ExpressiveShape shape="cookie9" size={26} color="primary"><Icon name="data" size={15} color={colors.onPrimary} filled /></ExpressiveShape>
              <Text variant="titleLarge" style={{ fontSize: 20 }}>DataSense</Text>
            </View>
          </View>
          <View style={[styles.card, { backgroundColor: colors.surfaceContainerLowest }]}>
            <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
              <Avatar name={user.name} size={56} />
              <View style={{ flex: 1 }}>
                <Text variant="titleMedium">{user.name}</Text>
                {user.email ? <Text variant="bodyMedium" color="onSurfaceVariant">{user.email}</Text> : null}
                <Text variant="bodySmall" color="onSurfaceVariant">{operatorOf(catalog, user.operator)?.name ?? user.operator} · {user.phoneMasked}</Text>
              </View>
            </View>
            <View style={{ alignItems: 'center', marginTop: 14 }}>
              <Button testID="edit-profile" label="Editar perfil" size="small" variant="outlined" onPress={() => setEdit(true)} />
            </View>
          </View>
          <View style={[styles.card, { backgroundColor: colors.surfaceContainerLowest, paddingVertical: 14 }]}>
            <Text variant="labelSmall" color="onSurfaceVariant" style={{ marginBottom: 8 }}>{month ? month.label.toUpperCase() : 'ESTE MÊS'}</Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              {[
                [month ? `${fmt(month.spent)} MZN` : '—', 'gasto', 'onSurface'],
                [month ? `${fmt(month.usedGb, 1)} GB` : '—', 'usados', 'onSurface'],
                [month ? `${fmt(month.lostGb, 1)} GB` : '—', 'perdidos', 'error'],
              ].map(([v, l, c]) => (
                <View key={l} style={{ alignItems: 'center' }}>
                  <Text variant="titleMedium" color={c} tabular>{v}</Text>
                  <Text variant="bodySmall" color="onSurfaceVariant">{l}</Text>
                </View>
              ))}
            </View>
          </View>
          <View style={[styles.card, { backgroundColor: colors.surfaceContainerLowest, paddingVertical: 12 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 }}>
              <Icon name="contrast" size={22} />
              <Text variant="titleMedium" style={{ flex: 1 }}>Tema</Text>
              <Text variant="bodySmall" color="onSurfaceVariant">{THEMES.find((t) => t.key === theme)!.label}</Text>
            </View>
            <ConnectedButtonGroup style={{ marginBottom: 0 }} value={theme} onChange={(t) => void changeTheme(t)} options={THEMES.map((t) => ({ key: t.key, label: t.label, icon: t.icon, testID: `theme-${t.key}` }))} />
          </View>
          <View style={{ marginTop: 6 }}>
            {LINKS.map((l) => (
              <Touchable key={l.label} testID={`acct-${l.to}`} accessibilityRole="button" accessibilityLabel={l.label} onPress={() => go(l.to)} style={{ flexDirection: 'row', alignItems: 'center', gap: 20, paddingHorizontal: 20, paddingVertical: 14, borderRadius: 28 }}>
                <Icon name={l.icon} />
                <Text variant="bodyLarge" style={{ letterSpacing: 0.15 }}>{l.label}</Text>
              </Touchable>
            ))}
            <Touchable testID="acct-logout" accessibilityRole="button" accessibilityLabel="Terminar sessão" onPress={() => setConfirmOut(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 20, paddingHorizontal: 20, paddingVertical: 14, borderRadius: 28 }}>
              <Icon name="logout" color="error" />
              <Text variant="bodyLarge" color="error" style={{ letterSpacing: 0.15 }}>Terminar sessão</Text>
            </Touchable>
          </View>
          <View style={{ height: 1, backgroundColor: colors.outlineVariant, marginHorizontal: 16, marginVertical: 6 }} />
          <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <Touchable testID="acct-privacy" accessibilityRole="link" accessibilityLabel="Política de privacidade" onPress={() => navigation.navigate('Legal', { doc: 'privacy' })}><Text variant="bodySmall" color="primary">Política de privacidade</Text></Touchable>
            <Text variant="bodySmall" color="onSurfaceVariant">•</Text>
            <Touchable testID="acct-terms" accessibilityRole="link" accessibilityLabel="Termos de serviço" onPress={() => navigation.navigate('Legal', { doc: 'terms' })}><Text variant="bodySmall" color="primary">Termos de serviço</Text></Touchable>
            <Text variant="bodySmall" color="onSurfaceVariant">• v{APP_VERSION}</Text>
          </View>
        </ScrollView>
      </View>
      <EditProfileSheet visible={edit} onClose={() => setEdit(false)} />
      <Dialog
        visible={confirmOut}
        onClose={() => setConfirmOut(false)}
        icon="logout"
        title="Terminar sessão?"
        body={pending ? `Tens ${pending} ${pending === 1 ? 'alteração' : 'alterações'} por enviar. Se saíres agora, ${pending === 1 ? 'perde-se' : 'perdem-se'}.` : 'Os teus dados ficam guardados na conta. Podes entrar de novo a qualquer momento.'}
        actions={[
          { label: 'Cancelar', onPress: () => setConfirmOut(false) },
          { label: 'Terminar sessão', tone: 'error', testID: 'logout-ok', loading: leaving, onPress: async () => { setLeaving(true); resetData(); await logout(); } },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({ card: { borderRadius: 24, padding: 16, marginHorizontal: 4, marginBottom: 6 } });
