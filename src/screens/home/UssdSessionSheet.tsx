import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { BottomSheet, Button, LoadingBlock, Text, TextField } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { ussdSessionEnd, ussdSessionReply, ussdSessionStart, type UssdScreen } from '@/native/device';
import { parseUssdBalance, type UssdBalance } from '@/native/ussd';
import { fmt } from '@/domain/format';

type Props = {
  visible: boolean;
  /** Código a marcar, ex.: *111#. */
  code: string;
  onClose: () => void;
  /** Saldo lido da resposta (o utilizador confirma antes de guardar). */
  onBalance: (b: UssdBalance, raw: string) => void;
};

/**
 * USSD dentro do DataSense: mostra a resposta da operadora, deixa responder aos menus («1», «2»…)
 * e, quando a resposta tem um saldo de dados, oferece guardá-lo — sem abrir o marcador.
 */
export function UssdSessionSheet({ visible, code, onClose, onBalance }: Props) {
  const { colors } = useTheme();
  const [screen, setScreen] = useState<UssdScreen | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const alive = useRef(false);

  const run = useCallback(async (step: () => Promise<UssdScreen>) => {
    setBusy(true);
    setError(null);
    try {
      const s = await step();
      if (alive.current) setScreen(s);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'A operadora não respondeu');
    } finally {
      if (alive.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    alive.current = visible;
    if (!visible) return;
    setScreen(null);
    setReply('');
    void run(() => ussdSessionStart(code));
    return () => {
      alive.current = false;
      ussdSessionEnd();
    };
  }, [visible, code, run]);

  const balance = screen ? parseUssdBalance(screen.text) : null;
  const send = () => {
    const text = reply.trim();
    if (!text || busy) return;
    setReply('');
    void run(() => ussdSessionReply(text));
  };

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text variant="titleLarge" style={{ marginBottom: 4 }}>USSD {code}</Text>
      <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginBottom: 12 }}>A resposta da operadora aparece aqui — não precisas de sair da app.</Text>
      <View style={{ backgroundColor: colors.surfaceContainer, borderRadius: 16, padding: 14, minHeight: 96 }} accessibilityLiveRegion="polite" testID="ussd-screen">
        {busy && !screen ? <LoadingBlock rows={2} /> : screen ? <Text variant="bodyMedium" style={{ fontFamily: 'monospace' }}>{screen.text}</Text> : <Text variant="bodyMedium" color="onSurfaceVariant">{error ?? 'Sem resposta.'}</Text>}
      </View>
      {error && screen ? <Text variant="bodySmall" color="error" style={{ marginTop: 8 }}>{error}</Text> : null}
      {screen?.hasInput ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 12 }}>
          <View style={{ flex: 1 }}>
            <TextField testID="ussd-reply" label="A tua resposta (ex.: 1)" value={reply} onChangeText={setReply} keyboardType="phone-pad" onSubmitEditing={send} />
          </View>
          <Button testID="ussd-send" label="Enviar" loading={busy} disabled={!reply.trim()} onPress={send} />
        </View>
      ) : null}
      {balance ? (
        <Button testID="ussd-save" label={`Guardar saldo: ${fmt(balance.gb, 2)} GB`} icon="check" fullWidth style={{ marginTop: 12 }} onPress={() => onBalance(balance, screen!.text)} />
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
        {!screen && !busy ? <Button testID="ussd-retry" label="Tentar de novo" variant="tonal" style={{ flex: 1 }} onPress={() => void run(() => ussdSessionStart(code))} /> : null}
        <Button testID="ussd-end" label="Terminar" variant="outlined" style={{ flex: 1 }} onPress={onClose} />
      </View>
    </BottomSheet>
  );
}
