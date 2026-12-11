import { SmsToggleRow } from '../sms/SmsDetections';
import React, { useRef, useState } from 'react';
import { Share, View } from 'react-native';
import { BottomSheet, Button, Card, Dialog, ErrorState, Icon, LeadingIcon, ListGroup, ListItem, LoadingBlock, Scaffold, SectionHeader, Switch, Tag, Text, TextField, type IconName } from '@/components';
import type { Session } from '@/api/types';
import { ago } from '@/domain/format';
import { HAS_NATIVE, openBatteryOptimizationSettings, openExactAlarmSettings, openUsageAccessSettings, requestNotifications } from '@/native/device';
import { api } from '@/rn/api';
import { useAction, useResource } from '@/rn/resource';
import { useDataStore } from '@/store/data';
import { useDeviceStore } from '@/store/device';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';
import { usePermissionState, type PermissionState } from '../onboarding/usePermissionState';

const PERMS: { key: keyof PermissionState; icon: IconName; title: string; body: string }[] = [
  { key: 'usage', icon: 'data', title: 'Acesso de utilização', body: 'Obrigatório para medir o consumo' },
  { key: 'notifications', icon: 'bell', title: 'Notificações', body: 'Alertas de expiração e saldo' },
  { key: 'exactAlarm', icon: 'alarm', title: 'Alarmes exatos', body: 'Lembretes à hora certa' },
  { key: 'battery', icon: 'batterySaver', title: 'Sem restrição de bateria', body: 'Alertas em segundo plano' },
];

export function PrivacyScreen(_: RootScreenProps<'SettingsPrivacy'>) {
  const { state, refresh } = usePermissionState();
  const dev = useDeviceStore();
  const records = useDataStore((s) => s.records.length);
  const dataRefresh = useDataStore((s) => s.refresh);
  const settings = useSessionStore((s) => s.settings)!;
  const update = useSessionStore((s) => s.updateSettings);
  const logout = useSessionStore((s) => s.logout);
  const reset = useDataStore((s) => s.reset);
  const sessions = useResource<{ sessions: Session[] }>(() => api.me.sessions(), []);
  const [wipe, setWipe] = useState(false);
  const [pw, setPw] = useState(false);
  const [delAcc, setDelAcc] = useState<{ open: boolean; password: string }>({ open: false, password: '' });
  const [exporting, setExporting] = useState(false);
  const pendingWipe = useRef<ReturnType<typeof setTimeout> | null>(null);

  const grant = async (k: keyof PermissionState) => {
    if (k === 'usage') return HAS_NATIVE ? openUsageAccessSettings() : dev.set({ simulated: { ...dev.simulated, usage: true } });
    if (k === 'notifications') {
      if (!HAS_NATIVE) return dev.set({ simulated: { ...dev.simulated, notifications: true } });
      await requestNotifications();
      return refresh();
    }
    if (k === 'exactAlarm') {
      await openExactAlarmSettings();
      dev.set({ exactAlarmOpened: true });
    } else {
      await openBatteryOptimizationSettings();
      dev.set({ batteryOpened: true });
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await Share.share({ title: 'datasense-historico.csv', message: await api.me.exportCsv() });
    } catch (e) {
      snackbar(e instanceof Error ? e.message : 'Não foi possível exportar');
    } finally {
      setExporting(false);
    }
  };

  /** Apagar é adiado 5 s para permitir “Desfazer” (o servidor não guarda cópia). */
  const doWipe = () => {
    setWipe(false);
    pendingWipe.current = setTimeout(async () => {
      pendingWipe.current = null;
      try {
        await api.me.deleteData();
        await dataRefresh();
        snackbar('Dados apagados');
      } catch (e) {
        snackbar(e instanceof Error ? `Não foi possível apagar: ${e.message}` : 'Não foi possível apagar');
      }
    }, 5000);
    snackbar('A apagar o histórico…', { label: 'Desfazer', onPress: () => { if (pendingWipe.current) clearTimeout(pendingWipe.current); pendingWipe.current = null; snackbar('Cancelado'); } });
  };

  const revoke = useAction(async (id: string) => { await api.me.revokeSession(id); await sessions.reload(); }, snackbar, { success: 'Sessão terminada nesse dispositivo' });
  const deleteAccount = useAction(async () => { await api.me.deleteAccount(delAcc.password); reset(); await logout('deleted'); }, snackbar);

  return (
    <Scaffold back title="Dados e privacidade" largeTitle="Privacidade">
      <Card color="successContainer" style={{ flexDirection: 'row', gap: 14 }}>
        <Icon name="shield" filled color="onSuccessContainer" size={28} />
        <View style={{ flex: 1 }}>
          <Text variant="titleMedium" color="onSuccessContainer">O que guardamos na tua conta</Text>
          <Text variant="bodyMedium" color="onSuccessContainer" style={{ marginTop: 4 }}>Pacotes registados, saldos lidos, totais de consumo por app e hora, e as tuas definições. O texto das SMS nunca sai do telemóvel.</Text>
        </View>
      </Card>
      <SectionHeader title="Permissões neste telemóvel" />
      <ListGroup>
        {PERMS.map((x) => (
          <ListItem key={x.key} leading={<LeadingIcon name={x.icon} />} title={x.title} subtitle={x.body} trailing={state[x.key] ? <Tag label="Concedida" tone="success" /> : <Button testID={`grant-${x.key}`} label="Conceder" size="small" onPress={() => void grant(x.key)} />} />
        ))}
      </ListGroup>
      <SmsToggleRow testID="privacy-sms" />
      <SectionHeader title="Os teus dados" />
      <ListGroup>
        <ListItem leading={<LeadingIcon name="storage" />} title="Na tua conta" subtitle={`${records} ${records === 1 ? 'pacote registado' : 'pacotes registados'}`} />
        <ListItem testID="export" leading={<LeadingIcon name="download" />} title="Exportar histórico (CSV)" subtitle={exporting ? 'A preparar…' : 'Pacotes, consumo e custos'} chevron={false} onPress={exporting ? undefined : () => void exportCsv()} />
        <ListItem leading={<LeadingIcon name="hub" />} title="Partilhar estatísticas anónimas" subtitle="Ajuda a melhorar recomendações (opcional)" trailing={<Switch testID="share-stats" value={settings.shareAnonymousStats} onValueChange={(v) => void update({ shareAnonymousStats: v })} accessibilityLabel="Partilhar estatísticas anónimas" />} />
      </ListGroup>
      <SectionHeader title="Segurança" />
      <ListGroup>
        <ListItem testID="change-password" leading={<LeadingIcon name="password" />} title="Mudar palavra-passe" subtitle="Termina a sessão nos outros dispositivos" onPress={() => setPw(true)} />
      </ListGroup>
      <SectionHeader title="Dispositivos com sessão" />
      {sessions.loading ? (
        <LoadingBlock rows={1} />
      ) : sessions.error && !sessions.data ? (
        <ErrorState message={sessions.error.message} offline={sessions.error.kind === 'network'} onRetry={() => void sessions.reload()} />
      ) : (
        <ListGroup>
          {(sessions.data?.sessions ?? []).map((s) => (
            <ListItem key={s.id} leading={<LeadingIcon name="devices" />} title={s.device ?? 'Dispositivo'} subtitle={s.current ? 'Este dispositivo' : `Usado ${ago(s.lastUsedAt)}`} trailing={s.current ? <Tag label="Atual" tone="primary" /> : <Button label="Terminar" size="small" variant="text" loading={revoke.busy} onPress={() => void revoke.run(s.id)} />} />
          ))}
        </ListGroup>
      )}
      <ListGroup>
        <ListItem testID="wipe" leading={<LeadingIcon name="delete" tone="error" />} title={<Text variant="titleMedium" color="error">Apagar histórico</Text>} subtitle="Remove pacotes, saldos e consumo da conta" chevron={false} onPress={() => setWipe(true)} />
        <ListItem testID="delete-account" leading={<LeadingIcon name="delete" tone="error" />} title={<Text variant="titleMedium" color="error">Apagar conta</Text>} subtitle="Remove a conta e todos os dados, sem volta" chevron={false} onPress={() => setDelAcc({ open: true, password: '' })} />
      </ListGroup>

      <Dialog visible={wipe} onClose={() => setWipe(false)} icon="delete" iconTone="error" title="Apagar o histórico?" body={`Remove ${records} ${records === 1 ? 'pacote' : 'pacotes'}, os saldos lidos e o consumo medido. A conta e as definições ficam.`} actions={[{ label: 'Cancelar', onPress: () => setWipe(false) }, { label: 'Apagar', tone: 'error', testID: 'wipe-ok', onPress: doWipe }]} />
      <Dialog
        visible={delAcc.open}
        onClose={() => setDelAcc({ open: false, password: '' })}
        icon="delete"
        iconTone="error"
        title="Apagar a conta?"
        body="Confirma com a palavra-passe. Esta ação não pode ser anulada."
        actions={[{ label: 'Cancelar', onPress: () => setDelAcc({ open: false, password: '' }) }, { label: 'Apagar conta', tone: 'error', testID: 'delete-account-ok', loading: deleteAccount.busy, onPress: () => void deleteAccount.run() }]}
      >
        <TextField testID="delete-password" label="Palavra-passe" value={delAcc.password} onChangeText={(password) => setDelAcc((d) => ({ ...d, password }))} password error={deleteAccount.fieldError('password')} />
      </Dialog>
      <ChangePasswordSheet visible={pw} onClose={() => { setPw(false); void sessions.reload(); }} />
    </Scaffold>
  );
}

function ChangePasswordSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const act = useAction(() => api.me.changePassword(cur, next), snackbar, { success: 'Palavra-passe alterada · outras sessões terminadas' });
  const hint = next && (next.length < 8 || !/\d/.test(next) || !/[A-Za-zÀ-ÿ]/.test(next)) ? 'Mínimo 8 caracteres, com letras e números' : null;
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text variant="titleLarge" style={{ marginBottom: 16 }}>Mudar palavra-passe</Text>
      <TextField testID="pw-current" label="Palavra-passe atual" value={cur} onChangeText={setCur} password error={act.fieldError('currentPassword') ? 'A palavra-passe atual está incorreta' : null} />
      <TextField testID="pw-new" label="Nova palavra-passe" value={next} onChangeText={setNext} password error={act.fieldError('newPassword')} helper={hint ?? 'Mínimo 8 caracteres, com letras e números'} />
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
        <Button label="Cancelar" variant="outlined" style={{ flex: 1 }} onPress={onClose} />
        <Button testID="pw-save" label="Guardar" style={{ flex: 2 }} loading={act.busy} disabled={!cur || !next || !!hint} onPress={async () => { if ((await act.run()) !== null) { setCur(''); setNext(''); onClose(); } }} />
      </View>
    </BottomSheet>
  );
}
