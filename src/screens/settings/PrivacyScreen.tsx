import { SmsToggleRow } from '../sms/SmsDetections';
import '@/diagnostics';
import React, { useEffect, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Share, View } from 'react-native';
import { BottomSheet, Button, Card, Dialog, ErrorState, Icon, LeadingIcon, ListGroup, ListItem, LoadingBlock, Scaffold, SectionHeader, Switch, Tag, Text, TextField, type IconName } from '@/components';
import type { Session } from '@/api/types';
import { loadConsent, saveConsent } from '@/assistant/consent';
import { assistantEnabled } from '@/assistant/client';
import { assistantReachable } from '@/rn/assistant';
import { ago } from '@/domain/format';
import { HAS_NATIVE, openBatteryOptimizationSettings, openExactAlarmSettings, openUsageAccessSettings, requestNotifications } from '@/native/device';
import { api } from '@/rn/api';
import { useAction, useResource } from '@/rn/resource';
import { useDataStore } from '@/store/data';
import { useDeviceStore } from '@/store/device';
import { useSessionStore } from '@/store/session';
import { useSmsStore } from '@/store/sms';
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
  const smsAiConsent = useSmsStore((s) => s.aiConsent);
  const setSmsAiConsent = useSmsStore((s) => s.setAiConsent);
  const logout = useSessionStore((s) => s.logout);
  const reset = useDataStore((s) => s.reset);
  const sessions = useResource<{ sessions: Session[] }>(() => api.me.sessions(), []);
  const [wipe, setWipe] = useState(false);
  const [pw, setPw] = useState(false);
  const [delAcc, setDelAcc] = useState<{ open: boolean; password: string }>({ open: false, password: '' });
  const [exporting, setExporting] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [aiOn, setAiOn] = useState(false);
  const pendingWipe = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showAi = assistantEnabled() && assistantReachable();

  useEffect(() => {
    if (showAi) void loadConsent().then((c) => setAiOn(c === true));
  }, [showAi]);

  const toggleAi = async (v: boolean) => {
    setAiOn(v);
    await saveConsent(v).catch(() => undefined);
    snackbar(v ? 'Assistente e perfil por IA ativados' : 'IA desativada · o Perguntar usa o modo local');
  };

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

  const saveBackup = async () => {
    setBackingUp(true);
    try {
      const data = await api.me.backup();
      await Share.share({ title: 'datasense-copia-de-seguranca.json', message: JSON.stringify(data) });
    } catch (e) {
      snackbar(e instanceof Error ? e.message : 'Não foi possível guardar a cópia');
    } finally {
      setBackingUp(false);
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
        <ListItem testID="backup" leading={<LeadingIcon name="download" />} title="Guardar cópia de segurança" subtitle={backingUp ? 'A preparar…' : 'Ficheiro JSON com pacotes, saldos e consumo diário'} chevron={false} onPress={backingUp ? undefined : () => void saveBackup()} />
        <ListItem testID="restore" leading={<LeadingIcon name="storage" />} title="Restaurar cópia" subtitle="Cola o conteúdo de uma cópia guardada; nada existente é apagado" onPress={() => setRestoreOpen(true)} />
        {showAi ? <ListItem leading={<LeadingIcon name="spark" />} title="Assistente e perfil por IA" subtitle="Permite enviar resumos de pacotes e consumo (sem nome nem telefone) a modelos gratuitos de terceiros." trailing={<Switch testID="ai-consent" value={aiOn} onValueChange={(v) => void toggleAi(v)} accessibilityLabel="Assistente e perfil por IA" />} /> : null}
        {showAi ? <ListItem leading={<LeadingIcon name="paste" />} title="Ajuda da IA para SMS não reconhecidas" subtitle="Só envia o texto já limpo de dados pessoais quando tocares em pedir ajuda." trailing={<Switch testID="sms-ai-consent" value={smsAiConsent} onValueChange={(v) => { setSmsAiConsent(v); snackbar(v ? 'Ajuda da IA para SMS ativada' : 'Ajuda da IA para SMS desativada'); }} accessibilityLabel="Ajuda da IA para SMS não reconhecidas" />} /> : null}
        <ListItem leading={<LeadingIcon name="hub" />} title="Partilhar estatísticas anónimas" subtitle="Envia apenas erros técnicos anónimos (área, mensagem curta, versão da app, plataforma e modelo). Nunca telefone, nome, SMS ou consumo. Desligado, nada sai do telemóvel." trailing={<Switch testID="share-stats" value={settings.shareAnonymousStats} onValueChange={(v) => void update({ shareAnonymousStats: v })} accessibilityLabel="Partilhar estatísticas anónimas" />} />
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
      <RestoreSheet visible={restoreOpen} onClose={() => setRestoreOpen(false)} onDone={() => void dataRefresh()} />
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

const MAX_BACKUP_CHARS = 250_000;

/** Valida o texto colado (JSON de uma cópia). Devolve o objeto ou a mensagem de erro. */
function parseBackup(text: string): { ok: true; data: Record<string, unknown>; records: number } | { ok: false; error: string } {
  const t = text.trim();
  if (!t) return { ok: false, error: 'Cola aqui o conteúdo da cópia de segurança' };
  if (t.length > MAX_BACKUP_CHARS) return { ok: false, error: 'A cópia é grande demais para restaurar de uma vez' };
  let data: unknown;
  try {
    data = JSON.parse(t);
  } catch {
    return { ok: false, error: 'O texto não é uma cópia válida (JSON incompleto ou alterado)' };
  }
  const o = data as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.version !== 1 || !Array.isArray(o.records) || !Array.isArray(o.readings) || !Array.isArray(o.usage_daily)) {
    return { ok: false, error: 'Isto não parece uma cópia de segurança do DataSense' };
  }
  return { ok: true, data: o, records: o.records.length };
}

function RestoreSheet({ visible, onClose, onDone }: { visible: boolean; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const parsed = text.trim() ? parseBackup(text) : null;
  const problem = parsed && !parsed.ok ? parsed.error : null;

  const close = () => { setText(''); setConfirm(false); setResult(null); setError(null); onClose(); };
  const paste = async () => {
    const t = await Clipboard.getStringAsync().catch(() => '');
    if (!t) return snackbar('A área de transferência está vazia');
    setText(t);
    setResult(null);
    setError(null);
  };
  const run = async () => {
    const p = parseBackup(text);
    if (!p.ok) return setError(p.error);
    setBusy(true);
    setError(null);
    try {
      const r = await api.me.restore(p.data);
      setResult(`Restaurado: ${r.records.imported} pacotes, ${r.readings.imported} saldos e ${r.usageDaily.imported} dias de consumo. Já existiam: ${r.records.skipped} pacotes.${r.settingsApplied ? ' Definições aplicadas.' : ''}`);
      setText('');
      setConfirm(false);
      onDone();
    } catch (e) {
      setConfirm(false);
      setError(e instanceof Error ? e.message : 'Não foi possível restaurar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet visible={visible} onClose={close}>
      <Text variant="titleLarge" style={{ marginBottom: 8 }}>Restaurar cópia</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginBottom: 12 }}>Cola o conteúdo da cópia guardada. Só são acrescentados os registos que ainda não existem; nada é apagado nem substituído.</Text>
      {result ? (
        <>
          <Text testID="restore-result" variant="bodyLarge" style={{ marginBottom: 12 }}>{result}</Text>
          <Button label="Fechar" style={{ marginTop: 6 }} onPress={close} />
        </>
      ) : confirm && parsed?.ok ? (
        <>
          <Text variant="titleMedium" style={{ marginBottom: 6 }}>Restaurar {parsed.records} {parsed.records === 1 ? 'pacote' : 'pacotes'} da cópia?</Text>
          <Text variant="bodyMedium" color="onSurfaceVariant">Os dados atuais ficam como estão; é seguro repetir.</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
            <Button label="Voltar" variant="outlined" style={{ flex: 1 }} onPress={() => setConfirm(false)} />
            <Button testID="restore-confirm" label="Restaurar" style={{ flex: 2 }} loading={busy} onPress={() => void run()} />
          </View>
        </>
      ) : (
        <>
          <TextField testID="restore-text" label="Conteúdo da cópia (JSON)" value={text} onChangeText={(t) => { setText(t); setError(null); }} multiline numberOfLines={5} autoCapitalize="none" autoCorrect={false} style={{ minHeight: 110 }} error={problem ?? error} helper={parsed?.ok ? `${parsed.records} ${parsed.records === 1 ? 'pacote' : 'pacotes'} na cópia` : undefined} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
            <Button testID="restore-paste" label="Colar" variant="outlined" icon="paste" style={{ flex: 1 }} onPress={() => void paste()} />
            <Button testID="restore-go" label="Restaurar" style={{ flex: 1 }} disabled={!parsed?.ok} onPress={() => setConfirm(true)} />
          </View>
        </>
      )}
    </BottomSheet>
  );
}
