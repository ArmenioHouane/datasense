import React, { useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Button, Card, ErrorState, ExpressiveShape, Icon, IconButton, LeadingIcon, ListGroup, ListItem, LoadingBlock, Radio, Scaffold, SectionHeader, Switch, Tag, Text } from '@/components';
import type { OperatorId } from '@/api/types';
import { ago } from '@/domain/format';
import { getSimCards, HAS_NATIVE, openAccessibilitySettings, ussdServiceEnabled } from '@/native/device';
import { normalizeMzPhone, type DetectedSim } from '@/native/operator';
import { sellablePackages, useCatalogStore } from '@/store/catalog';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import { OPERATOR_BRAND } from '@/theme/tokens';
import type { RootScreenProps } from '@/navigation/types';

const COLORS: Record<OperatorId, string> = { vodacom: OPERATOR_BRAND.vodacom.brand, movitel: OPERATOR_BRAND.movitel.brand, tmcel: OPERATOR_BRAND.tmcel.brand };

export function SimScreen(_: RootScreenProps<'SettingsSim'>) {
  const settings = useSessionStore((s) => s.settings)!;
  const user = useSessionStore((s) => s.user)!;
  const update = useSessionStore((s) => s.updateSettings);
  const updateProfile = useSessionStore((s) => s.updateProfile);
  const { catalog, loading, error, updatedAt, load } = useCatalogStore();
  const [sims, setSims] = useState<DetectedSim[] | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const detectSims = async () => {
    setSimLoading(true);
    try {
      setSims(await getSimCards());
    } finally {
      setSimLoading(false);
    }
  };
  useEffect(() => {
    if (HAS_NATIVE && settings.dualSim) void detectSims();
  }, [settings.dualSim]);
  // O utilizador liga o serviço nas Definições do Android; ao voltar, atualiza o estado.
  const [ussdOn, setUssdOn] = useState(ussdServiceEnabled());
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => st === 'active' && setUssdOn(ussdServiceEnabled()));
    return () => sub.remove();
  }, []);

  const chooseOperator = async (op: OperatorId, slot?: number) => {
    try {
      if (op !== user.operator) await updateProfile({ operator: op });
      if (slot && slot !== settings.simSlot) await update({ simSlot: slot as 1 | 2 });
      snackbar(`Operadora: ${catalog?.operators.find((o) => o.id === op)?.name ?? op}`);
    } catch (e) {
      snackbar(e instanceof Error ? e.message : 'Não foi possível guardar');
    }
  };
  const refreshCatalog = async () => {
    const r = await load(true);
    snackbar(r ? (r.changed ? 'Catálogo atualizado' : 'Catálogo já está atualizado') : 'Sem ligação: a usar o catálogo guardado');
  };
  const counts = (op: OperatorId) => sellablePackages(catalog, op).length;

  return (
    <Scaffold back title="Operadora e SIM">
      <SectionHeader title={sims && sims.length ? 'Cartão SIM a medir' : 'Operadora principal'} />
      <ListGroup>
        {sims && sims.length
          ? sims.map((s) => (
              <ListItem key={s.subscriptionId} testID={`sim-${s.slot}`} selected={settings.simSlot === s.slot} chevron={false} onPress={() => s.operator && void chooseOperator(s.operator, s.slot)} leading={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}><Radio selected={settings.simSlot === s.slot} /><LeadingIcon name="sim" filled tone="secondary" /></View>} title={`SIM ${s.slot} · ${s.carrierName ?? 'Desconhecida'}`} subtitle={<Text variant="bodySmall" color="onSurfaceVariant">{[s.operator ? 'Operadora reconhecida' : 'Operadora não suportada', normalizeMzPhone(s.number), s.isDataDefault ? 'SIM de dados' : null].filter(Boolean).join(' · ')}</Text>} />
            ))
          : (['vodacom', 'movitel', 'tmcel'] as OperatorId[]).map((op) => (
              <ListItem key={op} testID={`opsel-${op}`} selected={user.operator === op} chevron={false} onPress={() => void chooseOperator(op)} leading={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}><Radio selected={user.operator === op} /><View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: COLORS[op] + '22', alignItems: 'center', justifyContent: 'center' }}><Icon name="sim" filled color={COLORS[op]} size={22} /></View></View>} title={catalog?.operators.find((o) => o.id === op)?.name ?? op} />
            ))}
        {HAS_NATIVE ? <ListItem leading={<LeadingIcon name="phone" />} title="Medir os dois SIM" subtitle="Separa consumo e pacotes por cartão" trailing={<Switch value={settings.dualSim} onValueChange={(v) => void update({ dualSim: v })} accessibilityLabel="Medir os dois SIM" />} /> : null}
        {HAS_NATIVE && (!sims || !sims.length) ? (
          <ListItem
            testID="detect-sim"
            leading={<LeadingIcon name="sim" />}
            title="Detetar cartões SIM"
            subtitle="O Android chama «telefone» a esta permissão, mas o DataSense lê apenas a operadora e a ranhura de dados."
            trailing={<Button label={simLoading ? 'A ler…' : 'Detetar'} size="small" variant="tonal" loading={simLoading} onPress={() => void detectSims()} />}
            chevron={false}
          />
        ) : null}
      </ListGroup>
      {!HAS_NATIVE ? <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginHorizontal: 16, marginTop: -8, marginBottom: 8 }}>A deteção do cartão SIM existe na app Android.</Text> : null}
      <SectionHeader title="Catálogo de pacotes" />
      {!catalog && loading ? <LoadingBlock rows={1} /> : null}
      {!catalog && !loading ? <ErrorState message={error ?? 'Catálogo indisponível.'} offline={!error} onRetry={() => void load(true)} /> : null}
      {catalog ? <Card>
        <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
          <ExpressiveShape shape="cookie9" size={48} color="successContainer"><Icon name="cloudDone" color="onSuccessContainer" /></ExpressiveShape>
          <View style={{ flex: 1 }}>
            <Text variant="titleMedium">{catalog ? `${catalog.packages.filter((p) => !p.retired).length} pacotes · ${catalog.operators.length} operadoras` : 'A carregar…'}</Text>
            <Text testID="cat-updated" variant="bodySmall" color="onSurfaceVariant">{catalog ? `Versão ${catalog.version}${updatedAt ? ` · verificado ${ago(updatedAt)}` : ' · em cache'}` : ''}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
          {catalog?.operators.map((o) => <Tag key={o.id} label={`${o.name} ${counts(o.id)}${o.official ? ' · oficial' : ' · por validar'}`} tone={o.official ? 'success' : 'warning'} />)}
        </View>
        <Button testID="cat-up" label={loading ? 'A verificar…' : 'Verificar atualizações'} icon="refresh" variant="tonal" fullWidth loading={loading} style={{ marginTop: 16 }} onPress={() => void refreshCatalog()} />
      </Card> : null}
      {sims && sims.length > 1 ? <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginHorizontal: 16, marginTop: -8, marginBottom: 8 }}>O Android só deixa medir o consumo do SIM de dados ativo; o consumo mostra a que SIM pertence cada medição.</Text> : null}
      <SectionHeader title="Códigos USSD" />
      {HAS_NATIVE ? (
        <ListGroup>
          <ListItem
            testID="ussd-service"
            leading={<LeadingIcon name={ussdOn ? 'checkCircle' : 'dialpad'} />}
            title="USSD dentro da app"
            subtitle={ussdOn ? 'Ativo: a resposta da operadora aparece no DataSense, sem abrir o marcador.' : 'Liga o serviço de acessibilidade «DataSense · USSD» para ler a resposta sem sair da app.'}
            trailing={ussdOn ? <Tag label="Ativo" tone="success" /> : <Button label="Ativar" size="small" variant="tonal" onPress={() => openAccessibilitySettings()} />}
            chevron={false}
          />
        </ListGroup>
      ) : null}
      <ListGroup>
        {(catalog?.operators ?? []).map((o) => (
          <ListItem key={o.id} leading={<LeadingIcon name="dialpad" />} title={o.name} subtitle="Consultar saldo e ativar pacotes" trailing={<View style={{ flexDirection: 'row', alignItems: 'center' }}><Text variant="titleMedium" style={{ fontFamily: 'monospace' }}>{o.ussd}</Text><IconButton icon="copy" size={40} accessibilityLabel={`Copiar ${o.ussd}`} onPress={async () => { await Clipboard.setStringAsync(o.ussd); snackbar(`Copiado: ${o.ussd}`); }} /></View>} />
        ))}
      </ListGroup>
    </Scaffold>
  );
}
