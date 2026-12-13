import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { BottomSheet, Button, Icon, Text, TextField } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { checkServer, DEFAULT_API_URL, isLocalUrl, normalizeServerUrl, SERVER_SWITCH, useServerStore, type ServerCheck } from '@/rn/server';
import { useCatalogStore } from '@/store/catalog';
import { snackbar } from '@/store/snackbar';

/** Linha “Servidor: … · Alterar” nos ecrãs de entrada (só em builds de teste). */
export function ServerLink() {
  const url = useServerStore((s) => s.url);
  const [open, setOpen] = useState(false);
  if (!SERVER_SWITCH) {
    // Versão para utilizadores: só avisa de que os dados ficam neste telemóvel (não há cópia de segurança).
    return isLocalUrl(url) ? (
      <Text variant="bodySmall" color="onSurfaceVariant" align="center" style={{ marginTop: 16 }}>
        Os teus dados ficam apenas neste telemóvel. Se desinstalares a app ou trocares de telemóvel, perdem-se.
      </Text>
    ) : null;
  }
  return (
    <View style={{ alignItems: 'center', marginTop: 16 }}>
      <Text variant="bodySmall" color="onSurfaceVariant" align="center">{isLocalUrl(url) ? 'Modo local: os dados ficam neste telemóvel' : `Servidor: ${url.replace(/^https?:\/\//, '')}`}</Text>
      <Button testID="server-open" label={isLocalUrl(url) ? 'Usar um servidor' : 'Alterar servidor'} variant="text" size="small" icon="hub" onPress={() => setOpen(true)} />
      <ServerSheet visible={open} onClose={() => setOpen(false)} />
    </View>
  );
}

export function ServerSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const current = useServerStore((s) => s.url);
  const setServer = useServerStore((s) => s.set);
  const [value, setValue] = useState(isLocalUrl(current) ? '' : current);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ServerCheck | null>(null);
  useEffect(() => {
    if (visible) {
      setValue(isLocalUrl(current) ? '' : current);
      setResult(null);
    }
  }, [visible, current]);
  const normalized = normalizeServerUrl(value);

  const test = async () => {
    if (!normalized) return;
    setBusy(true);
    setResult(await checkServer(normalized));
    setBusy(false);
  };
  const save = async (url: string | null) => {
    setBusy(true);
    const target = url ?? DEFAULT_API_URL;
    const r = await checkServer(target);
    setBusy(false);
    if (!r.ok) return setResult(r);
    await setServer(url);
    void useCatalogStore.getState().load(true);
    onClose();
    snackbar(isLocalUrl(target) ? 'Modo local: os dados ficam neste telemóvel' : `Ligado a ${target.replace(/^https?:\/\//, '')}`);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} testID="server-sheet">
      <Text variant="titleLarge">Servidor da API</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginTop: 4, marginBottom: 18 }}>
        {isLocalUrl(DEFAULT_API_URL) ? 'Por omissão a app funciona só neste telemóvel, sem rede. Para usar um servidor, indica o endereço. ' : ''}Para testar com o servidor no teu PC, usa o IP do PC na mesma rede Wi-Fi (ex.: 192.168.1.20:8080). No emulador: 10.0.2.2:8080.
      </Text>
      <TextField
        testID="server-url"
        label="Endereço"
        value={value}
        onChangeText={(t) => {
          setValue(t);
          setResult(null);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        placeholder="http://192.168.1.20:8080"
        error={value.trim() && !normalized ? 'Endereço inválido' : null}
      />
      {result ? (
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', padding: 12, borderRadius: 16, marginBottom: 14, backgroundColor: result.ok ? colors.successContainer : colors.errorContainer }} accessibilityLiveRegion="polite">
          <Icon name={result.ok ? 'checkCircle' : 'error'} filled color={result.ok ? colors.onSuccessContainer : colors.onErrorContainer} />
          <Text testID="server-result" variant="bodyMedium" color={result.ok ? 'onSuccessContainer' : 'onErrorContainer'} style={{ flex: 1 }}>
            {result.ok ? `Servidor DataSense a responder (${result.ms} ms)` : result.message}
          </Text>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button testID="server-test" label="Testar" variant="outlined" style={{ flex: 1 }} disabled={!normalized || busy} onPress={() => void test()} />
        <Button testID="server-save" label="Guardar" icon="check" style={{ flex: 2 }} loading={busy} disabled={!normalized} onPress={() => void save(normalized === DEFAULT_API_URL ? null : normalized)} />
      </View>
      {current !== DEFAULT_API_URL ? <Button label={isLocalUrl(DEFAULT_API_URL) ? 'Voltar ao modo local' : `Repor ${DEFAULT_API_URL.replace(/^https?:\/\//, '')}`} variant="text" size="small" style={{ alignSelf: 'center', marginTop: 8 }} onPress={() => void save(null)} /> : null}
    </BottomSheet>
  );
}
