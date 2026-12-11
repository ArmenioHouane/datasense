import { SmsToggleRow } from '../sms/SmsDetections';
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Button, Dialog, Icon, LeadingIcon, LinearProgress, ListGroup, ListItem, Scaffold, Tag, Text, type IconName } from '@/components';
import { HAS_NATIVE, openBatteryOptimizationSettings, openExactAlarmSettings, openUsageAccessSettings, requestNotifications } from '@/native/device';
import { useDeviceStore } from '@/store/device';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';
import { usePermissionState, type PermissionState } from './usePermissionState';

const ROWS: { key: keyof PermissionState; icon: IconName; title: string; body: string }[] = [
  { key: 'usage', icon: 'data', title: 'Acesso de utilização', body: 'Consumo por app e hora' },
  { key: 'notifications', icon: 'bell', title: 'Notificações', body: 'Alertas de expiração e saldo' },
  { key: 'exactAlarm', icon: 'alarm', title: 'Alarmes e lembretes', body: 'Avisar à hora exata' },
  { key: 'battery', icon: 'batterySaver', title: 'Sem restrição de bateria', body: 'Tecno, Infinix e Samsung param alertas' },
];

export function PermissionsScreen({ navigation }: RootScreenProps<'Permissions'>) {
  const { colors } = useTheme();
  const { state, refresh } = usePermissionState();
  const dev = useDeviceStore();
  const [dialog, setDialog] = useState(false);
  const asked = useRef(false);
  const done = Object.values(state).filter(Boolean).length;

  // Pede as notificações ao entrar, como no Android 13+.
  useEffect(() => {
    if (asked.current || state.notifications) return;
    asked.current = true;
    const t = setTimeout(() => void ask(), 650);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function ask() {
    if (!HAS_NATIVE) return setDialog(true);
    const ok = await requestNotifications();
    await refresh();
    snackbar(ok ? 'Notificações permitidas' : 'Podes ativar mais tarde nas definições');
  }

  async function grant(k: keyof PermissionState) {
    if (k === 'notifications') return ask();
    if (k === 'usage') return HAS_NATIVE ? openUsageAccessSettings() : dev.set({ simulated: { ...dev.simulated, usage: true } });
    if (k === 'exactAlarm') {
      await openExactAlarmSettings();
      dev.set({ exactAlarmOpened: true });
    } else {
      await openBatteryOptimizationSettings();
      dev.set({ batteryOpened: true });
    }
  }

  return (
    <Scaffold back fixedTitle actions={<Text variant="labelMedium" color="onSurfaceVariant" style={{ paddingRight: 12 }}>PASSO 2 DE 3</Text>}>
      <Text variant="headlineMedium" style={{ marginHorizontal: 8, marginTop: 4, marginBottom: 6 }}>Prepara o DataSense</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginHorizontal: 8, marginBottom: 16 }}>{done} de 4 autorizações concedidas.</Text>
      <View style={{ marginHorizontal: 8, marginBottom: 18 }}>
        <LinearProgress percent={(done / 4) * 100} />
      </View>
      <ListGroup>
        {ROWS.map((r) => {
          const on = state[r.key];
          return <ListItem key={r.key} title={r.title} subtitle={r.body} leading={on ? <LeadingIcon name="check" tone="success" /> : <LeadingIcon name={r.icon} />} trailing={on ? <Tag label="Feito" tone="success" /> : <Button testID={`perm-${r.key}`} size="small" variant={r.key === 'notifications' ? 'filled' : 'tonal'} label={r.key === 'notifications' ? 'Permitir' : 'Ativar'} onPress={() => void grant(r.key)} />} />;
        })}
      </ListGroup>
      <SmsToggleRow testID="perm-sms" />
      <Button testID="perm-continue" label="Continuar" fullWidth style={{ marginTop: 12 }} onPress={() => navigation.navigate('Operator')} />

      {/* Pré-visualização sem módulo nativo: diálogo igual ao do sistema. */}
      <Dialog visible={dialog} onClose={() => setDialog(false)} title="">
        <View style={{ alignItems: 'center' }}>
          <Icon name="bell" filled color={colors.primary} />
          <Text variant="headlineSmall" align="center" style={{ marginTop: 16, marginBottom: 24 }}>
            Permitir que o <Text variant="headlineSmall" emphasized>DataSense</Text> te envie notificações?
          </Text>
        </View>
        <View style={{ gap: 4 }}>
          <Button testID="notif-allow" label="Permitir" fullWidth variant="tonal" style={{ height: 48, borderRadius: 24, borderBottomLeftRadius: 8, borderBottomRightRadius: 8, backgroundColor: colors.primaryContainer }} color={colors.onPrimaryContainer} onPress={() => { dev.set({ simulated: { ...dev.simulated, notifications: true } }); setDialog(false); snackbar('Notificações permitidas'); }} />
          <Button label="Não permitir" fullWidth variant="tonal" style={{ height: 48, borderRadius: 24, borderTopLeftRadius: 8, borderTopRightRadius: 8, backgroundColor: colors.surfaceContainer }} color={colors.onSurface} onPress={() => { setDialog(false); snackbar('Podes ativar mais tarde'); }} />
        </View>
      </Dialog>
    </Scaffold>
  );
}
