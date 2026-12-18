import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Dialog, Icon, Text } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { SHAPE } from '@/theme/tokens';
import { api } from '@/rn/api';
import { assistantCall, assistantReachable } from '@/rn/assistant';
import { assistantEnabled, runAssistant, type FallbackReason } from '@/assistant/client';
import { loadConsent, saveConsent } from '@/assistant/consent';
import { readJson, writeJson } from '@/rn/storage';
import { useSessionStore } from '@/store/session';
import { useCatalogStore, pkgMap } from '@/store/catalog';
import { snackbar } from '@/store/snackbar';

const KEY = 'ds.habitsProfile.v1';
const QUESTION =
  'Faz o meu perfil de hábitos de internet. Usa a ferramenta get_habits (e get_package_forecast se houver pacote ativo). Responde em 4 a 6 linhas curtas, com números concretos: hora de pico, dia mais pesado, parte à noite e em segundo plano, apps que mais gastam, e UMA recomendação prática. Sem introdução.';
const CONSENT_BODY = 'O perfil de hábitos usa IA de terceiros, que pode registar o pedido. Os resumos dos teus dados (sem nome nem telefone) saem do telemóvel. Aceitas?';

type Saved = { day: string; text: string };
const today = () => new Date().toISOString().slice(0, 10);

function fallbackError(reason: FallbackReason): string {
  if (reason === 'network' || reason === 'timeout') return 'Sem ligação ou tempo esgotado ao contactar a IA. Tenta novamente.';
  if (reason === 'disabled') return 'O serviço de IA não está disponível nesta versão.';
  return 'Não foi possível gerar o perfil agora. Tenta novamente mais tarde.';
}

/** Perfil de hábitos escrito pela IA, gerado a pedido e guardado por dia. */
export function HabitsCard({ version }: { version: number }) {
  const { colors } = useTheme();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consentDenied, setConsentDenied] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const canUse = assistantEnabled() && assistantReachable();

  useEffect(() => {
    void readJson<Saved>(KEY).then((s) => s && s.day === today() && setText(s.text));
    void loadConsent().then((c) => setConsentDenied(c === false));
    return () => ctrl.current?.abort();
  }, [version]);

  const generate = useCallback(async () => {
    setBusy(true);
    setError(null);
    setConsentDenied(false);
    ctrl.current = new AbortController();
    try {
      const st = useSessionStore.getState();
      const cat = useCatalogStore.getState().catalog;
      const map = cat ? pkgMap(cat) : null;
      const operator = st.user?.operator ?? 'vodacom';
      const res = await runAssistant({
        call: (req, signal, cb) => assistantCall(req, signal, cb),
        question: QUESTION,
        history: [],
        context: { now: Date.now(), timeZone: st.settings?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Maputo', operator },
        tools: { api, now: Date.now, operator, timeZone: st.settings?.timeZone, packageName: (pid) => map?.get(pid)?.name ?? null },
        signal: ctrl.current.signal,
      });
      if (res.kind === 'final' && res.text.trim()) {
        setText(res.text.trim());
        await writeJson(KEY, { day: today(), text: res.text.trim() } satisfies Saved);
      } else if (res.kind === 'limit') {
        setError(res.message);
        snackbar(res.message);
      } else if (res.kind === 'fallback') {
        const msg = fallbackError(res.reason);
        setError(msg);
        snackbar(msg);
      }
    } catch {
      const msg = 'Não foi possível gerar o perfil agora. Tenta novamente.';
      setError(msg);
      snackbar(msg);
    } finally {
      setBusy(false);
    }
  }, []);

  const start = async () => {
    if (busy) return;
    const c = await loadConsent();
    if (c === null) return setAsk(true);
    if (c === false) {
      setConsentDenied(true);
      setAsk(true);
      return;
    }
    void generate();
  };

  if (!canUse) return null;
  return (
    <>
      <Card testID="habits-card" color="secondaryContainer">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <Icon name="spark" filled color="onSecondaryContainer" size={18} />
          <Text variant="titleSmall" color="onSecondaryContainer">Os teus hábitos, por IA</Text>
        </View>
        {text ? (
          <Text variant="bodyMedium" color="onSecondaryContainer" testID="habits-text">{text}</Text>
        ) : (
          <Text variant="bodyMedium" color="onSecondaryContainer" style={{ opacity: 0.85 }}>A IA analisa quando, onde e como gastas dados e diz-te o que mudar.</Text>
        )}
        {error ? (
          <View testID="habits-error" style={{ marginTop: 10, backgroundColor: colors.errorContainer, borderRadius: SHAPE.medium, padding: 10, paddingHorizontal: 12 }}>
            <Text variant="bodySmall" color="onErrorContainer">{error}</Text>
          </View>
        ) : null}
        {consentDenied && !error ? (
          <Text testID="habits-consent-off" variant="bodySmall" color="onSecondaryContainer" style={{ opacity: 0.85, marginTop: 8 }}>
            A IA está desativada. Toca abaixo para aceitar ou ativa em Definições › Privacidade.
          </Text>
        ) : null}
        <Button testID="habits-run" label={busy ? 'A analisar…' : error ? 'Tentar novamente' : text ? 'Atualizar' : consentDenied ? 'Ativar e gerar perfil' : 'Gerar perfil'} icon="refresh" size="small" variant="tonal" loading={busy} style={{ alignSelf: 'flex-start', marginTop: 12 }} onPress={() => void start()} />
        <Text variant="labelSmall" color="onSecondaryContainer" style={{ opacity: 0.7, marginTop: 8 }}>Gerado por IA; pode conter erros.</Text>
      </Card>
      <Dialog
        visible={ask}
        onClose={() => setAsk(false)}
        icon="spark"
        title="Perfil com IA"
        body={CONSENT_BODY}
        actions={[
          { label: 'Não aceito', onPress: () => { setAsk(false); setConsentDenied(true); void saveConsent(false); } },
          { label: 'Aceito', onPress: () => { setAsk(false); setConsentDenied(false); void saveConsent(true).then(generate); } },
        ]}
      />
    </>
  );
}
