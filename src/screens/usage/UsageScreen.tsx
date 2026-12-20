import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { AppLogo, BottomSheet, Button, Card, ChipRow, ConnectedButtonGroup, Donut, EmptyState, ErrorState, FilterChip, Icon, IconButton, LinearProgress, ListGroup, ListItem, LoadingBlock, Scaffold, Text, TrendChart, type ColorProp, type TrendProjection } from '@/components';
import type { AppsUsage, NetKind, Reconciliation as PackageReconciliation, UsageOverview } from '@/api/types';
import { fmt, startOfDay, DAY } from '@/domain/format';
import { appStyle } from '@/data/apps';
import { useActiveRecord, useGb } from '@/hooks';
import { metaOf, useAppMeta } from '@/native/appInfo';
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
  const usageError = useDataStore((s) => s.usageError);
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
      {usageError ? <Text variant="labelSmall" color="error">Falha ao enviar o consumo: {usageError.message}</Text> : null}
    </Card>
  );
}

/** Consumo diário do pacote com projeção de quando os dados acabam (ao ritmo dos últimos 3 dias). */
function DailyTrend({ rec, freeGb, expiresAt }: { rec: PackageReconciliation; freeGb: number; expiresAt: number | null }) {
  const gb = useGb();
  const days = rec.daily;
  const recent = days.slice(-3);
  const perDay = recent.reduce((s, x) => s + x.mb, 0) / Math.max(1, recent.length);
  const left = (freeGb * 1024) / (perDay || 1);
  const untilExpiry = expiresAt ? (expiresAt - Date.now()) / DAY : Number.POSITIVE_INFINITY;
  const runsOut = perDay > 1 && freeGb > 0.05 && left < untilExpiry;
  const projection: TrendProjection | null = runsOut ? { days: left, perDay, label: left < 1 ? 'Ao ritmo atual, os dados acabam em menos de 1 dia' : `Ao ritmo atual, os dados acabam em ~${Math.round(left)} ${Math.round(left) === 1 ? 'dia' : 'dias'}` } : null;
  return (
    <Card testID="daily-trend">
      <Text variant="titleMedium">Consumo diário</Text>
      <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginBottom: 6 }}>Este pacote · toca ou arrasta para ver cada dia</Text>
      <TrendChart values={days.map((x) => x.mb)} labels={days.map((x) => `${Number(x.day.slice(8))}/${Number(x.day.slice(5, 7))}`)} height={140} format={(v) => gb(v / 1024)} guide={rec.idealDailyMb > 0 ? rec.idealDailyMb : undefined} guideLabel="ideal por dia" projection={projection} />
      {!projection && perDay > 1 && freeGb > 0.05 ? <Text variant="labelMedium" color="success" style={{ marginTop: 6 }}>Ao ritmo atual, os dados chegam até ao fim da validade.</Text> : null}
    </Card>
  );
}

export function UsageScreen({ navigation }: TabScreenProps<'Usage'>) {
  const { colors: theme, dark } = useTheme();
  const gb = useGb();
  const active = useActiveRecord();
  const version = useDataStore((s) => s.version);
  const syncUsage = useDataStore((s) => s.syncUsage);
  const [range, setRange] = useState<Range>(1);
  const [traffic, setTraffic] = useState<Traffic>('all');
  const [net, setNet] = useState<NetKind>('mobile');
  const [showSystem, setShowSystem] = useState(false);
  const [filters, setFilters] = useState(false);
  const now = Date.now();
  const from = range === 0 ? startOfDay(now) : range === 1 ? (active?.activatedAt ?? now - 7 * DAY) : now - 30 * DAY;
  const res = useResource<AppsUsage>(() => api.usage.apps(from, Date.now(), { net }), [range, active?.id, version, net]);
  const d = res.data;
  // Consumo diário do pacote ativo (endpoint já existente, o mesmo do detalhe do pacote).
  const daily = useResource<PackageReconciliation | null>(() => (active ? api.records.reconciliation(active.id) : Promise.resolve(null)), [active?.id, version]);
  // Ao abrir o ecrã vai buscar logo as medições mais recentes ao Android.
  useEffect(() => {
    void syncUsage();
  }, [syncUsage]);

  // Ícones reais e apps do sistema (serviços sem ícone no lançador) vindos do Android.
  useAppMeta(d?.apps.map((a) => a.packageName) ?? []);
  const isSystem = (pkg: string) => metaOf(pkg)?.system === true;
  // Top 4 + “Outras”, com o filtro de tráfego aplicado; os serviços do sistema ficam recolhidos numa só linha.
  const pick = (a: { fgGb: number; bgGb: number; gb: number }) => (traffic === 'all' ? a.gb : traffic === 'background' ? a.bgGb : a.fgGb);
  const sorted = d ? [...d.apps].sort((a, b) => pick(b) - pick(a)).filter((a) => pick(a) > 0) : [];
  const user = showSystem ? sorted : sorted.filter((a) => !isSystem(a.packageName));
  const system = showSystem ? [] : sorted.filter((a) => isSystem(a.packageName));
  const head = user.slice(0, 4);
  const tail = user.slice(4);
  const rows = [
    ...head.map((a) => ({ key: a.packageName, label: a.label, value: pick(a), delta: a.deltaPct, pkg: a.packageName as string | null })),
    ...(tail.length ? [{ key: 'other', label: `Outras (${tail.length})`, value: tail.reduce((s, a) => s + pick(a), 0), delta: null as number | null, pkg: null as string | null }] : []),
    ...(system.length ? [{ key: 'system', label: `Sistema e serviços (${system.length})`, value: system.reduce((s, a) => s + pick(a), 0), delta: null as number | null, pkg: null as string | null }] : []),
  ];
  const total = rows.reduce((s, r) => s + r.value, 0);
  const max = Math.max(...rows.map((r) => r.value), 0.0001);
  const costPerGb = active?.costPerUsedGb ?? null;
  const colors: ColorProp[] = rows.map((r, i) => (r.key === 'other' || r.key === 'system' ? 'outlineVariant' : appStyle(r.key, i, dark).chart));

  return (
    <Scaffold title="Consumo" refreshing={res.refreshing} onRefresh={() => { void syncUsage(true).then(() => res.reload()); }} actions={<IconButton icon="schedule" accessibilityLabel="Horas e comportamento" onPress={() => navigation.navigate('Behavior')} />}>
      <ConnectedButtonGroup style={{ marginBottom: 12 }} value={range} onChange={setRange} options={[{ key: 0, label: 'Hoje', testID: 'rg-0' }, { key: 1, label: active ? 'Este pacote' : '7 dias', testID: 'rg-1' }, { key: 2, label: '30 dias', testID: 'rg-2' }]} />
      <View style={{ flexDirection: 'row', marginBottom: 16 }}>
        <FilterChip testID="filters-btn" icon="tune" selected={net !== 'mobile' || traffic !== 'all'} label={`${net === 'mobile' ? 'Dados móveis' : 'Wi‑Fi'} · ${TRAFFIC.find((t) => t.key === traffic)!.label}`} onPress={() => setFilters(true)} />
      </View>
      <BottomSheet visible={filters} onClose={() => setFilters(false)} testID="filters-sheet">
        <Text variant="headlineSmall" style={{ marginBottom: 16 }}>Filtros</Text>
        <Text variant="labelMedium" color="onSurfaceVariant" style={{ marginBottom: 8 }}>REDE</Text>
        <ConnectedButtonGroup value={net} onChange={setNet} options={[{ key: 'mobile', label: 'Dados móveis', testID: 'net-mobile' }, { key: 'wifi', label: 'Wi‑Fi', testID: 'net-wifi' }]} />
        <Text variant="labelMedium" color="onSurfaceVariant" style={{ marginBottom: 8 }}>TRÁFEGO</Text>
        <ChipRow style={{ marginBottom: 20 }} selectedIndex={TRAFFIC.findIndex((t) => t.key === traffic)}>
          {TRAFFIC.map((t) => (
            <FilterChip key={t.key} testID={`fg-${t.key}`} label={t.label} selected={traffic === t.key} onPress={() => setTraffic(t.key)} />
          ))}
        </ChipRow>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button testID="filters-reset" label="Repor" variant="tonal" style={{ flex: 1 }} onPress={() => { setNet('mobile'); setTraffic('all'); }} />
          <Button testID="filters-done" label="Concluído" style={{ flex: 1 }} onPress={() => setFilters(false)} />
        </View>
      </BottomSheet>
      {range === 1 && active && daily.data && daily.data.daily.length >= 2 ? <DailyTrend rec={daily.data} freeGb={active.freeGb} expiresAt={active.expiresAt} /> : null}
      {res.loading ? (
        <LoadingBlock />
      ) : res.error && !d ? (
        <ErrorState message={res.error.message} offline={res.error.kind === 'network'} onRetry={() => void res.reload()} />
      ) : !rows.length ? (
        <EmptyState testID="usage-empty" icon="chart" title="Ainda sem medições" body={HAS_NATIVE ? 'Concede o acesso de utilização e o DataSense começa a medir o consumo de cada app.' : 'O consumo por app é medido pela app Android e aparece aqui depois de sincronizado.'} />
      ) : (
        <>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
            <Donut values={rows.map((r) => r.value)} colors={colors} labels={rows.map((r) => r.label)} format={gb}>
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
              const st = r.key === 'other' || r.key === 'system' ? { brand: null, bg: theme.outline } : appStyle(r.key, i);
              const meta = r.pkg ? metaOf(r.pkg) : undefined;
              return (
                <ListItem key={r.key} testID={`app-${i}`} chevron={false} onPress={r.pkg ? () => navigation.navigate('AppDetail', { packageName: r.pkg!, label: r.label, from, to: Date.now() }) : r.key === 'system' ? () => setShowSystem(true) : undefined} leading={<AppLogo icon={meta?.icon} brand={st.brand} bg={st.bg} />} title={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Text variant="titleMedium" numberOfLines={1} style={{ flex: 1 }}>{r.label}</Text><Text variant="titleMedium" tabular style={{ flexShrink: 0 }}>{gb(r.value)}</Text></View>}>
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
