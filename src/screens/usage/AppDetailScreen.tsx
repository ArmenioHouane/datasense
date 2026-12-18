import React from 'react';
import { View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { AppLogo, BarChart, HOUR_AXIS, HOUR_TICKS, Card, ErrorState, Grid2, Icon, LeadingIcon, ListGroup, ListItem, LoadingBlock, Scaffold, Text, Tile } from '@/components';
import type { AppsUsage, Heatmap } from '@/api/types';
import { fmt } from '@/domain/format';
import { appStyle } from '@/data/apps';
import { useActiveRecord, useGb } from '@/hooks';
import { metaOf, useAppMeta } from '@/native/appInfo';
import { openAppSettings } from '@/native/device';
import { api } from '@/rn/api';
import { useResource } from '@/rn/resource';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';

export function AppDetailScreen({ route }: RootScreenProps<'AppDetail'>) {
  const { colors, dark } = useTheme();
  const gb = useGb();
  const { packageName, label, from, to } = route.params;
  const active = useActiveRecord();
  const res = useResource<[AppsUsage, Heatmap]>(() => Promise.all([api.usage.apps(from, to), api.usage.heatmap(from, to, { packageName })]), [packageName, from, to]);
  useAppMeta([packageName]);
  const st = appStyle(packageName, 0, dark);
  const app = res.data?.[0].apps.find((a) => a.packageName === packageName);
  const hourly = res.data?.[1].hourTotals ?? [];
  const peak = hourly.length ? hourly.indexOf(Math.max(...hourly)) : 0;
  const bgShare = app && app.gb > 0 ? app.bgGb / app.gb : 0;
  return (
    <Scaffold back title={label} largeTitle={null} refreshing={res.refreshing} onRefresh={() => void res.reload()}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, marginHorizontal: 4, marginBottom: 16 }}>
        <AppLogo icon={metaOf(packageName)?.icon} brand={st.brand} bg={st.bg} size={56} />
        <View style={{ flex: 1 }}>
          <Text variant="headlineMedium" numberOfLines={1}>{label}</Text>
          <Text variant="bodyMedium" color="onSurfaceVariant">{app ? `${Math.round(app.share * 100)}% do total no período` : packageName}</Text>
        </View>
      </View>
      {res.loading ? (
        <LoadingBlock />
      ) : res.error && !res.data ? (
        <ErrorState message={res.error.message} offline={res.error.kind === 'network'} onRetry={() => void res.reload()} />
      ) : app ? (
        <>
          <Grid2>
            <Tile>
              <Text variant="bodySmall" color="onSurfaceVariant">Dados móveis</Text>
              <Text variant="headlineSmall" tabular>{gb(app.gb)}</Text>
              <Text variant="bodySmall" color="onSurfaceVariant">{active?.costPerUsedGb ? `≈ ${fmt(Math.round(app.gb * active.costPerUsedGb))} MZN` : '—'}</Text>
            </Tile>
            <Tile>
              <Text variant="bodySmall" color="onSurfaceVariant">2.º plano</Text>
              <Text variant="headlineSmall" tabular>{gb(app.bgGb)}</Text>
              <Text variant="bodySmall" color="onSurfaceVariant">{Math.round(bgShare * 100)}% desta app</Text>
            </Tile>
          </Grid2>
          <Card>
            <Text variant="titleMedium">Por hora</Text>
            <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginBottom: 14 }}>{hourly.some((v) => v > 0) ? `Pico às ${peak}h` : 'Sem consumo por hora no período'}</Text>
            <BarChart values={hourly.map((v) => Math.max(0.5, v))} height={96} gap={3} highlight={peak} labels={HOUR_AXIS.labels} labelAt={HOUR_AXIS.at} tooltipLabels={HOUR_TICKS} tooltipValues={hourly} format={(v) => `${fmt(v)} MB`} />
          </Card>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text variant="bodySmall" color="onSurfaceVariant">Em uso {gb(app.fgGb)}</Text>
              <Text variant="bodySmall" color="onSurfaceVariant">2.º plano {gb(app.bgGb)}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 3, marginTop: 8 }}>
              <View style={{ flex: Math.max(0.01, 1 - bgShare), height: 10, borderRadius: 999, backgroundColor: colors.primary }} />
              <View style={{ flex: Math.max(0.01, bgShare), height: 10, borderRadius: 999, backgroundColor: colors.tertiary }} />
            </View>
          </Card>
          <ListGroup>
            <ListItem testID="app-settings" leading={<LeadingIcon name="layers" />} title="Dados em 2.º plano" subtitle="Restringir nas definições do Android" onPress={async () => { if (!(await openAppSettings(packageName))) snackbar('Disponível na app Android'); }} />
          </ListGroup>
          {bgShare > 0.2 ? (
            <Card color="tertiaryContainer" style={{ flexDirection: 'row', gap: 12 }}>
              <Icon name="spark" filled color="onTertiaryContainer" size={22} />
              <Text variant="bodyMedium" color="onTertiaryContainer" style={{ flex: 1 }}>{Math.round(bgShare * 100)}% do consumo desta app é em 2.º plano. Restringir os dados em 2.º plano pode poupar cerca de {gb(app.bgGb)} neste período.</Text>
            </Card>
          ) : null}
        </>
      ) : (
        <Card color="surfaceContainer"><Text variant="bodyMedium" color="onSurfaceVariant">Sem consumo desta app no período.</Text></Card>
      )}
    </Scaffold>
  );
}
