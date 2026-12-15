import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useTheme } from '@/theme/ThemeProvider';
import { BarChart, BottomSheet, Button, Card, Dialog, EmptyState, ErrorState, Icon, IconButton, KeyValue, LinearProgress, ListGroup, ListItem, LoadingBlock, PrimaryTabs, Scaffold, SectionHeader, Text, TextField, WavyRing } from '@/components';
import type { Reconciliation } from '@/api/types';
import { ago, dateTime, fmt, parseVolumeInput, relativeDay, volumeLabel } from '@/domain/format';
import { useGb } from '@/hooks';
import { dialUssd, checkBalanceByUssd, HAS_NATIVE, openAccessibilitySettings, ussdServiceEnabled } from '@/native/device';
import { UssdAutoSheet } from './UssdAutoSheet';
import { parseUssdBalance } from '@/native/ussd';
import { api } from '@/rn/api';
import { useAction, useResource } from '@/rn/resource';
import { operatorOf, packageNotes, usePackage, useCatalogStore } from '@/store/catalog';
import { useDataStore, useVisibleRecords } from '@/store/data';
import { useRegisterDraft } from '@/store/register';
import { snackbar } from '@/store/snackbar';
import { celebrate } from '@/store/success';
import type { RootScreenProps } from '@/navigation/types';

const BALANCE_GOAL = { kind: 'balance' } as const;
const SOURCE_LABEL = { ussd: 'USSD', sms: 'SMS da operadora', manual: 'introduzido por ti' } as const;

export function PackageDetailScreen({ route, navigation }: RootScreenProps<'PackageDetail'>) {
  const { colors } = useTheme();
  const gb = useGb();
  const id = route.params.id;
  const record = useVisibleRecords().find((r) => r.id === id) ?? null;
  const p = usePackage(record?.packageId);
  const catalog = useCatalogStore((s) => s.catalog);
  const version = useDataStore((s) => s.version);
  const addReading = useDataStore((s) => s.addReading);
  const remove = useDataStore((s) => s.remove);
  const draft = useRegisterDraft();
  const [tab, setTab] = useState<0 | 1 | 2>(route.params.tab ?? 1);
  const [calc, setCalc] = useState(false);
  const [ussd, setUssd] = useState(false);
  const [session, setSession] = useState(false);
  const [manual, setManual] = useState<{ open: boolean; value: string; raw?: string }>({ open: false, value: '' });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const rec = useResource<Reconciliation>(() => api.records.reconciliation(id), [id, version]);

  const save = useAction(
    async (remainingGb: number, source: 'ussd' | 'sms' | 'manual') => addReading(id, remainingGb, source),
    snackbar,
    { success: (r) => { if (!r.queued) celebrate('Saldo atualizado', 'Conciliação recalculada'); return r.queued ? 'Sem ligação: saldo guardado para enviar' : 'Saldo atualizado · conciliação recalculada'; } },
  );
  const del = useAction(async () => remove(id), snackbar);

  const fromClipboard = useCallback(async () => {
    const text = await Clipboard.getStringAsync().catch(() => '');
    const b = text ? parseUssdBalance(text) : null;
    if (b) return void save.run(b.gb, 'sms');
    setManual({ open: true, value: '', raw: text ? 'Não encontrámos o saldo no texto copiado. Escreve-o abaixo.' : 'A área de transferência está vazia. Copia a SMS de saldo ou escreve o valor.' });
  }, [save]);

  const runUssd = async () => {
    setUssd(false);
    if (!p) return;
    // Com o serviço de acessibilidade ligado, o USSD corre dentro da app (sem abrir o marcador).
    if (ussdServiceEnabled()) return void setSession(true);
    const r = await checkBalanceByUssd(p.operator, null);
    if (r.kind === 'parsed') return void save.run(r.balance.gb, 'ussd');
    if (r.kind === 'error') return snackbar(r.message);
    setManual({ open: true, value: '', raw: r.kind === 'text' ? `Resposta: “${r.raw.slice(0, 120)}”` : 'Marca o código, copia a resposta da operadora e cola aqui — ou escreve o saldo em GB.' });
  };

  if (!record) return <Scaffold back title="Pacote" fixedTitle><EmptyState icon="package" title="Registo não encontrado" body="Pode ter sido apagado noutro dispositivo." action="Voltar" onAction={() => navigation.goBack()} /></Scaffold>;
  if (!p) return <Scaffold back title="Pacote" fixedTitle><LoadingBlock /></Scaffold>;
  const op = operatorOf(catalog, p.operator);
  const r = rec.data?.reconciliation;
  const reading = rec.data?.reading;

  return (
    <Scaffold back title={p.name} fixedTitle refreshing={rec.refreshing} onRefresh={() => void rec.reload()} actions={<IconButton testID="delete-record" icon="delete" accessibilityLabel="Apagar registo" onPress={() => setConfirmDelete(true)} />}>
      <PrimaryTabs value={tab} onChange={setTab} options={[{ key: 0, label: 'Resumo', testID: 'dtab-0' }, { key: 1, label: 'Conciliação', testID: 'dtab-1' }, { key: 2, label: 'Por dia', testID: 'dtab-2' }]} />
      {tab === 0 ? (
        <>
          <Card style={{ flexDirection: 'row', gap: 18, alignItems: 'center' }}>
            <WavyRing percent={(record.usedGb / p.gb) * 100} size={120} stroke={10} />
            <View style={{ flex: 1 }}>
              <KeyValue k="Comprado" v={volumeLabel(p)} />
              <KeyValue k="Usado" v={gb(record.usedGb)} />
              <KeyValue k={record.status === 'active' ? 'Livre' : 'Perdido'} v={gb(record.status === 'active' ? record.freeGb : record.lostGb)} color={record.status === 'active' ? colors.success : colors.error} />
              <KeyValue k="Expira" v={record.expiresAt ? relativeDay(record.expiresAt) : 'Sem validade'} />
            </View>
          </Card>
          <ListGroup>
            <ListItem title="Ativado" trailing={<Text variant="labelLarge" tabular>{dateTime(record.activatedAt)}</Text>} />
            {packageNotes(p).length ? <ListItem title="Condições" subtitle={packageNotes(p).join(' · ')} /> : null}
            <ListItem testID="activate-again" title="Ativar de novo" subtitle={p.activation || undefined} trailing={<Text variant="labelLarge" style={{ fontFamily: 'monospace' }}>{op?.ussd ?? ''}</Text>} onPress={op?.ussd && p.plan === 'prepaid' ? () => void dialUssd(op.ussd).catch(() => snackbar('Não foi possível abrir o marcador')) : undefined} chevron={false} />
            <ListItem title="Corrigir hora de ativação" leading={<Icon name="edit2" />} onPress={() => { draft.prefill({ packageId: p.id, operator: p.operator, category: p.category, activatedAt: record.activatedAt, editingId: record.id }); navigation.navigate('ActivationTime'); }} testID="edit-time" />
          </ListGroup>
        </>
      ) : null}
      {tab === 1 ? (
        rec.loading ? <LoadingBlock rows={2} /> : rec.error && !r ? <ErrorState message={rec.error.message} offline={rec.error.kind === 'network'} onRetry={() => void rec.reload()} /> : r ? (
          <>
            <Card>
              <KeyValue k="Comprado (catálogo)" v={gb(r.boughtGb)} />
              <LinearProgress percent={100} color="outline" />
              <View style={{ height: 10 }} />
              <KeyValue k="Operadora (saldo lido)" v={r.operatorUsedGb != null ? gb(r.operatorUsedGb) : 'por ler'} />
              <LinearProgress percent={r.operatorUsedGb != null ? (r.operatorUsedGb / p.gb) * 100 : 0} />
              <View style={{ height: 10 }} />
              <KeyValue k="Medido pelo telemóvel" v={r.deviceUsedGb != null ? gb(r.deviceUsedGb) : r.operatorUsedGb == null ? gb(record.usedGb) : 'sem medições'} />
              <LinearProgress percent={((r.deviceUsedGb ?? (r.operatorUsedGb == null ? record.usedGb : 0)) / p.gb) * 100} color="teal" track="tealContainer" />
              <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', marginTop: 18, backgroundColor: r.normal === false ? colors.warningContainer : colors.tealContainer, borderRadius: 20, padding: 14, paddingHorizontal: 16 }}>
                <Icon name="balance" color={r.normal === false ? 'onWarningContainer' : 'onTealContainer'} />
                <View style={{ flex: 1 }}>
                  {r.diffPct != null ? (
                    <>
                      <Text variant="titleMedium" color={r.normal ? 'onTealContainer' : 'onWarningContainer'} tabular>Diferença {gb(Math.abs(r.diffGb ?? 0))} · {fmt(Math.abs(r.diffPct), 1)}%</Text>
                      <Text variant="bodySmall" color={r.normal ? 'onTealContainer' : 'onWarningContainer'}>{r.normal ? 'Normal (< 8%): tráfego de sistema e arredondamentos' : 'Acima do normal — confirma o saldo com a operadora'}</Text>
                    </>
                  ) : (
                    <>
                      <Text variant="titleMedium" color="onTealContainer">{reading ? 'Sem medições do telemóvel' : 'Falta o saldo da operadora'}</Text>
                      <Text variant="bodySmall" color="onTealContainer">{reading ? 'A comparação aparece quando o telemóvel enviar o consumo.' : 'Consulta o saldo por USSD ou cola a SMS para conciliar.'}</Text>
                    </>
                  )}
                </View>
              </View>
              {reading ? <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 10 }}>Último saldo: {gb(reading.remainingGb)} · {SOURCE_LABEL[reading.source]} · {ago(reading.at)}</Text> : null}
            </Card>
            <SectionHeader title="Custo real" />
            <ListGroup>
              {([
                ['Preço pago', `${fmt(p.price, 2)} MZN`, 'onSurface'],
                ['Por GB comprado', `${fmt(r.costPerBoughtGb, 2)} MZN`, 'onSurface'],
                ['Por GB usado', r.costPerUsedGb ? `${fmt(r.costPerUsedGb, 2)} MZN` : '—', 'primary'],
                [`Por usar (${gb(r.unusedGb)})`, `${fmt(r.unusedMzn, 2)} MZN`, 'error'],
              ] as const).map(([k, v, c]) => (
                <ListItem key={k} minHeight={52} title={<Text variant="bodyLarge">{k}</Text>} trailing={<Text variant="titleMedium" color={c} tabular>{v}</Text>} />
              ))}
            </ListGroup>
            <Button testID="calc" label="Como calculámos?" icon="info" variant="text" size="small" style={{ alignSelf: 'flex-start' }} onPress={() => setCalc(true)} />
          </>
        ) : null
      ) : null}
      {tab === 2 ? (
        rec.loading ? <LoadingBlock rows={1} /> : rec.data && rec.data.daily.length ? (
          <>
            <Card>
              <Text variant="titleMedium">Uso diário vs. ideal</Text>
              <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginBottom: 14 }}>Linha = {fmt(rec.data.idealDailyMb)} MB/dia para esgotar a tempo</Text>
              <BarChart values={rec.data.daily.map((d) => d.mb)} max={Math.max(rec.data.idealDailyMb * 1.08, ...rec.data.daily.map((d) => d.mb))} height={120} guide={rec.data.idealDailyMb / Math.max(rec.data.idealDailyMb * 1.08, ...rec.data.daily.map((d) => d.mb))} labels={rec.data.daily.map((d) => String(Number(d.day.slice(8))))} />
            </Card>
            <ListGroup>
              {(() => {
                const s = [...rec.data.daily].sort((a, b) => b.mb - a.mb);
                return [<ListItem key="max" title="Dia com mais uso" trailing={<Text variant="labelLarge">{Number(s[0]!.day.slice(8))}/{Number(s[0]!.day.slice(5, 7))} · {fmt(s[0]!.mb)} MB</Text>} />, <ListItem key="min" title="Dia com menos uso" trailing={<Text variant="labelLarge">{Number(s.at(-1)!.day.slice(8))}/{Number(s.at(-1)!.day.slice(5, 7))} · {fmt(s.at(-1)!.mb)} MB</Text>} />];
              })()}
            </ListGroup>
          </>
        ) : (
          <EmptyState icon="chart" title="Ainda sem consumo diário" body="Os valores por dia aparecem quando o telemóvel enviar as medições de consumo." />
        )
      ) : null}
      {record.status === 'active' ? (
        <>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Button testID="ussd" label="Saldo por USSD" icon="dialpad" variant="tonal" style={{ flex: 1, paddingHorizontal: 12 }} loading={save.busy} onPress={() => setUssd(true)} />
            <Button testID="paste-balance" label="Colar SMS" icon="paste" variant="outlined" style={{ flex: 1, paddingHorizontal: 12 }} onPress={() => void fromClipboard()} />
          </View>
          <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginHorizontal: 8, marginTop: 10 }}>O saldo da operadora é o valor de referência: corrige o consumo e o custo real.</Text>
        </>
      ) : null}

      <BottomSheet visible={calc} onClose={() => setCalc(false)}>
        <Text variant="titleLarge" style={{ marginBottom: 12 }}>Como calculámos</Text>
        {r ? (
          <View style={{ backgroundColor: colors.surfaceContainer, borderRadius: 12, padding: 14 }}>
            {[`Por GB comprado = ${p.price} ÷ ${fmt(p.gb, 2)} = ${fmt(r.costPerBoughtGb, 2)}`, `Por GB usado = ${p.price} ÷ ${fmt(record.usedGb, 2)} = ${r.costPerUsedGb ? fmt(r.costPerUsedGb, 2) : '—'}`, `Por usar = ${fmt(r.unusedGb, 2)} ÷ ${fmt(p.gb, 2)} × ${p.price} = ${fmt(r.unusedMzn, 2)}`, r.diffPct != null ? `Diferença = (${fmt(r.operatorUsedGb!, 2)} − ${fmt(r.deviceUsedGb!, 2)}) ÷ ${fmt(r.operatorUsedGb!, 2)} = ${fmt(r.diffPct, 1)}%` : 'Diferença: falta o saldo da operadora ou as medições'].map((l) => (
              <Text key={l} variant="bodySmall" color="onSurfaceVariant" style={{ fontFamily: 'monospace', lineHeight: 22 }}>{l}</Text>
            ))}
          </View>
        ) : null}
        <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginVertical: 12 }}>Cálculos determinísticos, feitos no servidor a partir do catálogo, do saldo lido e das medições.</Text>
        <Button testID="calc-ok" label="Entendi" fullWidth onPress={() => setCalc(false)} />
      </BottomSheet>

      <Dialog visible={ussd} onClose={() => setUssd(false)} icon="dialpad" title={`Consultar saldo ${op?.ussd ?? ''}?`} body="O telemóvel marca o código da operadora. A resposta atualiza a conciliação." actions={[{ label: 'Cancelar', onPress: () => setUssd(false) }, ...(HAS_NATIVE && !ussdServiceEnabled() ? [{ label: 'Ativar na app', testID: 'ussd-enable', onPress: () => { setUssd(false); openAccessibilitySettings(); } }] : []), { label: 'Marcar', testID: 'ussd-ok', onPress: () => void runUssd() }]} />
      <UssdAutoSheet visible={session} operator={p.operator} goal={BALANCE_GOAL} onClose={() => setSession(false)} onBalance={(b) => { setSession(false); void save.run(b.gb, 'ussd'); }} />

      <Dialog
        visible={manual.open}
        onClose={() => setManual({ open: false, value: '' })}
        title="Saldo de dados restante"
        actions={[
          { label: 'Cancelar', onPress: () => setManual({ open: false, value: '' }) },
          {
            label: 'Guardar',
            testID: 'manual-save',
            loading: save.busy,
            onPress: async () => {
              const v = parseVolumeInput(manual.value);
              if (v == null) return snackbar('Indica o saldo, por exemplo: 2,5 GB, 800 MB, 512 KB ou 536870912 bytes');
              if (await save.run(v, 'manual')) setManual({ open: false, value: '' });
            },
          },
        ]}
      >
        {manual.raw ? <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginBottom: 14 }}>{manual.raw}</Text> : null}
        <TextField testID="manual-gb" label="Saldo restante (GB, MB, KB ou bytes)" value={manual.value} onChangeText={(value) => setManual((m) => ({ ...m, value }))} keyboardType="default" autoCapitalize="none" error={save.error?.kind === 'validation' ? save.error.message : null} helper={`O pacote tem ${volumeLabel(p)}.`} />
      </Dialog>

      <Dialog
        visible={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        icon="delete"
        iconTone="error"
        title="Apagar este registo?"
        body={`${p.name} de ${dateTime(record.activatedAt)}. Os pacotes que ele substituiu voltam a ficar ativos.`}
        actions={[
          { label: 'Cancelar', onPress: () => setConfirmDelete(false) },
          {
            label: 'Apagar',
            tone: 'error',
            testID: 'delete-ok',
            loading: del.busy,
            onPress: async () => {
              const r2 = await del.run();
              if (r2) {
                setConfirmDelete(false);
                navigation.goBack();
                snackbar(r2.queued ? 'Sem ligação: será apagado quando a rede voltar' : 'Registo apagado');
              }
            },
          },
        ]}
      />
    </Scaffold>
  );
}

