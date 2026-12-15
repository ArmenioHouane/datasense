import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { BottomSheet, Button, LoadingBlock, Text, TextField } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { directUssdChooser } from '@/assistant/direct';
import { ussdSessionEnd, ussdSessionReply, ussdSessionStart, type UssdScreen } from '@/native/device';
import { parseUssdBalance, type UssdBalance } from '@/native/ussd';
import { runUssdGoal, type UssdGoal, type UssdRunResult, type UssdTrail } from '@/native/ussdFlow';
import { fmt } from '@/domain/format';
import type { OperatorId } from '@/api/types';

type Props = {
  visible: boolean;
  operator: OperatorId;
  goal: UssdGoal;
  /** Código inicial; por omissão, o menu principal da operadora. */
  code?: string;
  onClose: () => void;
  /** Saldo lido (o utilizador confirma antes de guardar). */
  onBalance?: (b: UssdBalance, raw: string) => void;
  /** A operadora confirmou a ativação do pacote. */
  onActivated?: () => void;
};

const io = { start: (code: string) => ussdSessionStart(code), reply: (text: string) => ussdSessionReply(text) };

/**
 * USSD completo dentro do DataSense: a app marca o código, navega os menus da operadora sozinha e mostra o resultado
 * (saldo ou pacote ativado) sem o utilizador sair daqui. Para compras, mostra o texto da operadora e só confirma
 * quando o utilizador toca em «Confirmar compra». Se não souber continuar, deixa responder à mão.
 */
export function UssdAutoSheet({ visible, operator, goal, code, onClose, onBalance, onActivated }: Props) {
  const { colors } = useTheme();
  const [trail, setTrail] = useState<UssdTrail[]>([]);
  const [result, setResult] = useState<UssdRunResult | null>(null);
  const [confirmText, setConfirmText] = useState<string | null>(null);
  const [manual, setManual] = useState<UssdScreen | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const confirmRef = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    if (!visible) return;
    const ac = new AbortController();
    setTrail([]);
    setResult(null);
    setManual(null);
    setReply('');
    setConfirmText(null);
    void runUssdGoal({
      io,
      operator,
      goal,
      code,
      chooser: directUssdChooser,
      signal: ac.signal,
      onStep: (t) => !ac.signal.aborted && setTrail((p) => [...p, t]),
      confirm: goal.kind === 'activate'
        ? (text) => new Promise<boolean>((resolve) => {
            confirmRef.current = resolve;
            setConfirmText(text);
          })
        : undefined,
    }).then((r) => {
      if (!ac.signal.aborted) setResult(r);
    });
    return () => {
      ac.abort();
      confirmRef.current?.(false);
      confirmRef.current = null;
      ussdSessionEnd();
    };
    // `goal` é um objeto novo a cada render do pai: só recomeça ao abrir de novo ou ao tentar outra vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, attempt, operator, code]);

  const answer = useCallback((ok: boolean) => {
    confirmRef.current?.(ok);
    confirmRef.current = null;
    setConfirmText(null);
  }, []);

  const sendManual = async () => {
    const text = reply.trim();
    if (!text || busy) return;
    setReply('');
    setBusy(true);
    try {
      setManual(await ussdSessionReply(text));
    } catch (e) {
      setManual({ text: e instanceof Error ? e.message : 'A operadora não respondeu', hasInput: false, buttons: [] });
    } finally {
      setBusy(false);
    }
  };

  const running = !result && !confirmText;
  const shown = manual ?? result?.screen ?? null;
  const stuck = result?.status === 'stuck';
  const balance = result?.balance ?? (manual ? parseUssdBalance(manual.text) : null);
  const activated = goal.kind === 'activate' && result?.status === 'done' && result.outcome === 'success';
  const title = goal.kind === 'balance' ? 'Saldo de dados por USSD' : `Ativar ${goal.pkg.name}`;
  const lastLine = trail.length ? trail[trail.length - 1]!.why : '';

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text variant="titleLarge" style={{ marginBottom: 4 }}>{title}</Text>
      <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginBottom: 12 }}>
        {running ? `A falar com a operadora… ${lastLine}` : 'Tudo acontece aqui dentro — não precisas de sair da app.'}
      </Text>

      {confirmText ? (
        <View style={{ backgroundColor: colors.surfaceContainer, borderRadius: 16, padding: 14 }} accessibilityLiveRegion="polite" testID="ussd-confirm-text">
          <Text variant="titleSmall" style={{ marginBottom: 6 }}>Confirma a compra?</Text>
          <Text variant="bodyMedium" style={{ fontFamily: 'monospace' }}>{confirmText}</Text>
          <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 8 }}>O valor é debitado do teu saldo. Só avanço se tocares em «Confirmar compra».</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <Button testID="ussd-cancel" label="Cancelar" variant="outlined" style={{ flex: 1 }} onPress={() => answer(false)} />
            <Button testID="ussd-confirm" label="Confirmar compra" style={{ flex: 1 }} onPress={() => answer(true)} />
          </View>
        </View>
      ) : (
        <View style={{ backgroundColor: colors.surfaceContainer, borderRadius: 16, padding: 14, minHeight: 96 }} accessibilityLiveRegion="polite" testID="ussd-screen">
          {running && !shown ? <LoadingBlock rows={2} /> : shown ? <Text variant="bodyMedium" style={{ fontFamily: 'monospace' }}>{shown.text}</Text> : <Text variant="bodyMedium" color="onSurfaceVariant">{result?.error ?? (result?.status === 'cancelled' ? 'Cancelaste a operação.' : 'Sem resposta.')}</Text>}
        </View>
      )}

      {result?.error && shown ? <Text variant="bodySmall" color="error" style={{ marginTop: 8 }}>{result.error}</Text> : null}
      {activated ? <Text variant="bodyMedium" style={{ marginTop: 10 }}>A operadora confirmou a ativação.</Text> : null}
      {goal.kind === 'activate' && result?.status === 'done' && result.outcome === 'failed' ? <Text variant="bodyMedium" color="error" style={{ marginTop: 10 }}>A operadora não ativou o pacote. Vê a mensagem acima.</Text> : null}
      {stuck ? <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 10 }}>Não reconheci este menu. Continua tu: escreve o número da opção.</Text> : null}

      {(stuck || manual?.hasInput) && shown?.hasInput ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 12 }}>
          <View style={{ flex: 1 }}>
            <TextField testID="ussd-reply" label="A tua resposta (ex.: 1)" value={reply} onChangeText={setReply} keyboardType="phone-pad" onSubmitEditing={() => void sendManual()} />
          </View>
          <Button testID="ussd-send" label="Enviar" loading={busy} disabled={!reply.trim()} onPress={() => void sendManual()} />
        </View>
      ) : null}

      {balance && onBalance ? <Button testID="ussd-save" label={`Guardar saldo: ${fmt(balance.gb, 2)} GB`} icon="check" fullWidth style={{ marginTop: 12 }} onPress={() => onBalance(balance, shown?.text ?? '')} /> : null}
      {activated && onActivated ? <Button testID="ussd-activated" label="Continuar" icon="check" fullWidth style={{ marginTop: 12 }} onPress={onActivated} /> : null}

      <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
        {result && result.status !== 'done' ? <Button testID="ussd-retry" label="Tentar de novo" variant="tonal" style={{ flex: 1 }} onPress={() => setAttempt((n) => n + 1)} /> : null}
        <Button testID="ussd-end" label="Terminar" variant="outlined" style={{ flex: 1 }} onPress={onClose} />
      </View>
    </BottomSheet>
  );
}
