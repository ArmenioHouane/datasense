import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { BottomActionBar, Button, EmptyState, Icon, ListGroup, ListItem, LoadingBlock, Radio, Scaffold, SectionHeader, Text } from '@/components';
import type { OperatorId } from '@/api/types';
import { useTheme } from '@/theme/ThemeProvider';
import { OPERATOR_BRAND } from '@/theme/tokens';
import { pricePerGb, validity, volumeLabel, HOUR } from '@/domain/format';
import { getSimCards } from '@/native/device';
import { POPULAR, pkgMap, useCatalogStore } from '@/store/catalog';
import { useDeviceStore } from '@/store/device';
import { useRegisterDraft } from '@/store/register';
import { useSessionStore } from '@/store/session';
import type { RootScreenProps } from '@/navigation/types';

const SIM_SUB: Record<OperatorId, string> = { vodacom: '84 / 85', movitel: '86 / 87', tmcel: '82 / 83' };

export function OperatorScreen({ navigation }: RootScreenProps<'Operator'>) {
  const { dark } = useTheme();
  const catalog = useCatalogStore((s) => s.catalog);
  const loadCatalog = useCatalogStore((s) => s.load);
  const user = useSessionStore((s) => s.user)!;
  const updateProfile = useSessionStore((s) => s.updateProfile);
  const markOnboarded = useDeviceStore((s) => s.markOnboarded);
  const draft = useRegisterDraft();
  const [op, setOp] = useState<OperatorId>(user.operator);
  const [detected, setDetected] = useState<Partial<Record<OperatorId, string>>>({});

  useEffect(() => {
    if (!catalog) void loadCatalog();
    void getSimCards().then((sims) => {
      const d: Partial<Record<OperatorId, string>> = {};
      for (const s of sims) if (s.operator) d[s.operator] = `SIM ${s.slot} · detetado`;
      setDetected(d);
      const first = sims.find((s) => s.operator)?.operator;
      if (first) setOp(first);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const map = catalog ? pkgMap(catalog) : null;
  const sel = draft.packageId && map?.get(draft.packageId)?.operator === op ? map.get(draft.packageId)! : null;

  const choose = (o: OperatorId) => {
    setOp(o);
    const first = catalog?.operators.find((x) => x.id === o)?.categories[0] ?? '';
    draft.setOperator(o, first);
    draft.pick(POPULAR[o][1] ?? null);
  };

  const persistOperator = async () => {
    if (op !== user.operator) await updateProfile({ operator: op }).catch(() => undefined);
  };

  return (
    <View style={{ flex: 1 }}>
      <Scaffold back fixedTitle bottomInset={120} actions={<Text variant="labelMedium" color="onSurfaceVariant" style={{ paddingRight: 12 }}>PASSO 3 DE 3</Text>}>
        <Text variant="headlineMedium" style={{ marginHorizontal: 8, marginTop: 4, marginBottom: 6 }}>Qual é a tua operadora?</Text>
        <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginHorizontal: 8, marginBottom: 18 }}>{Object.keys(detected).length ? 'Detetámos o cartão SIM. Os pacotes já estão incluídos.' : 'Escolhe a operadora. Os pacotes já estão incluídos.'}</Text>
        <ListGroup>
          {(['vodacom', 'movitel', 'tmcel'] as OperatorId[]).map((o) => (
            <ListItem
              key={o}
              testID={`op-${o}`}
              selected={op === o}
              onPress={() => choose(o)}
              chevron={false}
              title={catalog?.operators.find((x) => x.id === o)?.name ?? o}
              subtitle={<Text variant="bodySmall" color={op === o ? 'onPrimaryContainer' : 'onSurfaceVariant'}>{detected[o] ?? SIM_SUB[o]}</Text>}
              leading={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                  <Radio selected={op === o} />
                  <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: OPERATOR_BRAND[o][dark ? 'dark' : 'light'].bg, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="sim" filled color={OPERATOR_BRAND[o][dark ? 'dark' : 'light'].fg} size={22} />
                  </View>
                </View>
              }
            />
          ))}
        </ListGroup>
        <SectionHeader title="Tens um pacote ativo agora?" />
        {!map ? (
          useCatalogStore.getState().error ? <EmptyState icon="cloudOff" title="Catálogo indisponível" body="Verifica a ligação e tenta novamente." action="Tentar novamente" onAction={() => void loadCatalog(true)} /> : <LoadingBlock rows={3} />
        ) : (
          POPULAR[op].length === 0 ? (
            <EmptyState testID="op-no-catalog" icon="cloudOff" title={`Catálogo ${catalog?.operators.find((x) => x.id === op)?.name ?? ''} indisponível`} body="Ainda não temos os pacotes oficiais desta operadora. Podes continuar sem pacote — o consumo é medido na mesma." />
          ) : (
          <ListGroup>
            {POPULAR[op].map((id) => {
              const p = map.get(id);
              if (!p) return null;
              const on = draft.packageId === id;
              return (
                <ListItem
                  key={id}
                  testID={`pop-${id}`}
                  selected={on}
                  chevron={false}
                  onPress={() => draft.prefill({ operator: op, category: p.category, packageId: id })}
                  leading={<Radio selected={on} />}
                  title={p.name}
                  subtitle={<Text variant="bodySmall" color={on ? 'onPrimaryContainer' : 'onSurfaceVariant'}>{`${volumeLabel(p)} · ${validity(p)} · ${pricePerGb(p)} MZN/GB`}</Text>}
                  trailing={<Text variant="titleMedium" tabular color={on ? 'onPrimaryContainer' : 'onSurface'}>{p.price}<Text variant="bodySmall" color="onSurfaceVariant"> MZN</Text></Text>}
                />
              );
            })}
          </ListGroup>
          )
        )}
        <Button label="Ver todos os pacotes" variant="text" trailingIcon="forward" style={{ alignSelf: 'flex-start' }} onPress={() => { void persistOperator(); draft.prefill({ operator: op, source: 'onboarding' }); navigation.navigate('Catalog'); }} />
      </Scaffold>
      <BottomActionBar>
        <Button testID="op-skip" label="Sem pacote" variant="outlined" size="small" style={{ height: 56, borderRadius: 28 }} onPress={() => { void persistOperator(); markOnboarded(user.id); }} />
        <Button
          testID="op-next"
          label={sel ? `Continuar com ${sel.name}` : 'Escolhe um pacote'}
          disabled={!sel}
          style={{ flex: 1 }}
          onPress={() => {
            void persistOperator();
            draft.prefill({ activatedAt: Date.now() - 3 * HOUR, source: 'onboarding' });
            navigation.navigate('ActivationTime');
          }}
        />
      </BottomActionBar>
    </View>
  );
}
