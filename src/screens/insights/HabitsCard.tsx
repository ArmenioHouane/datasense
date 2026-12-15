import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Dialog, Icon, Text } from '@/components';
import { api } from '@/rn/api';
import { assistantCall, assistantReachable } from '@/rn/assistant';
import { assistantEnabled, runAssistant } from '@/assistant/client';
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

/** Perfil de hábitos escrito pela IA, gerado a pedido e guardado por dia. */
export function HabitsCard({ version }: { version: number }) {
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const canUse = assistantEnabled() && assistantReachable();

  useEffect(() => {
    void readJson<Saved>(KEY).then((s) => s && s.day === today() && setText(s.text));
    return () => ctrl.current?.abort();
  }, [version]);

  const generate = useCallback(async () => {
    setBusy(true);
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
      } else if (res.kind === 'limit') snackbar(res.message);
      else if (res.kind !== 'cancelled') snackbar('Não foi possível gerar agora. Tenta mais tarde.');
    } finally {
      setBusy(false);
    }
  }, []);

  const start = async () => {
    const c = await loadConsent();
    if (c === null) return setAsk(true);
    if (c === false) return snackbar('Ativa a IA em Privacidade para usar isto.');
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
        <Button testID="habits-run" label={busy ? 'A analisar…' : text ? 'Atualizar' : 'Gerar perfil'} icon="refresh" size="small" variant="tonal" loading={busy} style={{ alignSelf: 'flex-start', marginTop: 12 }} onPress={() => void start()} />
        <Text variant="labelSmall" color="onSecondaryContainer" style={{ opacity: 0.7, marginTop: 8 }}>Gerado por IA; pode conter erros.</Text>
      </Card>
      <Dialog
        visible={ask}
        onClose={() => setAsk(false)}
        icon="spark"
        title="Perfil com IA"
        body={CONSENT_BODY}
        actions={[
          { label: 'Não aceito', onPress: () => { setAsk(false); void saveConsent(false); } },
          { label: 'Aceito', onPress: () => { setAsk(false); void saveConsent(true).then(generate); } },
        ]}
      />
    </>
  );
}
