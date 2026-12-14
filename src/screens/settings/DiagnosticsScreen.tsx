import React, { useState } from 'react';
import { Platform, Share } from 'react-native';
import { Button, LeadingIcon, ListGroup, ListItem, Scaffold, SectionHeader, Text } from '@/components';
import { APP_VERSION } from '@/config/appInfo';
import { getEvents, logEvent, type DiagEvent } from '@/diagnostics';
import { ago } from '@/domain/format';
import { useCatalogStore } from '@/store/catalog';
import { useDataStore } from '@/store/data';
import { useSmsStore } from '@/store/sms';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';

const hhmm = (t: number) => new Date(t).toISOString().slice(11, 19);

export function DiagnosticsScreen(_: RootScreenProps<'SettingsDiagnostics'>) {
  const usageSyncedAt = useDataStore((s) => s.usageSyncedAt);
  const usageError = useDataStore((s) => s.usageError);
  const pending = useDataStore((s) => s.pendingOps.length);
  const catalog = useCatalogStore((s) => s.catalog);
  const catalogAt = useCatalogStore((s) => s.updatedAt);
  const [events, setEvents] = useState<DiagEvent[]>(() => getEvents());

  const syncLine = usageError ? `Erro ${ago(usageError.at)}: ${usageError.message}` : usageSyncedAt ? `Última sincronização ${ago(usageSyncedAt)}` : 'Ainda sem sincronização';
  const catalogLine = catalog ? `Versão ${catalog.version} · ${catalogAt ? `atualizado ${ago(catalogAt)}` : 'em cache'}` : 'Sem catálogo carregado';

  const report = () =>
    [
      `DataSense ${APP_VERSION}`,
      `Consumo: ${syncLine}`,
      `Fila offline: ${pending} ${pending === 1 ? 'operação pendente' : 'operações pendentes'}`,
      `Catálogo: ${catalogLine}`,
      '',
      ...events.map((e) => `${new Date(e.at).toISOString()} [${e.level}] ${e.area}: ${e.message}`),
    ].join('\n');

  /** Relatório completo em JSON: estado, aparelho e todos os eventos guardados. Sem telefone, nome ou ids. */
  const exportJson = async () => {
    try {
      const all = getEvents();
      const payload = {
        generatedAt: new Date().toISOString(),
        appVersion: APP_VERSION,
        platform: Platform.OS,
        osVersion: String(Platform.Version),
        model: (Platform.constants as { Model?: string } | undefined)?.Model ?? null,
        state: { usageSyncedAt: usageSyncedAt ?? null, usageError: usageError ?? null, pendingOps: pending, catalogVersion: catalog?.version ?? null, catalogUpdatedAt: catalogAt ?? null },
        counts: { error: all.filter((e) => e.level === 'error').length, warn: all.filter((e) => e.level === 'warn').length, info: all.filter((e) => e.level === 'info').length },
        // Só SMS de operadora que a app não percebeu, com o texto já limpo (sem números, códigos nem nomes). Serve para melhorar o leitor.
        smsNotUnderstood: useSmsStore.getState().unrecognized.map((u) => ({ at: new Date(u.date).toISOString(), sender: u.sender, reason: u.reason, text: u.body })),
        events: all.map((e) => ({ at: new Date(e.at).toISOString(), level: e.level, area: e.area, message: e.message })),
      };
      await Share.share({ title: `datasense-logs-${payload.generatedAt.slice(0, 10)}.json`, message: JSON.stringify(payload, null, 2) });
    } catch (e) {
      snackbar(e instanceof Error ? e.message : 'Não foi possível exportar os logs');
    }
  };

  const copy = async () => {
    try {
      await Share.share({ title: 'Relatório DataSense', message: report() });
    } catch (e) {
      snackbar(e instanceof Error ? e.message : 'Não foi possível partilhar o relatório');
    }
  };

  return (
    <Scaffold back title="Diagnóstico" largeTitle="Diagnóstico">
      <SectionHeader title="Estado" />
      <ListGroup>
        <ListItem leading={<LeadingIcon name="info" />} title="Versão da app" subtitle={APP_VERSION} />
        <ListItem leading={<LeadingIcon name="data" />} title="Sincronização do consumo" subtitle={syncLine} />
        <ListItem leading={<LeadingIcon name="storage" />} title="Fila offline" subtitle={`${pending} ${pending === 1 ? 'operação pendente' : 'operações pendentes'}`} />
        <ListItem leading={<LeadingIcon name="list" />} title="Catálogo de pacotes" subtitle={catalogLine} />
      </ListGroup>
      <SectionHeader title={`Eventos recentes (${events.length})`} />
      {events.length === 0 ? (
        <Text variant="bodyMedium" color="onSurfaceVariant">Sem eventos registados nesta sessão.</Text>
      ) : (
        <ListGroup>
          {events.slice(0, 50).map((e, i) => (
            <ListItem key={`${e.at}-${i}`} title={`${e.area} · ${e.level}`} subtitle={`${hhmm(e.at)} · ${e.message}`} />
          ))}
        </ListGroup>
      )}
      <Button testID="diag-copy" label="Copiar relatório" icon="share" style={{ marginTop: 16 }} onPress={() => void copy()} />
      <Button testID="diag-json" label="Exportar logs (JSON)" icon="download" variant="tonal" style={{ marginTop: 8 }} onPress={() => void exportJson()} />
      <Button label="Atualizar" variant="text" style={{ marginTop: 8 }} onPress={() => { logEvent('info', 'diagnostics', 'Lista atualizada'); setEvents(getEvents()); }} />
    </Scaffold>
  );
}
