import React, { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { Button, LeadingIcon, ListGroup, ListItem, Scaffold, SectionHeader, Switch, Text } from '@/components';
import { ago } from '@/domain/format';
import { getOemInfo, HAS_NATIVE, isIgnoringBatteryOptimizations, openAutoStartSettings, openBatterySettings, readSmsNightlyStatus, readSnapshot } from '@/native/device';
import { useNetSpeedStore } from '@/store/netspeed';
import { useSmsStore } from '@/store/sms';
import { useDeviceStore } from '@/store/device';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';

const H3 = 3 * 3600_000;
const DAY = 24 * 3600_000;

/** Nome do sistema do fabricante, para o botão de arranque automático. */
const OEM_NAME = { xiaomi: 'Xiaomi / MIUI', transsion: 'Tecno / Infinix / itel', huawei: 'Huawei / Honor', oppo: 'Oppo / Realme', vivo: 'Vivo', samsung: 'Samsung', other: 'o teu telemóvel' } as const;

export function BackgroundScreen(_: RootScreenProps<'SettingsBackground'>) {
  const installedAt = useDeviceStore((s) => s.installedAt);
  const [snap, setSnap] = useState(() => readSnapshot());
  const smsOn = useSmsStore((s) => s.enabled);
  const speedOn = useNetSpeedStore((s) => s.enabled);
  const setSpeed = useNetSpeedStore((s) => s.setEnabled);
  const [nightly, setNightly] = useState(() => readSmsNightlyStatus());
  const [now, setNow] = useState(() => Date.now());
  const [exempt, setExempt] = useState(() => isIgnoringBatteryOptimizations());
  const oem = getOemInfo();
  const refresh = useCallback(() => {
    setSnap(readSnapshot());
    setNightly(readSmsNightlyStatus());
    setExempt(isIgnoringBatteryOptimizations());
    setNow(Date.now());
  }, []);
  useEffect(refresh, [refresh]);
  // Ao voltar das definições do sistema, o estado da bateria atualiza-se sozinho.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => st === 'active' && refresh());
    return () => sub.remove();
  }, [refresh]);

  const lastRunAt = snap && snap.lastRunAt > 0 ? snap.lastRunAt : null;
  const stale = HAS_NATIVE && now - installedAt > DAY && (lastRunAt == null || now - lastRunAt > H3);
  const state = !HAS_NATIVE ? 'Só existe no Android' : stale ? 'Parece parada' : lastRunAt ? 'Ativa' : 'Ainda sem execuções';

  const openBattery = () => {
    if (!openBatterySettings()) snackbar('Não foi possível abrir as definições de bateria');
  };

  const openAutoStart = () => {
    const r = openAutoStartSettings();
    if (r === 'none') snackbar('Não foi possível abrir as definições de arranque automático');
    else if (r === 'generic') snackbar('Este telemóvel não tem um ecrã próprio: abrimos a lista de bateria');
  };

  return (
    <Scaffold back title="Medição em segundo plano" largeTitle="Medição em segundo plano">
      {stale ? (
        <ListGroup>
          <ListItem testID="bg-warning" leading={<LeadingIcon name="error" />} title="A medição parece parada" subtitle="Há mais de 3 horas sem medir. Abre as definições de bateria e deixa o DataSense funcionar sem restrições." />
        </ListGroup>
      ) : null}
      <SectionHeader title="Estado" />
      <ListGroup>
        <ListItem testID="bg-state" leading={<LeadingIcon name="sync" />} title="Medição" subtitle={state} />
        <ListItem testID="bg-last-run" leading={<LeadingIcon name="schedule" />} title="Última execução" subtitle={lastRunAt ? ago(lastRunAt, now) : 'Ainda não houve'} />
        {HAS_NATIVE && exempt != null ? <ListItem testID="bg-battery-state" leading={<LeadingIcon name="battery" />} title="Sem restrições de bateria" subtitle={exempt ? 'Sim — o sistema não pára o DataSense para poupar bateria' : 'Não — o sistema pode parar a medição. Abre as definições de bateria e permite.'} /> : null}
        <ListItem testID="bg-last-error" leading={<LeadingIcon name="info" />} title="Último erro" subtitle={snap?.lastError ?? 'Nenhum'} />
        {HAS_NATIVE ? (
          <ListItem
            testID="bg-sms-nightly"
            leading={<LeadingIcon name="sms" />}
            title="Verificação diária de SMS (22h)"
            subtitle={!smsOn ? 'Desligada (ativa a leitura de SMS)' : nightly ? `${ago(nightly.lastRunAt, now)} · ${nightly.lastError ?? (nightly.lastCount ? `${nightly.lastCount} SMS de pacotes${nightly.notified ? ' · avisou' : ''}` : 'sem SMS novas')}` : 'Ainda sem execuções · corre uma vez por dia, sem usar dados'}
          />
        ) : null}
      </ListGroup>
      {HAS_NATIVE ? (
        <>
          <SectionHeader title="Velocidade da rede" />
          <ListGroup>
            <ListItem
              testID="bg-speed"
              leading={<LeadingIcon name="signal" />}
              title="Mostrar a velocidade na notificação"
              subtitle="Descarga e envio em tempo real, também no ícone da barra de estado. Pára com o ecrã desligado para poupar bateria."
              chevron={false}
              trailing={<Switch testID="bg-speed-switch" value={speedOn} onValueChange={(on) => void setSpeed(on).then((ok) => { if (!ok) snackbar('Não foi possível ligar a notificação de velocidade'); })} accessibilityLabel="Mostrar a velocidade na notificação" />}
            />
          </ListGroup>
        </>
      ) : null}
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginTop: 16 }}>
        O DataSense mede o teu consumo de vez em quando, mesmo com a app fechada. Em alguns telemóveis (Tecno, Infinix, itel, Xiaomi e outros) o sistema pára as apps para poupar bateria e a medição falha. Para evitar isso, permite que o DataSense funcione sem restrições de bateria e em arranque automático.
      </Text>
      <Button testID="bg-battery" label="Abrir definições de bateria" icon="battery" style={{ marginTop: 16 }} onPress={openBattery} />
      {HAS_NATIVE && oem?.autoStartKnown ? <Button testID="bg-autostart" label={`Arranque automático (${OEM_NAME[oem.family]})`} icon="settings" variant="tonal" style={{ marginTop: 8 }} onPress={openAutoStart} /> : null}
      <Button testID="bg-refresh" label="Atualizar estado" variant="text" style={{ marginTop: 8 }} onPress={refresh} />
    </Scaffold>
  );
}
