import React, { useEffect, useMemo, useState } from 'react';
import { dialUssd, HAS_NATIVE, openAccessibilitySettings, ussdServiceEnabled } from '@/native/device';
import { useDataStore } from '@/store/data';
import { View } from 'react-native';
import { BottomActionBar, Button, ChipRow, ConnectedButtonGroup, EmptyState, ExpressiveShape, FilterChip, IconButton, ListGroup, ListItem, LoadingBlock, Scaffold, SearchBar, Steps, Tag, Text } from '@/components';
import { pricePerGb, validity, volume, volumeLabel, DAY, HOUR } from '@/domain/format';
import { SORTS, bestValue, packageNotes, pkgMap, searchPackages, sellablePackages, sortPackages, useCatalogStore, type SortKey } from '@/store/catalog';
import { useRegisterDraft } from '@/store/register';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import { celebrate } from '@/store/success';
import type { RootScreenProps } from '@/navigation/types';
import { UssdAutoSheet } from '../home/UssdAutoSheet';
import { SmsScanSheet } from './SmsScanSheet';

/** Registo 1/3 — escolher o pacote no catálogo (servidor, com cache) ou ler a SMS. */
export function CatalogScreen({ navigation, route }: RootScreenProps<'Catalog'>) {
  const catalog = useCatalogStore((s) => s.catalog);
  const loading = useCatalogStore((s) => s.loading);
  const error = useCatalogStore((s) => s.error);
  const load = useCatalogStore((s) => s.load);
  const userOp = useSessionStore((s) => s.user?.operator ?? 'vodacom');
  const d = useRegisterDraft();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('price');
  const [auto, setAuto] = useState(false);
  const [scan, setScan] = useState(!!route.params?.sharedText || !!route.params?.scan);

  useEffect(() => {
    void load();
    if (d.source !== 'onboarding') d.prefill({ operator: userOp, source: 'catalog', editingId: null });
    else d.prefill({ editingId: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!catalog) return;
    const cats = catalog.operators.find((o) => o.id === d.operator)?.categories ?? [];
    if (!cats.includes(d.category)) d.setCategory(cats[0] ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, d.operator]);
  useEffect(() => {
    if (route.params?.sharedText) setScan(true);
  }, [route.params?.sharedText]);

  const op = catalog?.operators.find((o) => o.id === d.operator) ?? null;
  const opPkgs = useMemo(() => sellablePackages(catalog, d.operator), [catalog, d.operator]);
  const list = useMemo(() => sortPackages(q ? searchPackages(opPkgs, q, volumeLabel) : opPkgs.filter((p) => p.category === d.category), sort), [q, opPkgs, d.category, sort]);
  const best = list.length > 1 ? bestValue(list) : null;
  const sel = d.packageId && catalog ? pkgMap(catalog).get(d.packageId) : null;
  const ok = !!sel && sel.operator === d.operator;

  const activateByUssd = () => {
    if (!ussdServiceEnabled()) {
      snackbar('Liga o serviço «DataSense · USSD» nas definições de acessibilidade e volta aqui');
      openAccessibilitySettings();
      return;
    }
    setAuto(true);
  };

  const next = () => {
    if (d.activatedAt > Date.now() || Date.now() - d.activatedAt > 9 * DAY) d.setActivatedAt(Date.now() - HOUR);
    navigation.navigate('ActivationTime');
  };

  return (
    <View style={{ flex: 1 }}>
      <Scaffold back="close" title="Escolher pacote" fixedTitle bottomInset={110} actions={<IconButton testID="paste" icon="paste" accessibilityLabel="Ler SMS de ativação" onPress={() => setScan(true)} />}>
        <Steps total={3} current={0} />
        {!catalog ? (
          error && !loading ? <EmptyState icon="cloudOff" title="Catálogo indisponível" body={error} action="Tentar novamente" onAction={() => void load(true)} /> : <LoadingBlock rows={4} />
        ) : (
          <>
            <SearchBar testID="cat-search" value={q} onChangeText={setQ} placeholder="Pesquisar: 6,5 GB, 200, mensal…" />
            <ConnectedButtonGroup value={d.operator} onChange={(o) => { setQ(''); d.setOperator(o, catalog.operators.find((x) => x.id === o)?.categories[0] ?? ''); }} options={catalog.operators.map((o) => ({ key: o.id, label: o.name, testID: `cop-${o.id}` }))} />
            {d.operator !== userOp ? (
              <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginHorizontal: 8, marginTop: -8, marginBottom: 10 }}>
                Operadora diferente do teu perfil ({catalog.operators.find((x) => x.id === userOp)?.name ?? userOp}).
              </Text>
            ) : null}
            <ChipRow style={{ marginBottom: 16 }} selectedIndex={q ? undefined : (op?.categories ?? []).indexOf(d.category)}>
              {(op?.categories ?? []).map((c) => (
                <FilterChip key={c} testID={`cc-${c}`} label={c} count={opPkgs.filter((p) => p.category === c).length} selected={!q && d.category === c} onPress={() => { setQ(''); d.setCategory(c); }} />
              ))}
            </ChipRow>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 8, marginBottom: 8 }}>
              <Text variant="bodySmall" color="onSurfaceVariant">{list.length} {list.length === 1 ? 'pacote' : 'pacotes'}{q ? ` para “${q}”` : ` · ${d.category}`}</Text>
              <Button testID="sort" label={SORTS.find((s) => s.key === sort)!.label} icon="sort" size="small" variant="text" style={{ height: 32 }} onPress={() => { const n = SORTS[(SORTS.findIndex((s) => s.key === sort) + 1) % SORTS.length]!; setSort(n.key); snackbar(`Ordenado por ${n.label}`); }} />
            </View>
            {opPkgs.length === 0 ? (
              <EmptyState testID="cat-empty-op" icon="cloudOff" title={`Catálogo ${op?.name ?? ''} indisponível`} body="Ainda não temos os pacotes oficiais desta operadora. Escolhe outra operadora ou envia-nos o catálogo em Sobre › Enviar feedback." />
            ) : list.length === 0 ? (
              <EmptyState icon="search" title="Nenhum pacote encontrado" body="Experimenta outro volume ou preço." />
            ) : (
              <ListGroup>
                {list.map((p) => {
                  const on = p.id === d.packageId;
                  const v = volume(p);
                  return (
                    <ListItem
                      key={p.id}
                      testID={`pk-${p.id}`}
                      selected={on}
                      chevron={false}
                      onPress={() => d.pick(p.id)}
                      leading={
                        <ExpressiveShape shape={on ? 'cookie9' : 'sunny'} size={52} color={on ? 'primary' : 'secondaryContainer'} style={on ? { transform: [{ rotate: '8deg' }, { scale: 1.06 }] } : undefined}>
                          <Text variant="labelLarge" emphasized color={on ? 'onPrimary' : 'onSecondaryContainer'} align="center" style={{ lineHeight: 16 }}>
                            {v.value}
                            {'\n'}
                            <Text variant="labelSmall" color={on ? 'onPrimary' : 'onSecondaryContainer'} style={{ fontSize: 10 }}>{v.unit}</Text>
                          </Text>
                        </ExpressiveShape>
                      }
                      title={p.name}
                      subtitle={
                        <View style={{ gap: 4 }}>
                          <Text variant="bodySmall" color={on ? 'onPrimaryContainer' : 'onSurfaceVariant'}>{`${validity(p)} · ${pricePerGb(p)} MZN/GB`}</Text>
                          {packageNotes(p).length ? <Text variant="bodySmall" color={on ? 'onPrimaryContainer' : 'tertiary'}>{packageNotes(p).join(' · ')}</Text> : null}
                          {best?.id === p.id ? <Tag label="Melhor MZN/GB" tone="success" /> : null}
                        </View>
                      }
                      trailing={
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text variant="titleMedium" tabular color={on ? 'onPrimaryContainer' : 'onSurface'}>{p.price}</Text>
                          <Text variant="bodySmall" color="onSurfaceVariant">MZN</Text>
                        </View>
                      }
                    />
                  );
                })}
              </ListGroup>
            )}
            {op ? <Text variant="bodySmall" color="onSurfaceVariant" style={{ paddingHorizontal: 12 }}>{op.official ? '' : '⚠ '}{op.source}</Text> : null}
            {op && opPkgs.length ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, marginTop: 4 }}>
                <Text variant="bodySmall" color="onSurfaceVariant" style={{ flex: 1 }}>Ativar: {(sel && sel.operator === d.operator ? sel : list[0])?.activation ?? op.ussd}</Text>
                {HAS_NATIVE && ok ? <Button testID="cat-ussd" label="Ativar aqui" icon="dialpad" size="small" variant="tonal" onPress={activateByUssd} /> : null}
                <Button testID="cat-dial" label={`Marcar ${op.ussd}`} icon="dialpad" size="small" variant="text" onPress={() => void dialUssd(op.ussd).catch(() => snackbar('Não foi possível abrir o marcador'))} />
              </View>
            ) : null}
          </>
        )}
      </Scaffold>
      <BottomActionBar>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text variant="titleSmall" numberOfLines={1}>{ok ? sel!.name : 'Nenhum pacote'}</Text>
          <Text variant="bodySmall" color="onSurfaceVariant" numberOfLines={1}>{ok ? `${volumeLabel(sel!)} · ${validity(sel!)} · ${sel!.price} MZN` : 'Escolhe da lista'}</Text>
        </View>
        <Button testID="cat-next" label="Continuar" trailingIcon="forward" disabled={!ok} onPress={next} />
      </BottomActionBar>
      {ok ? (
        <UssdAutoSheet
          visible={auto}
          operator={d.operator}
          goal={{ kind: 'activate', pkg: { name: sel!.name, priceMzn: sel!.price, volumeMb: sel!.mb ?? Math.round(sel!.gb * 1024), category: sel!.category, validityDays: sel!.days } }}
          onClose={() => setAuto(false)}
          onActivated={() => {
            setAuto(false);
            celebrate('Pacote ativado', `${sel!.name} · confirmado pela operadora`);
            d.setActivatedAt(Date.now());
            navigation.navigate('ActivationTime');
          }}
        />
      ) : null}
      <SmsScanSheet
        visible={scan}
        initialText={route.params?.sharedText}
        onClose={() => setScan(false)}
        onUse={({ packageId, activatedAt }) => {
          const p = pkgMap(catalog!).get(packageId)!;
          d.prefill({ operator: p.operator, category: p.category, packageId, activatedAt: activatedAt && activatedAt <= Date.now() ? activatedAt : Date.now() - HOUR, source: d.source === 'onboarding' ? 'onboarding' : route.params?.sharedText ? 'share' : 'sms' });
          setScan(false);
          setTimeout(() => navigation.navigate('ActivationTime'), 250);
        }}
        onBalance={(remainingGb, packageId) => {
          // SMS de saldo partilhada/colada: atualiza o pacote ativo correspondente.
          const recs = useDataStore.getState().records.filter((r) => r.status === 'active');
          const target = (packageId && recs.find((r) => r.packageId === packageId)) || (recs.length === 1 ? recs[0] : null);
          setScan(false);
          if (!target) {
            snackbar(recs.length ? 'Há mais de um pacote ativo: atualiza o saldo no detalhe do pacote.' : 'Não tens nenhum pacote ativo para atualizar.');
            return;
          }
          void useDataStore
            .getState()
            .addReading(target.id, remainingGb, 'sms')
            .then((r) => snackbar(r.queued ? 'Sem ligação: saldo será enviado quando a rede voltar' : 'Saldo atualizado a partir da SMS'))
            .catch((e: unknown) => snackbar(e instanceof Error ? e.message : 'Não foi possível guardar'));
        }}
      />
    </View>
  );
}
