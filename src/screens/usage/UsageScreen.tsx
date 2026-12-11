import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { AppGlyph, Card, ChipRow, ConnectedButtonGroup, Donut, EmptyState, ErrorState, FilterChip, Icon, IconButton, LinearProgress, ListGroup, ListItem, LoadingBlock, Scaffold, Text, type ColorProp } from '@/components';
import type { AppsUsage, NetKind, UsageOverview } from '@/api/types';
import { fmt, startOfDay, DAY } from '@/domain/format';
import { appStyle } from '@/data/apps';
import { useActiveRecord, useGb } from '@/hooks';
import { getDeviceTotals, HAS_NATIVE } from '@/native/device';
import { api } from '@/rn/api';
import { useResource } from '@/rn/resource';
import { useDataStore } from '@/store/data';
import type { TabScreenProps } from '@/navigation/types';

const H = 3_600_000;
type Range = 0 | 1 | 2;
type Traffic = 'all' | 'foreground' | 'background';
const TRAFFIC: { key: Traffic; label: string }[] = [
  { key: 'all', label: 'Todo o tráfego' },
  { key: 'foreground', label: 'Em uso' },
  { key: 'background', label: '2.º plano' },
];

const MB = 1024 ** 2;
const mbText = (bytes: number) => (bytes >= 1024 * MB ? `${fmt(bytes / (1024 * MB), 2)} GB` : `${fmt(bytes / MB)} MB`);

/**
 * Conciliação com o Android: o total que o sistema conta (Definições › Rede) face ao que o DataSense
 * guardou. Se divergirem, a medição está atrasada e é refeita ao tocar em «Atualizar».
 */
type ReconcileProps = { from: number; to: number; net: NetKind; version: number };
function Reconciliation(props: ReconcileProps) {
  return HAS_NATIVE ? <ReconcileCard {...props} /> : null;
}

function ReconcileCard({ from, to, net, version }: ReconcileProps) {
  const hourFrom = Math.floor(from / H) * H;
  const ov = useResource<UsageOverview>(() => api.usage.overview(hourFrom, to), [hourFrom, version]);
  const dev = useResource<{ mobileBytes: number; wifiBytes: number } | null>(() => getDeviceTotals(hourFrom, to), [hourFrom, version]);
  const syncedAt = useDataStore((s) => s.usageSyncedAt);
  const syncing = useDataStore((s) => s.usageSyncing);
  if (!ov.data || !dev.data) return null;
  const android = net === 'mobile' ? dev.data.mobileBytes : dev.data.wifiBytes;
  const ours = (net === 'mobile' ? ov.data.mobile.gb : ov.data.wifi.gb) * 1024 ** 3;
  const diff = android > 0 ? Math.abs(android - ours) / android : 0;
  const ok = diff < 0.03 || Math.abs(android - ours) < MB;
  const sims = ov.data.sims.filter((x) => x.sim > 0);
  return (
    <Card color="surfaceContainer" testID="reconcile" style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name={ok ? 'check' : 'sync'} color={ok ? 'success' : 'tertiary'} size={20} />
        <Text variant="titleSmall">{ok ? 'Confere com o Android' : syncing ? 'A atualizar medições…' : 'Medições por atualizar'}</Text>
      </View>
      <Text variant="bodySmall" color="onSurfaceVariant" tabular>
        Android contabilizou {mbText(android)} · DataSense {mbText(ours)} ({net === 'mobile' ? 'dados móveis' : 'Wi‑Fi'}).
      </Text>
      {sims.length > 1 ? (
        <Text variant="bodySmall" color="onSurfaceVariant" tabular>
          {sims.map((x) => `SIM ${x.sim}: ${fmt(x.gb, 2)} GB`).join(' · ')}
        </Text>
      ) : null}
      <Text variant="labelSmall" color="onSurfaceVariant">{syncedAt ? `Última atualização às ${new Date(syncedAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}` : 'Ainda sem atualização nesta sessão'}</Text>
    </Card>
  );
}

export function UsageScreen({ navigation }: TabScreenProps<'Usage'>) {
  const gb = useGb();
  const active = useActiveRecord();
  const version = useDataStore((s) => s.version);
  const syncUsage = useDataStore((s) => s.syncUsage);
  const [range, setRange] = useState<Range>(1);
  const [traffic, setTraffic] = useState<Traffic>('all');
  const [net, setNet] = useState<NetKind>('mobile');
  const now = Date.now();
  const from = range === 0 ? startOfDay(now) : range === 1 ? (active?.activatedAt ?? now - 7 * DAY) : now - 30 * DAY;
  const res = useResource<AppsUsage>(() => api.usage.apps(from, Date.now(), { net }), [range, active?.id, version, net]);
  const d = res.data;
  // Ao abrir o ecrã vai buscar logo as medições mais recentes ao Android.
  useEffect(() => {
    void syncUsage();
  }, [syncUsage]);

  // Top 4 + “Outras”, com o filtro de tráfego aplicado.
  const pick = (a: { fgGb: number; bgGb: number; gb: number }) => (traffic === 'all' ? a.gb : traffic === 'background' ? a.bgGb : a.fgGb);
  const sorted = d ? [...d.apps].sort((a, b) => pick(b) - pick(a)).filter((a) => pick(a) > 0) : [];
  const head = sorted.slice(0, 4);
  const tail = sorted.slice(4);
  const rows = [...head.map((a) => ({ key: a.packageName, label: a.label, value: pick(a), delta: a.deltaPct, pkg: a.packageName })), ...(tail.length ? [{ key: 'other', label: `Outras (${tail.length})`, value: tail.reduce((s, a) => s + pick(a), 0), delta: null as number | null, pkg: null as string | null }] : [])];
  const total = rows.reduce((s, r) => s + r.value, 0);
  const max = Math.max(...rows.map((r) => r.value), 0.0001);
  const costPerGb = active?.costPerUsedGb ?? null;
  const colors: ColorProp[] = rows.map((r, i) => (r.key === 'other' ? 'outlineVariant' : appStyle(r.key, i).chart));

  return (
    <Scaffold title="Consumo" refreshing={res.refreshing} onRefresh={() => { void syncUsage().then(() => res.reload()); }} actions={<IconButton icon="schedule" accessibilityLabel="Horas e comportamento" onPress={() => navigation.navigate('Behavior')} />}>
      <ConnectedButtonGroup value={range} onChange={setRange} options={[{ key: 0, label: 'Hoje', testID: 'rg-0' }, { key: 1, label: active ? 'Este pacote' : '7 dias', testID: 'rg-1' }, { key: 2, label: '30 dias', testID: 'rg-2' }]} />
      <ChipRow>
        <FilterChip testID="net-mobile" label="Dados móveis" selected={net === 'mobile'} onPress={() => setNet('mobile')} />
        <FilterChip testID="net-wifi" label="Wi‑Fi" selected={net === 'wifi'} onPress={() => setNet('wifi')} />
      </ChipRow>
      <ChipRow style={{ marginBottom: 16 }}>
        {TRAFFIC.map((t) => (
          <FilterChip key={t.key} testID={`fg-${t.key}`} label={t.label} selected={traffic === t.key} onPress={() => setTraffic(t.key)} />
        ))}
      </ChipRow>
      {res.loading ? (
        <LoadingBlock />
      ) : res.error && !d ? (
        <ErrorState message={res.error.message} offline={res.error.kind === 'network'} onRetry={() => void res.reload()} />
      ) : !rows.length ? (
        <EmptyState testID="usage-empty" icon="chart" title="Ainda sem medições" body={HAS_NATIVE ? 'Concede o acesso de utilização e o DataSense começa a medir o consumo de cada app.' : 'O consumo por app é medido pela app Android e aparece aqui depois de sincronizado.'} />
      ) : (
        <>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
            <Donut values={rows.map((r) => r.value)} colors={colors}>
              <Text variant="titleLarge" tabular>{fmt(total, 2)}</Text>
              <Text variant="labelSmall" color="onSurfaceVariant">{net === 'mobile' ? 'GB MÓVEIS' : 'GB WI‑FI'}</Text>
            </Donut>
            <View style={{ flex: 1 }}>
              <Text variant="bodySmall" color="onSurfaceVariant">{net === 'mobile' ? 'Custo atribuído' : 'Custo (Wi‑Fi não gasta pacote)'}</Text>
              <Text variant="headlineSmall" tabular>{net === 'mobile' && costPerGb ? `${fmt(Math.round(total * costPerGb))} MZN` : '—'}</Text>
              <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 8 }}>{traffic === 'all' ? 'Em segundo plano' : 'Do tráfego total'}</Text>
              <Text variant="titleMedium" tabular>{traffic === 'all' ? `${gb(d!.backgroundGb)} · ${d!.totalGb ? Math.round((d!.backgroundGb / d!.totalGb) * 100) : 0}%` : `${d!.totalGb ? Math.round((total / d!.totalGb) * 100) : 0}% de ${gb(d!.totalGb)}`}</Text>
            </View>
          </Card>
          <ListGroup>
            {rows.map((r, i) => {
              const st = r.key === 'other' ? { brand: null, bg: '#74777F' } : appStyle(r.key, i);
              return (
                <ListItem key={r.key} testID={`app-${i}`} chevron={false} onPress={r.pkg ? () => navigation.navigate('AppDetail', { packageName: r.pkg!, label: r.label, from, to: Date.now() }) : undefined} leading={<AppGlyph brand={st.brand} bg={st.bg} />} title={<View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text variant="titleMedium">{r.label}</Text><Text variant="titleMedium" tabular>{gb(r.value)}</Text></View>}>
                  <View style={{ marginVertical: 6 }}>
                    <LinearProgress percent={(r.value / max) * 100} color={colors[i]!} track="surfaceContainerHigh" />
                  </View>
                  <Text variant="bodySmall" color="onSurfaceVariant" tabular>
                    {Math.round((r.value / total) * 100)}%{costPerGb ? ` · ≈ ${fmt(Math.round(r.value * costPerGb))} MZN` : ''}
                    {traffic === 'all' && r.delta != null && Math.abs(r.delta) >= 5 ? <Text variant="bodySmall" color={r.delta > 0 ? 'error' : 'success'}>{` · ${r.delta > 0 ? '▲' : '▼'} ${Math.abs(r.delta)}%`}</Text> : null}
                  </Text>
                </ListItem>
              );
            })}
          </ListGroup>
        </>
      )}
      <Reconciliation from={from} to={now} net={net} version={version} />
      <Card color="surfaceContainer" onPress={() => navigation.navigate('Behavior')} testID="behav" style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
        <Icon name="grid" />
        <View style={{ flex: 1 }}>
          <Text variant="titleMedium">Mapa de horas</Text>
          <Text variant="bodySmall" color="onSurfaceVariant">Quando e em que apps gastas os teus dados</Text>
        </View>
        <Icon name="chevronRight" />
      </Card>
    </Scaffold>
  );
}
