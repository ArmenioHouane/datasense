import React, { useState } from 'react';
import { Share } from 'react-native';
import { Button, LeadingIcon, ListGroup, ListItem, Scaffold, SectionHeader, Text } from '@/components';
import { APP_VERSION } from '@/config/appInfo';
import { getEvents, logEvent, type DiagEvent } from '@/diagnostics';
import { ago } from '@/domain/format';
import { useCatalogStore } from '@/store/catalog';
import { useDataStore } from '@/store/data';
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
      <Button label="Atualizar" variant="text" style={{ marginTop: 8 }} onPress={() => { logEvent('info', 'diagnostics', 'Lista atualizada'); setEvents(getEvents()); }} />
    </Scaffold>
  );
}
