import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { SHAPE } from '@/theme/tokens';
import { BarChart, HOUR_AXIS, HOUR_TICKS, Card, ChipRow, ConnectedButtonGroup, EmptyState, ErrorState, FilterChip, Grid2, HEAT_DAYS_LONG, HeatLegend, Heatmap, Icon, IconButton, LoadingBlock, Scaffold, Tag, Text, Tile, type IconName } from '@/components';
import type { AppsUsage, Heatmap as HeatmapData } from '@/api/types';
import { fmt, startOfDay, DAY } from '@/domain/format';
import { api } from '@/rn/api';
import { useResource } from '@/rn/resource';
import { useDataStore } from '@/store/data';
import type { RootScreenProps } from '@/navigation/types';

type Mode = { key: string; label: string; packageName?: string; background?: boolean };
const HEAT_DAYS_DOW = [1, 2, 3, 4, 5, 6, 0];

/** Mapa de horas 7×24 (fuso do utilizador, calculado no servidor) com filtros por app e comparação semanal. */
export function BehaviorScreen({ navigation }: RootScreenProps<'Behavior'>) {
  const { colors } = useTheme();
  const version = useDataStore((s) => s.version);
  const [week, setWeek] = useState<0 | 1>(0);
  const [modeKey, setModeKey] = useState('all');
  const [sel, setSel] = useState<{ day: number; hour: number } | null>(null);
  // Semana = últimos 7 dias (0) ou os 7 anteriores (1), alinhados ao fim de hoje.
  const end = startOfDay() + DAY;
  const to = end - week * 7 * DAY;
  const from = to - 7 * DAY;

  const apps = useResource<AppsUsage>(() => api.usage.apps(end - 14 * DAY, end), [version]);
  const modes: Mode[] = useMemo(() => [{ key: 'all', label: 'Total' }, ...(apps.data?.apps.slice(0, 2).map((a) => ({ key: a.packageName, label: a.label, packageName: a.packageName })) ?? []), { key: 'bg', label: '2.º plano', background: true }], [apps.data]);
  const mode = modes.find((m) => m.key === modeKey) ?? modes[0]!;
  const res = useResource<[HeatmapData, HeatmapData]>(() => Promise.all([api.usage.heatmap(from, to, { packageName: mode.packageName, background: mode.background }), api.usage.heatmap(from - 7 * DAY, from, { packageName: mode.packageName, background: mode.background })]), [from, to, mode.key, version]);
  const [cur, prev] = res.data ?? [null, null];

  const max = cur ? Math.max(...cur.mb.flat(), 0) : 0;
  const cells = cur ? cur.mb.map((row) => row.map((v) => (max ? v / max : 0))) : [];
  const total = cur ? cur.mb.flat().reduce((a, b) => a + b, 0) : 0;
  const prevTotal = prev ? prev.mb.flat().reduce((a, b) => a + b, 0) : 0;
  const peakHour = cur ? cur.hourTotals.indexOf(Math.max(...cur.hourTotals)) : 0;
  // Janela de 3 h com mais consumo
  let best = 0;
  let bestSum = -1;
  if (cur) for (let h = 0; h < 24; h++) {
    const s = cur.hourTotals[h]! + cur.hourTotals[(h + 1) % 24]! + cur.hourTotals[(h + 2) % 24]!;
    if (s > bestSum) { bestSum = s; best = h; }
  }
  const night = cur ? cur.mb.reduce((s, row) => s + row.slice(0, 6).reduce((a, b) => a + b, 0), 0) : 0;
  const dayTotals = cur ? cur.mb.map((r) => r.reduce((a, b) => a + b, 0)) : [];
  const busiest = dayTotals.length ? dayTotals.indexOf(Math.max(...dayTotals)) : 0;
  const change = prevTotal > 0 ? Math.round((total / prevTotal - 1) * 100) : null;
  const todayRow = week === 0 ? HEAT_DAYS_DOW.indexOf(new Date().getDay()) : undefined;
  const nowCell = week === 0 && todayRow != null ? { day: todayRow, hour: new Date().getHours() } : null;
  // Chama verde: a hora em que mais poupaste face à semana anterior (queda ≥ 30%, base ≥ 20 MB).
  let saving: { day: number; hour: number } | null = null;
  let savedMb = 0;
  if (cur && prev && week === 0) {
    let bestDrop = 0;
    for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) {
      const before = prev.mb[d]![h]!;
      const drop = before - cur.mb[d]![h]!;
      if (before >= 20 && drop >= before * 0.3 && drop > bestDrop) { bestDrop = drop; saving = { day: d, hour: h }; }
    }
    savedMb = prevTotal > total ? prevTotal - total : 0;
  }
  const peakLabel = cur && cur.peak.mb > 0 ? `${HEAT_DAYS_LONG[cur.peak.day]!.slice(0, 3)} ${cur.peak.hour}h` : null;
  const stats: { icon: IconName; label: string; value: string; sub: string }[] = [
    { icon: 'schedule', label: 'Hora de pico', value: `${best}h – ${(best + 3) % 24}h`, sub: total ? `${Math.round((bestSum / total) * 100)}% do consumo` : '—' },
    { icon: 'moon', label: 'Madrugada', value: `${fmt(night)} MB`, sub: 'entre 0h e 6h' },
    { icon: change != null && change < 0 ? 'trendDown' : 'trendUp', label: week === 0 ? 'Esta semana' : 'Semana anterior', value: change == null ? '—' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)}%`, sub: 'vs 7 dias antes' },
    { icon: 'calendar', label: 'Dia mais intenso', value: HEAT_DAYS_LONG[busiest]!, sub: `${fmt(dayTotals[busiest] ?? 0)} MB` },
  ];
  const detail = sel && cur ? { title: `${HEAT_DAYS_LONG[sel.day]} · ${sel.hour}:00–${sel.hour + 1}:00`, mb: cur.mb[sel.day]![sel.hour]! } : null;

  return (
    <Scaffold back title="Comportamento" refreshing={res.refreshing} onRefresh={() => void res.reload()} actions={<IconButton icon="chart" accessibilityLabel="Consumo por app" onPress={() => navigation.navigate('Main', { screen: 'Usage' })} />}>
      <ConnectedButtonGroup value={week} onChange={(w) => { setWeek(w); setSel(null); }} options={[{ key: 0, label: 'Esta semana', testID: 'wk-0' }, { key: 1, label: 'Semana anterior', testID: 'wk-1' }]} />
      <Card style={{ paddingHorizontal: 16, paddingVertical: 18 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
          <View>
            <Text variant="titleMedium">Mapa de horas</Text>
            <Text variant="bodySmall" color="onSurfaceVariant">MB por hora · 7 dias × 24 h</Text>
          </View>
          {peakLabel ? <Tag label={`Pico ${peakLabel}`} icon="flame" tone="warning" /> : null}
        </View>
        <ChipRow style={{ marginBottom: 14 }}>
          {modes.map((m) => (
            <FilterChip key={m.key} testID={`hmm-${m.key === 'all' || m.key === 'bg' ? m.key : m.label}`} label={m.label} selected={mode.key === m.key} onPress={() => { setModeKey(m.key); setSel(null); }} />
          ))}
        </ChipRow>
        {res.loading ? (
          <LoadingBlock rows={0} />
        ) : res.error && !cur ? (
          <ErrorState message={res.error.message} offline={res.error.kind === 'network'} onRetry={() => void res.reload()} />
        ) : total === 0 ? (
          <EmptyState testID="behavior-empty" icon="grid" title="Sem consumo neste período" body="O mapa enche-se à medida que o telemóvel envia as medições de cada hora." />
        ) : (
          <>
            <Heatmap cells={cells} peak={cur!.peak.mb > 0 ? cur!.peak : null} saving={saving} nowCell={nowCell} todayRow={todayRow} selected={sel} onSelect={(day, hour) => setSel({ day, hour })} tooltip={detail ? `${fmt(detail.mb)} MB` : null} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
              <HeatLegend />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}><Icon name="flame" size={14} color="warning" filled /><Text variant="bodySmall" color="onSurfaceVariant">pico</Text></View>
                {saving ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}><Icon name="flame" size={14} color="success" filled /><Text variant="bodySmall" color="onSurfaceVariant">poupança</Text></View> : null}
              </View>
            </View>
            <View style={{ marginTop: 12, padding: 10, paddingHorizontal: 12, borderRadius: SHAPE.medium, backgroundColor: colors.surfaceContainer, minHeight: 44 }} accessibilityLiveRegion="polite">
              {detail ? (
                <>
                  <Text variant="bodyMedium" emphasized>{detail.title}</Text>
                  <Text variant="bodyMedium" color="onSurfaceVariant">{fmt(detail.mb)} MB · {mode.label}</Text>
                </>
              ) : (
                <Text variant="bodyMedium" color="onSurfaceVariant">Toca numa célula para ver o detalhe da hora.</Text>
              )}
            </View>
          </>
        )}
      </Card>
      {cur && total > 0 ? (
        <>
          <Card>
            <Text variant="titleMedium">Total por hora</Text>
            <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginBottom: 12 }}>Pico às {peakHour}h</Text>
            <BarChart values={cur.hourTotals.map((v) => Math.max(v, max * 0.02))} height={72} gap={3} highlight={peakHour} labels={HOUR_AXIS.labels} labelAt={HOUR_AXIS.at} tooltipLabels={HOUR_TICKS} tooltipValues={cur.hourTotals} format={(v) => `${fmt(v)} MB`} />
          </Card>
          <Grid2>
            {stats.map((s) => (
              <Tile key={s.label}>
                <Icon name={s.icon} color="primary" size={22} />
                <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 6 }}>{s.label}</Text>
                <Text variant="titleLarge" tabular>{s.value}</Text>
                <Text variant="bodySmall" color="onSurfaceVariant">{s.sub}</Text>
              </Tile>
            ))}
          </Grid2>
          {saving && savedMb > 0 ? (
            <Card color="successContainer" testID="saving-card" style={{ flexDirection: 'row', gap: 12 }}>
              <Icon name="flame" filled color="success" size={22} />
              <Text variant="bodyMedium" color="onSuccessContainer" style={{ flex: 1 }}>
                Poupaste {fmt(savedMb)} MB face à semana anterior. A maior descida foi {HEAT_DAYS_LONG[saving.day]!.toLowerCase()} às {saving.hour}h (chama verde no mapa).
              </Text>
            </Card>
          ) : null}
          <Card color="tertiaryContainer" style={{ flexDirection: 'row', gap: 12 }}>
            <Icon name="spark" filled color="onTertiaryContainer" size={22} />
            <Text variant="bodyMedium" color="onTertiaryContainer" style={{ flex: 1 }}>
              O consumo concentra-se entre as {best}h e as {(best + 3) % 24}h ({total ? Math.round((bestSum / total) * 100) : 0}% da semana). {night > 100 ? `De madrugada gastaste ${fmt(night)} MB — sobretudo atualizações e cópias de segurança.` : ''}
            </Text>
          </Card>
        </>
      ) : null}
    </Scaffold>
  );
}
