import React, { useEffect, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '@/theme/ThemeProvider';
import { Button, Card, ChipRow, EmptyState, ErrorState, FilterChip, IconButton, LeadingIcon, ListGroup, ListItem, LoadingBlock, Scaffold, Tag, Text, type IconName } from '@/components';
import type { Insight } from '@/api/types';
import { ago } from '@/domain/format';
import { useActiveRecord } from '@/hooks';
import { api } from '@/rn/api';
import { useResource } from '@/rn/resource';
import { useDataStore } from '@/store/data';
import type { TabScreenProps } from '@/navigation/types';
import { IdealPackageSheet } from './IdealPackageSheet';
import { HabitsCard } from './HabitsCard';

const FILTERS: { key: 'all' | Insight['kind']; label: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'alert', label: 'Alertas' },
  { key: 'saving', label: 'Poupança' },
  { key: 'usage', label: 'Consumo' },
];

export function InsightsScreen({ navigation, route }: TabScreenProps<'Insights'>) {
  const { colors } = useTheme();
  const version = useDataStore((s) => s.version);
  const active = useActiveRecord();
  const [filter, setFilter] = useState<'all' | Insight['kind']>('all');
  const [ideal, setIdeal] = useState(false);
  const res = useResource<{ insights: Insight[] }>(() => api.insights.list(), [version]);
  useFocusEffect(React.useCallback(() => void res.reload(), [])); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (route.params?.openIdeal) setIdeal(true);
  }, [route.params?.openIdeal]);
  const all = res.data?.insights ?? [];
  const waste = all.find((i) => i.id === 'waste');
  const list = all.filter((i) => i.id !== 'waste' && (filter === 'all' || i.kind === filter));

  const open = (i: Insight) => {
    if (i.target === 'Home') return navigation.navigate('Home');
    if (i.target === 'Packages') return navigation.navigate('Packages');
    if (i.target === 'Behavior') return navigation.navigate('Behavior');
    if (i.target === 'Ideal') return setIdeal(true);
    if (i.target.startsWith('App:')) return navigation.navigate('AppDetail', { packageName: i.target.slice(4), label: i.title.split(' subiu')[0]!, from: Date.now() - 7 * 86_400_000, to: Date.now() });
    if (active) navigation.navigate('PackageDetail', { id: active.id, tab: 1 });
  };

  return (
    <Scaffold title="Insights" refreshing={res.refreshing} onRefresh={() => void res.reload()} actions={<IconButton icon="tune" accessibilityLabel="Preferências de alertas" onPress={() => navigation.navigate('SettingsAlerts')} />}>
      <ChipRow style={{ marginBottom: 16 }}>
        {FILTERS.map((f) => (
          <FilterChip key={f.key} testID={`if-${f.key}`} label={f.label} count={f.key === 'all' ? all.length : all.filter((i) => i.kind === f.key).length} selected={filter === f.key} onPress={() => setFilter(f.key)} />
        ))}
      </ChipRow>
      {res.loading ? (
        <LoadingBlock />
      ) : res.error && !res.data ? (
        <ErrorState message={res.error.message} offline={res.error.kind === 'network'} onRetry={() => void res.reload()} />
      ) : (
        <>
          {filter === 'all' || filter === 'usage' ? <HabitsCard version={version} /> : null}
          {filter === 'all' || filter === 'saving' ? (
            <Card color="tertiary">
              <Tag label="Poupança" icon="savings" style={{ backgroundColor: 'rgba(255,255,255,0.2)' }} color={colors.onTertiary} />
              <Text variant="titleLarge" color="onTertiary" style={{ marginTop: 12, marginBottom: 6 }}>{waste?.title ?? 'Qual é o pacote certo para ti?'}</Text>
              <Text variant="bodyMedium" color="onTertiary" style={{ opacity: 0.9 }}>{waste?.body ?? 'Comparamos os pacotes da tua operadora com o teu ritmo real de consumo.'}</Text>
              <Button testID="ideal" label="Ver pacote ideal" size="small" style={{ alignSelf: 'flex-start', marginTop: 14, backgroundColor: colors.onTertiary }} color={colors.tertiary} onPress={() => setIdeal(true)} />
            </Card>
          ) : null}
          {list.length ? (
            <ListGroup>
              {list.map((i) => (
                <ListItem key={i.id} testID={`ins-${i.id}`} chevron={false} onPress={() => open(i)} leading={<LeadingIcon name={i.icon as IconName} tone={i.tone} />} title={i.title} subtitle={i.body} trailing={<Text variant="bodySmall" color="onSurfaceVariant">{ago(i.at)}</Text>} />
              ))}
            </ListGroup>
          ) : (
            <EmptyState testID="ins-empty" icon="bulb" title={all.length ? 'Nada neste filtro' : 'Ainda sem insights'} body={all.length ? 'Experimenta outro filtro.' : 'Os insights aparecem à medida que registas pacotes e o telemóvel mede o consumo.'} />
          )}
        </>
      )}
      <IdealPackageSheet visible={ideal} onClose={() => { setIdeal(false); navigation.setParams({ openIdeal: undefined }); }} />
    </Scaffold>
  );
}
