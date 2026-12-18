import React, { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { exportWorkbook } from '@/export/files';
import { parseCsv, type Cell } from '@/export/xlsx';
import { useFocusEffect } from '@react-navigation/native';
import { ChipRow, EmptyState, Fab, FilterChip, Grid2, IconButton, LeadingIcon, LinearProgress, ListGroup, ListItem, LoadingBlock, Scaffold, SectionHeader, StatusBanner, Tag, Text, Tile } from '@/components';
import type { AppsUsage, HistoryFilter, PackageRecord } from '@/api/types';
import { fmt, relativeDay, shortDate, volumeLabel, DAY } from '@/domain/format';
import { useGb } from '@/hooks';
import { api } from '@/rn/api';
import { pkgMap, useCatalogStore } from '@/store/catalog';
import { matchesFilter, useDataStore, useVisibleRecords } from '@/store/data';
import { snackbar } from '@/store/snackbar';
import type { TabScreenProps } from '@/navigation/types';

const FILTERS: { key: HistoryFilter; label: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'active', label: 'Ativos' },
  { key: 'expired', label: 'Expirados' },
  { key: 'loss', label: 'Com perda' },
];
const MONTH_LONG = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

export function PackagesScreen({ navigation }: TabScreenProps<'Packages'>) {
  const gb = useGb();
  const data = useDataStore();
  const all = useVisibleRecords();
  const catalog = useCatalogStore((s) => s.catalog);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [extended, setExtended] = useState(true);
  const [exporting, setExporting] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void data.refresh();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  const map = catalog ? pkgMap(catalog) : null;
  const shown = all.filter((r) => matchesFilter(filter, r));
  const sum = useMemo(() => {
    const s = { count: 0, spent: 0, boughtGb: 0, lostGb: 0, lostMzn: 0 };
    for (const r of shown) {
      const p = map?.get(r.packageId);
      if (!p) continue;
      s.count++;
      s.spent += p.price;
      s.boughtGb += p.gb;
      s.lostGb += r.lostGb;
      s.lostMzn += r.lostMzn;
    }
    return s;
  }, [shown, map]);
  const groups = useMemo(() => {
    const out: { title: string; items: PackageRecord[] }[] = [];
    for (const r of shown) {
      const d = new Date(r.activatedAt);
      const title = r.status === 'active' || r.status === 'scheduled' ? 'Ativos' : `${MONTH_LONG[d.getMonth()]} ${d.getFullYear()}`;
      const last = out.at(-1);
      if (last && last.title === title) last.items.push(r);
      else out.push({ title, items: [r] });
    }
    return out;
  }, [shown]);
  const loss = sum.lostGb > 0.05;

  const exportCsv = async () => {
    setExporting(true);
    try {
      const now = Date.now();
      const [csv, mobile, wifi] = await Promise.all([api.me.exportCsv(), api.usage.apps(now - 30 * DAY, now, { net: 'mobile' }), api.usage.apps(now - 30 * DAY, now, { net: 'wifi' })]);
      const usageRows = (a: AppsUsage): Cell[][] => [['app', 'pacote_android', 'total_mb', 'em_uso_mb', 'segundo_plano_mb'], ...a.apps.map((x): Cell[] => [x.label, x.packageName, Math.round(x.gb * 1024 * 10) / 10, Math.round(x.fgGb * 1024 * 10) / 10, Math.round(x.bgGb * 1024 * 10) / 10])];
      const day = new Date().toISOString().slice(0, 10);
      const r = await exportWorkbook(`datasense-${day}.xlsx`, [{ name: 'Pacotes', rows: parseCsv(csv) }, { name: 'Dados móveis 30d', rows: usageRows(mobile) }, { name: 'Wi-Fi 30d', rows: usageRows(wifi) }], csv);
      if (r.kind === 'file') snackbar(`Guardado em Transferências: ${r.name}`);
    } catch (e) {
      snackbar(e instanceof Error ? e.message : 'Não foi possível exportar');
    } finally {
      setExporting(false);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Scaffold title="Pacotes" bottomInset={96} onScrollY={(y) => setExtended(y < 80)} refreshing={data.loading && data.loaded} onRefresh={() => void data.refresh()} actions={<IconButton testID="export" icon="download" accessibilityLabel="Exportar para Excel" disabled={exporting || !all.length} onPress={() => void exportCsv()} />}>
        <StatusBanner offline={data.offline} pending={data.pendingOps.length} syncing={data.syncing} />
        <ChipRow style={{ marginBottom: 16 }}>
          {FILTERS.map((f) => (
            <FilterChip key={f.key} testID={`hf-${f.key}`} label={f.label} count={all.filter((r) => matchesFilter(f.key, r)).length} selected={filter === f.key} onPress={() => setFilter(f.key)} />
          ))}
        </ChipRow>
        {!data.loaded ? (
          data.error ? <EmptyState icon={data.offline ? 'cloudOff' : 'error'} title={data.offline ? 'Sem ligação' : 'Não foi possível carregar'} body={data.error.message} action="Tentar novamente" onAction={() => void data.refresh()} /> : <LoadingBlock />
        ) : (
          <>
            <Grid2>
              <Tile>
                <Text variant="bodySmall" color="onSurfaceVariant">Gasto · {sum.count} pacotes</Text>
                <Text testID="sum-spent" variant="headlineSmall" tabular>{fmt(sum.spent)} MZN</Text>
                <Text variant="bodySmall" color="onSurfaceVariant">{gb(sum.boughtGb)} comprados</Text>
              </Tile>
              <Tile color={loss ? 'errorContainer' : 'successContainer'}>
                <Text variant="bodySmall" color={loss ? 'onErrorContainer' : 'onSuccessContainer'}>Expirou sem usar</Text>
                <Text variant="headlineSmall" color={loss ? 'onErrorContainer' : 'onSuccessContainer'} tabular>{gb(sum.lostGb)}</Text>
                <Text variant="bodySmall" color={loss ? 'onErrorContainer' : 'onSuccessContainer'}>≈ {fmt(Math.round(sum.lostMzn))} MZN perdidos</Text>
              </Tile>
            </Grid2>
            {groups.length === 0 ? (
              all.length === 0 ? <EmptyState testID="pk-empty" icon="package" title="Ainda sem pacotes" body="Regista o pacote que ativaste e o DataSense começa a medir o valor que tiras dele." action="Registar pacote" onAction={() => navigation.navigate('Catalog')} /> : <EmptyState icon="list" title="Nada aqui" body="Nenhum pacote corresponde a este filtro." action="Ver todos" onAction={() => setFilter('all')} />
            ) : (
              groups.map((g) => (
                <View key={g.title}>
                  <SectionHeader title={g.title} />
                  <ListGroup>
                    {g.items.map((r) => {
                      const p = map?.get(r.packageId);
                      if (!p) return null;
                      const pct = Math.min(100, (r.usedGb / p.gb) * 100);
                      const range = `${shortDate(r.activatedAt)} – ${r.expiresAt ? shortDate(r.expiresAt) : '∞'}`;
                      const active = r.status === 'active' || r.status === 'scheduled';
                      const [tone, label] = r.pending
                        ? (['primary', 'Por sincronizar'] as const)
                        : r.status === 'replaced'
                          ? (['neutral', 'Substituído'] as const)
                          : active
                            ? r.expiresAt && r.expiresAt - Date.now() < DAY
                              ? (['warning', `Expira ${relativeDay(r.expiresAt)}`] as const)
                              : (['success', 'Ativo'] as const)
                            : r.lostGb > 0.1
                              ? (['error', `${gb(r.lostGb)} expirou`] as const)
                              : (['success', 'Bem aproveitado'] as const);
                      return (
                        <ListItem
                          key={r.id}
                          testID={`rec-${r.id}`}
                          onPress={r.pending ? () => snackbar('A aguardar ligação para sincronizar') : () => navigation.navigate('PackageDetail', { id: r.id, tab: active ? 1 : 0 })}
                          chevron={false}
                          leading={<LeadingIcon name="package" tone={active ? 'primary' : 'neutral'} filled={active} />}
                          title={<Text variant="titleMedium">{p.name}</Text>}
                          subtitle={<Text variant="bodyMedium" color="onSurfaceVariant" tabular>{`${range} · ${gb(r.usedGb)} de ${volumeLabel(p)}`}</Text>}
                          trailing={
                            <View style={{ alignItems: 'flex-end' }}>
                              <Text variant="bodyMedium" tabular>{fmt(r.costPerUsedGb ?? p.price / p.gb, 2)}</Text>
                              <Text variant="bodySmall" color="onSurfaceVariant">{r.costPerUsedGb ? 'MZN/GB usado' : 'MZN/GB base'}</Text>
                            </View>
                          }
                        >
                          <View style={{ marginTop: 6, marginBottom: 4 }}>
                            <LinearProgress percent={pct} color={active ? 'primary' : 'success'} track="surfaceContainerHigh" />
                          </View>
                          <Tag label={label} tone={tone} />
                        </ListItem>
                      );
                    })}
                  </ListGroup>
                </View>
              ))
            )}
            {data.months.length > 1 ? (
              <>
                <SectionHeader title="Custo por GB usado" />
                <ListGroup>
                  {data.months.slice(-4).map((m) => (
                    <ListItem key={m.month} minHeight={52} title={<Text variant="bodyLarge">{m.label}</Text>} subtitle={`${fmt(m.spent)} MZN · ${m.count} pacotes`} trailing={<Text variant="titleMedium" tabular>{m.costPerUsedGb ? `${fmt(m.costPerUsedGb, 2)} MZN` : '—'}</Text>} />
                  ))}
                </ListGroup>
              </>
            ) : null}
          </>
        )}
      </Scaffold>
      <Fab testID="fab-pk" icon="add" label="Pacote" extended={extended} onPress={() => navigation.navigate('Catalog')} />
    </View>
  );
}

