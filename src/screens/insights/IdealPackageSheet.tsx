import React, { useEffect, useRef, useState } from 'react';
import { Animated, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { BottomSheet, Button, EmptyState, ErrorState, ExpressiveShape, Icon, ListGroup, ListItem, LoadingBlock, Radio, Tag, Text } from '@/components';
import type { Need, PlanOption } from '@/api/types';
import { fmt } from '@/domain/format';
import { api } from '@/rn/api';
import { useResource } from '@/rn/resource';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';

const TAG: Record<PlanOption['tag'], { label: string; tone: 'solid' | 'warning' | 'error' | 'neutral' }> = { best: { label: 'Melhor', tone: 'solid' }, current: { label: 'Atual', tone: 'warning' }, waste: { label: 'Excesso', tone: 'error' }, ok: { label: 'Opção', tone: 'neutral' } };

/** Pacote ideal: o servidor estima a necessidade e compara o custo mensal de cada pacote. */
export function IdealPackageSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const updateSettings = useSessionStore((s) => s.updateSettings);
  const res = useResource<{ need: Need | null; options: PlanOption[] }>(() => (visible ? api.insights.ideal() : Promise.resolve({ need: null, options: [] })), [visible]);
  const [sel, setSel] = useState<string | null>(null);
  const opts = res.data?.options ?? [];
  const opt = opts.find((o) => o.packageId === sel) ?? opts[0];
  useEffect(() => setSel(opts[0]?.packageId ?? null), [res.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const pop = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    pop.setValue(0.97);
    Animated.spring(pop, { toValue: 1, useNativeDriver: true, friction: 5 }).start();
  }, [sel, pop]);
  const need = res.data?.need;
  const saving = opt?.savingsVsCurrent;
  const [bg, fg] = saving == null || saving === 0 ? [colors.surfaceContainerHigh, colors.onSurface] : saving > 0 ? [colors.successContainer, colors.onSuccessContainer] : [colors.errorContainer, colors.onErrorContainer];
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <ExpressiveShape shape="clover" size={48} color="tertiaryContainer" spin={20}>
          <Icon name="spark" filled color="onTertiaryContainer" />
        </ExpressiveShape>
        <View style={{ flex: 1 }}>
          <Text variant="titleLarge">Pacote ideal</Text>
          <Text variant="bodyMedium" color="onSurfaceVariant" tabular>{need ? `Previsão ${fmt(need.weeklyGb, 1)} GB/semana · ~${fmt(need.monthlyGb, 1)} GB/mês` : 'Com base no teu histórico'}</Text>
        </View>
      </View>
      {res.loading ? (
        <View style={{ marginTop: 18 }}><LoadingBlock rows={3} /></View>
      ) : res.error ? (
        <View style={{ marginTop: 18 }}><ErrorState message={res.error.message} offline={res.error.kind === 'network'} onRetry={() => void res.reload()} /></View>
      ) : !need || !opts.length ? (
        <View style={{ marginTop: 18 }}><EmptyState testID="ideal-empty" icon="stats" title="Poucos dados ainda" body="Regista um pacote com algum consumo ou aguarda as primeiras medições do telemóvel para recomendar." /></View>
      ) : (
        <>
          <ListGroup style={{ marginTop: 18 }}>
            {opts.map((o) => (
              <ListItem key={o.packageId} testID={`opt-${o.packageId}`} minHeight={60} selected={opt?.packageId === o.packageId} chevron={false} onPress={() => setSel(o.packageId)} leading={<Radio selected={opt?.packageId === o.packageId} />} title={o.topUp ? `${o.name} + ${o.topUp.name}` : o.name} subtitle={<Text variant="bodySmall" color={opt?.packageId === o.packageId ? 'onPrimaryContainer' : 'onSurfaceVariant'}>{`~${fmt(o.monthlyCost)} MZN/mês · ${fmt(o.costPerUsedGb, 2)} MZN/GB · sobram ${fmt(o.monthlyWasteGb, 1)} GB`}</Text>} trailing={<Tag label={TAG[o.tag].label} tone={TAG[o.tag].tone} />} />
            ))}
          </ListGroup>
          {opt ? (
            <Animated.View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: bg, borderRadius: 20, padding: 12, paddingHorizontal: 16, marginBottom: 16, transform: [{ scale: pop }] }}>
              <Icon name="savings" filled color={fg} size={22} />
              <View style={{ flex: 1 }}>
                <Text testID="ideal-result" variant="titleMedium" color={fg}>{saving == null ? `~${fmt(opt.monthlyCost)} MZN por mês` : saving > 0 ? `Poupas ~${fmt(saving)} MZN/mês` : saving < 0 ? `Gastas mais ~${fmt(-saving)} MZN/mês` : 'É o teu pacote atual'}</Text>
                <Text variant="bodySmall" color={fg}>{`${opt.topUp ? `${opt.name} + ${opt.topUp.name}` : opt.name}: ${fmt(opt.monthlyCost)} MZN/mês ao teu ritmo`}</Text>
              </View>
            </Animated.View>
          ) : null}
        </>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button testID="ideal-close" label="Fechar" variant="outlined" style={{ flex: 1 }} onPress={onClose} />
        <Button label="Lembrar na renovação" icon="alarm" style={{ flex: 2 }} onPress={async () => { onClose(); if (await updateSettings({ alerts: { renew: true } })) snackbar('Vamos lembrar-te antes de renovar'); }} />
      </View>
    </BottomSheet>
  );
}
