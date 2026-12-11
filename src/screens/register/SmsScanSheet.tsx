import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useTheme } from '@/theme/ThemeProvider';
import { BottomSheet, Button, Icon, LeadingIcon, LinearProgress, ListGroup, ListItem, Radio, Text, TextField } from '@/components';
import { dateTime, formatGb } from '@/domain/format';
import { pkgMap, useCatalogStore } from '@/store/catalog';
import { analyzeSms } from '@/sms/parse';
import { useSessionStore } from '@/store/session';

type Props = {
  visible: boolean;
  onClose: () => void;
  initialText?: string;
  onUse: (r: { packageId: string; activatedAt: number | null }) => void;
  /** SMS de saldo colada: aplicar ao pacote ativo. */
  onBalance?: (remainingGb: number, packageId: string | null) => void;
};

/** Lê a SMS de ativação (colada ou partilhada), destaca os campos e encontra o pacote no catálogo. */
export function SmsScanSheet({ visible, onClose, initialText, onUse, onBalance }: Props) {
  const { colors } = useTheme();
  const catalog = useCatalogStore((s) => s.catalog);
  const [text, setText] = useState('');
  const [scanning, setScanning] = useState(false);
  const [step, setStep] = useState(0);
  const [choice, setChoice] = useState<string | null>(null);
  const userOp = useSessionStore((s) => s.user?.operator ?? null);

  useEffect(() => {
    if (!visible) return;
    setStep(0);
    if (initialText) {
      setText(initialText);
      setScanning(true);
      return;
    }
    setScanning(false);
    setText('');
    void Clipboard.getStringAsync()
      .then((c) => {
        if (c && /\d\s?(GB|MB)\b/i.test(c)) {
          setText(c);
          setScanning(true);
        }
      })
      .catch(() => undefined);
  }, [visible, initialText]);

  // SMS colada: sem data de receção — a hora de ativação vem da validade indicada (ou fica por definir).
  const parsed = useMemo(() => (catalog && text ? analyzeSms({ body: text }, catalog, { defaultOperator: userOp, now: Date.now() }) : null), [catalog, text, userOp]);
  useEffect(() => setChoice(parsed?.packageId ?? null), [parsed]);
  const fields = useMemo(() => parsed?.fields ?? [], [parsed]);
  const done = scanning && step > fields.length;
  useEffect(() => {
    if (!scanning) return;
    setStep(0);
    const id = setInterval(() => setStep((s) => (s > fields.length ? s : s + 1)), 420);
    return () => clearInterval(id);
  }, [scanning, fields.length, text]);

  const pkg = choice && catalog ? (pkgMap(catalog).get(choice) ?? null) : null;
  const activatedAt = parsed?.kind === 'activation' ? parsed.activatedAt : null;
  const isBalance = parsed?.kind === 'balance' && parsed.remainingMb != null;
  const notUseful = parsed && (parsed.kind === 'failure' || parsed.kind === 'other' || parsed.kind === 'expiry');

  // Texto com os campos encontrados destacados progressivamente.
  const segments = useMemo(() => {
    const marks = fields.map((f) => ({ ...f, at: text.indexOf(f.value) })).filter((m) => m.at >= 0).sort((a, b) => a.at - b.at);
    const out: { t: string; k: number }[] = [];
    let i = 0;
    marks.forEach((m) => {
      if (m.at < i) return;
      if (m.at > i) out.push({ t: text.slice(i, m.at), k: -1 });
      out.push({ t: m.value, k: fields.findIndex((f) => f.value === m.value) });
      i = m.at + m.value.length;
    });
    out.push({ t: text.slice(i), k: -1 });
    return out;
  }, [text, fields]);

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text variant="titleLarge">Ler SMS de ativação</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginTop: 4, marginBottom: 12 }}>Cola a SMS que a operadora enviou. O texto fica só no telemóvel.</Text>
      {!scanning ? (
        <>
          <TextField testID="sms-text" label="Mensagem da operadora" value={text} onChangeText={setText} multiline numberOfLines={4} style={{ minHeight: 88 }} placeholder="Ex.: Ativaste o pacote Semanal 200 (6.5GB)…" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="Colar" icon="paste" variant="tonal" style={{ flex: 1 }} onPress={async () => setText((await Clipboard.getStringAsync().catch(() => '')) || text)} />
            <Button testID="sms-read" label="Ler" icon="search" style={{ flex: 1 }} disabled={text.trim().length < 10} onPress={() => setScanning(true)} />
          </View>
        </>
      ) : (
        <>
          <View style={{ backgroundColor: colors.surfaceContainer, borderRadius: 20, borderBottomLeftRadius: 6, padding: 12, paddingHorizontal: 16 }}>
            <Text variant="bodyLarge">
              {segments.map((s, i) => (s.k >= 0 && s.k < step ? <Text key={i} variant="bodyLarge" style={{ backgroundColor: colors.primaryContainer, color: colors.onPrimaryContainer }}>{s.t}</Text> : <Text key={i} variant="bodyLarge">{s.t}</Text>))}
            </Text>
          </View>
          <View style={{ marginVertical: 12 }}>
            <LinearProgress wavy percent={Math.min(100, (step / (fields.length + 1)) * 100)} />
          </View>
          <ListGroup>
            {fields.slice(0, step).map((f) => (
              <ListItem key={f.field} minHeight={48} leading={<LeadingIcon name="check" size={30} />} title={<Text variant="bodyMedium" color="onSurfaceVariant">{f.field}</Text>} trailing={<Text variant="labelLarge" tabular>{f.value}</Text>} />
            ))}
            {done && activatedAt && parsed?.kind === 'activation' ? <ListItem key="act" minHeight={48} leading={<LeadingIcon name="schedule" size={30} />} title={<Text variant="bodyMedium" color="onSurfaceVariant">Ativação (pela validade)</Text>} trailing={<Text variant="labelLarge" tabular>{dateTime(activatedAt)}</Text>} /> : null}
          </ListGroup>
          {done && parsed?.kind === 'activation' && !parsed.packageId && parsed.candidates.length ? (
            <>
              <Text variant="labelLarge" color="onSurfaceVariant" style={{ marginBottom: 6 }}>A SMS não indica o nome do pacote. Qual destes?</Text>
              <ListGroup>
                {parsed.candidates.map((id) => {
                  const p = catalog ? pkgMap(catalog).get(id) : null;
                  return p ? <ListItem key={id} testID={`sms-cand-${id}`} minHeight={48} selected={choice === id} chevron={false} onPress={() => setChoice(id)} leading={<Radio selected={choice === id} />} title={p.name} subtitle={p.apps ? `Só ${p.apps.join(', ')}` : p.category} /> : null;
                })}
              </ListGroup>
            </>
          ) : null}
          {done ? (
            <View testID="sms-verdict" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: pkg || isBalance ? colors.successContainer : colors.errorContainer, borderRadius: 20, padding: 14, marginBottom: 16 }}>
              <Icon name={pkg || isBalance ? 'checkCircle' : 'error'} filled color={pkg || isBalance ? 'onSuccessContainer' : 'onErrorContainer'} />
              <Text variant="titleSmall" color={pkg || isBalance ? 'onSuccessContainer' : 'onErrorContainer'} style={{ flex: 1 }}>
                {isBalance
                  ? `SMS de saldo: restam ${formatGb((parsed!.remainingMb ?? 0) / 1024)}`
                  : pkg
                    ? `Encontrado no catálogo: ${pkg.name}`
                    : parsed?.kind === 'failure'
                      ? 'Esta SMS indica que a ativação falhou — nada a registar.'
                      : notUseful
                        ? 'Esta SMS não é de ativação nem de saldo.'
                        : parsed?.candidates.length
                          ? 'Escolhe o pacote acima.'
                          : 'Não encontrámos o pacote no catálogo. Escolhe-o na lista.'}
              </Text>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="Outra SMS" variant="outlined" style={{ flex: 1 }} onPress={() => { setScanning(false); setText(''); }} />
            {isBalance && onBalance ? (
              <Button testID="scan-balance" label={done ? 'Atualizar saldo' : 'A ler…'} disabled={!done} style={{ flex: 1 }} onPress={() => onBalance((parsed!.remainingMb ?? 0) / 1024, parsed!.packageId)} />
            ) : (
              <Button testID="scan-use" label={done ? (pkg ? 'Usar estes dados' : 'Fechar') : 'A ler…'} trailingIcon={done && pkg ? 'forward' : undefined} disabled={!done} style={{ flex: 1 }} onPress={() => (pkg ? onUse({ packageId: pkg.id, activatedAt }) : onClose())} />
            )}
          </View>
        </>
      )}
    </BottomSheet>
  );
}
