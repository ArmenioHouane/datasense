import React, { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, TextInput, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Button, ChipRow, Dialog, ExpressiveShape, FilterChip, Icon, IconButton, Scaffold, Tag, Text, Touchable } from '@/components';
import { SHAPE } from '@/theme/tokens';
import { ApiError } from '@/api/client';
import type { Settings } from '@/api/types';
import { api } from '@/rn/api';
import { assistantCall, assistantReachable } from '@/rn/assistant';
import { assistantEnabled, runAssistant } from '@/assistant/client';
import { loadConsent, saveConsent } from '@/assistant/consent';
import type { AssistantMessage } from '@/assistant/types';
import { useRegisterPackage } from '@/hooks/useRegister';
import { pkgMap, useCatalogStore } from '@/store/catalog';
import { useSessionStore } from '@/store/session';
import { activeOf, useDataStore } from '@/store/data';
import { useDeviceStore } from '@/store/device';
import { HAS_NATIVE, hasUsageAccess, readSnapshot } from '@/native/device';
import { readJson, writeJson } from '@/rn/storage';
import { askStoreKey, buildContextSummary, pickSuggestions, sanitizeStored, toStored } from '@/assistant/local';
import type { MeasurementState, SettingsProposal } from '@/assistant/tools';
import { SCREENS, type SuggestedScreen } from '@/assistant/tools';
import type { TabScreenProps } from '@/navigation/types';

type Proposal = { packageId: string; activatedAt: number | null; name: string; state: 'idle' | 'busy' | 'done' | 'cancelled' };
type SettingsProp = { p: SettingsProposal; state: 'idle' | 'busy' | 'done' | 'cancelled' };
type Msg = { id: string; me: boolean; text: string; calc?: string | null; typing?: boolean; error?: boolean; retry?: string; status?: string; ai?: boolean; offlineNote?: string; proposal?: Proposal; interrupted?: boolean; settingsProps?: SettingsProp[]; screens?: { screen: SuggestedScreen; reason?: string }[] };
const AI_NOTE = 'Resposta gerada por IA (modelos gratuitos de terceiros, que podem registar as perguntas); pode conter erros. Não escrevas dados pessoais.';
const CONSENT_BODY = 'O Perguntar usa IA de terceiros, que pode registar as tuas perguntas. Os resumos dos teus dados (sem nome nem telefone) saem do telemóvel para responder. Não escrevas dados pessoais. Aceitas?';
/** Nomes em português dos ecrãs que o assistente pode sugerir. */
const SCREEN_LABELS: Record<SuggestedScreen, string> = {
  Packages: 'Pacotes', Usage: 'Consumo', Insights: 'Insights', Behavior: 'Comportamento', Catalog: 'Catálogo', ActivationTime: 'Hora de ativação',
  SettingsAlerts: 'Alertas', SettingsBackground: 'Medição em segundo plano', SettingsSim: 'SIM e catálogo', SettingsPrivacy: 'Privacidade', Settings: 'Definições',
};
/** Intervalo mínimo entre atualizações de estado durante o streaming. */
const FLUSH_MS = 70;
const ALERT_LABELS: Record<string, string> = {
  h24: 'Alerta 24 h antes de expirar', h3: 'Alerta 3 h antes de expirar', suggest: 'Sugestões de como usar o saldo', pace: 'Alerta de ritmo', night: 'Alerta de consumo de madrugada',
  weekly: 'Resumo semanal', quiet: 'Horas de silêncio', renew: 'Renovação inteligente',
};
const pad2 = (h: number) => String(h).padStart(2, '0');
const describeProposal = (p: SettingsProposal): string =>
  p.kind === 'quiet'
    ? `Ativar horas de silêncio das ${pad2(p.startHour)}:00 às ${pad2(p.endHour)}:00?`
    : `${p.enabled ? 'Ativar' : 'Desativar'}: ${ALERT_LABELS[p.alert] ?? p.alert}${p.lowBalancePct ? ` (aviso a ${p.lowBalancePct}%)` : ''}?`;
const DAY_MS = 86_400_000;
const H3_MS = 3 * 3_600_000;

/** “**negrito**” e “*itálico*” → segmentos. */
export function richSegments(text: string): { t: string; b?: boolean; i?: boolean }[] {
  const out: { t: string; b?: boolean; i?: boolean }[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: text.slice(last, m.index) });
    out.push(m[0].startsWith('**') ? { t: m[0].slice(2, -2), b: true } : { t: m[0].slice(1, -1), i: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return out;
}

function Rich({ text, color, cursor }: { text: string; color: string; cursor?: boolean }) {
  return (
    <Text variant="bodyLarge" color={color} style={{ letterSpacing: 0.2 }}>
      {richSegments(text).map((s, i) => (
        <Text key={i} variant="bodyLarge" color={color} emphasized={s.b} style={s.i ? { fontStyle: 'italic' } : undefined}>{s.t}</Text>
      ))}
      {cursor ? <Text variant="bodyLarge" color={color} style={{ opacity: 0.45 }}>▍</Text> : null}
    </Text>
  );
}

const WELCOME: Msg = { id: 'w', me: false, text: 'Olá! Sou o assistente do DataSense. Pergunta-me sobre os teus pacotes e consumo, pede-me para tratar de alertas e registos, ou simplesmente conversa.' };

export function AskScreen({ navigation }: TabScreenProps<'Ask'>) {
  const { colors, fontFamily } = useTheme();
  const [msgs, setMsgs] = useState<Msg[]>([WELCOME]);
  const [input, setInput] = useState('');
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const list = useRef<{ scrollToEnd: (o?: { animated?: boolean }) => void } | null>(null);
  const register = useRegisterPackage();
  const history = useRef<AssistantMessage[]>([]);
  const abort = useRef<AbortController | null>(null);
  const consent = useRef<boolean | null | undefined>(undefined);
  const unavailable = useRef(false);
  const [consentFor, setConsentFor] = useState<string | null>(null);
  useEffect(() => () => {
    abort.current?.abort();
    if (flushTimer.current) clearTimeout(flushTimer.current);
  }, []);

  // Conversa persistente (só o que foi escrito/respondido): restaura ao abrir; guarda a cada mudança.
  const userId = useSessionStore((s) => s.user?.id);
  const storeKey = askStoreKey(userId);
  const hydrated = useRef(false);
  useEffect(() => {
    let alive = true;
    hydrated.current = false;
    void readJson<unknown>(storeKey).then((raw) => {
      if (!alive) return;
      const st = sanitizeStored(raw);
      if (st && st.msgs.length) {
        history.current = st.history;
        setMsgs((cur) => (cur.length <= 1 ? [WELCOME, ...st.msgs] : cur));
      }
      hydrated.current = true;
    }).catch(() => { hydrated.current = true; });
    return () => { alive = false; };
  }, [storeKey]);
  useEffect(() => {
    if (!hydrated.current || msgs.some((m) => m.typing)) return;
    void writeJson(storeKey, toStored(msgs, history.current)).catch(() => undefined);
  }, [msgs, storeKey]);

  // Sugestões rápidas conforme o estado (sem rede).
  const records = useDataStore((s) => s.records);
  const usageSyncedAt = useDataStore((s) => s.usageSyncedAt);
  const usageError = useDataStore((s) => s.usageError);
  const catalog = useCatalogStore((s) => s.catalog);
  const suggestions = useMemo(() => {
    const a = activeOf(records);
    const pkg = a && catalog ? pkgMap(catalog).get(a.packageId) : null;
    const now = Date.now();
    const stale = !!usageError || (HAS_NATIVE && usageSyncedAt !== null && now - usageSyncedAt > DAY_MS);
    return pickSuggestions({ hasActive: !!a, daysLeft: a?.expiresAt ? (a.expiresAt - now) / DAY_MS : null, freeGb: a?.freeGb ?? null, totalGb: pkg?.gb ?? null, hasHistory: records.length > 0, measurementIssue: stale });
  }, [records, catalog, usageSyncedAt, usageError]);

  const openScreen = (sc: SuggestedScreen) => {
    // Tabs (irmãs de Ask) e ecrãs da pilha raiz: o `navigation` composto aceita ambos.
    navigation.navigate(sc);
  };

  const setProposal = (mid: string, patch: Partial<Proposal>) =>
    setMsgs((m) => m.map((x) => (x.id === mid && x.proposal ? { ...x, proposal: { ...x.proposal, ...patch } } : x)));
  const confirmProposal = async (mid: string, p: Proposal) => {
    setProposal(mid, { state: 'busy' });
    let ok = false;
    try {
      ok = await register(p.packageId, p.activatedAt ?? Date.now(), 'accumulate', 'catalog');
    } finally {
      setProposal(mid, { state: ok ? 'done' : 'idle' });
    }
  };

  const setSettingsProp = (mid: string, idx: number, state: SettingsProp['state']) =>
    setMsgs((m) => m.map((x) => (x.id === mid && x.settingsProps ? { ...x, settingsProps: x.settingsProps.map((sp, i) => (i === idx ? { ...sp, state } : sp)) } : x)));
  /** Aplica a proposta pela API pública do store de definições (só depois de o utilizador confirmar). */
  const confirmSettings = async (mid: string, idx: number, p: SettingsProposal) => {
    setSettingsProp(mid, idx, 'busy');
    let ok = false;
    try {
      const upd = useSessionStore.getState().updateSettings;
      const alerts: Partial<Settings['alerts']> = {};
      if (p.kind === 'quiet') {
        alerts.quiet = true;
        ok = await upd({ alerts, quietStart: p.startHour, quietEnd: p.endHour });
      } else {
        alerts[p.alert] = p.enabled;
        ok = await upd({ alerts, ...(p.lowBalancePct ? { lowBalancePct: p.lowBalancePct } : {}) });
      }
    } catch {
      ok = false;
    } finally {
      setSettingsProp(mid, idx, ok ? 'done' : 'idle');
    }
  };

  /** Estado local da medição (sem rede): snapshot do 2.º plano + store de dados + permissão resolvida antes. */
  const measurementNow = (access: boolean | null): MeasurementState & { todayMb: number | null } => {
    const now = Date.now();
    const snap = HAS_NATIVE ? readSnapshot() : null;
    const lastRun = snap && snap.lastRunAt > 0 ? snap.lastRunAt : null;
    const ds = useDataStore.getState();
    const stale = HAS_NATIVE && now - useDeviceStore.getState().installedAt > DAY_MS && (lastRun === null || now - lastRun > H3_MS);
    return {
      usageAccess: HAS_NATIVE ? access : null,
      backgroundActive: !HAS_NATIVE ? null : stale ? false : lastRun ? true : null,
      lastSyncAt: ds.usageSyncedAt ?? lastRun,
      syncing: ds.usageSyncing,
      lastSyncFailed: !!ds.usageError,
      todayMb: snap && lastRun ? snap.mobileBytesToday / 1048576 : null,
    };
  };

  /** Assistente com tools no telemóvel. true = tratado (resposta, limite ou cancelado); false = usar o classificador local. */
  const stopFlush = () => {
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = null;
  };
  const flushText = (id: string, text: string) => setMsgs((m) => m.map((x) => (x.id === id + 't' ? { ...x, text, status: undefined } : x)));

  const askAi = async (id: string, t: string): Promise<boolean> => {
    let pending: string | null = null;
    const ctrl = new AbortController();
    abort.current = ctrl;
    const st = useSessionStore.getState();
    const cat = useCatalogStore.getState().catalog;
    const map = cat ? pkgMap(cat) : null;
    const operator = st.user?.operator ?? 'vodacom';
    const tz = st.settings?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Maputo';
    const access = HAS_NATIVE ? await hasUsageAccess().catch(() => null) : null;
    const med = measurementNow(access);
    const nowMs = Date.now();
    const act = activeOf(useDataStore.getState().records);
    const summary = buildContextSummary({
      now: nowMs,
      timeZone: tz,
      activeName: act ? (map?.get(act.packageId)?.name ?? act.packageId) : null,
      freeGb: act?.freeGb ?? null,
      daysLeft: act?.expiresAt ? (act.expiresAt - nowMs) / DAY_MS : null,
      todayMb: med.todayMb,
      usageAccess: med.usageAccess,
      backgroundActive: med.backgroundActive,
      lastSyncAt: med.lastSyncAt,
    });
    const res = await runAssistant({
      call: (req, signal, cb) => assistantCall(req, signal, cb),
      question: t,
      history: history.current,
      context: { now: nowMs, timeZone: tz, operator, summary },
      tools: {
        api,
        now: Date.now,
        operator,
        timeZone: st.settings?.timeZone,
        packagePrice: (pid) => map?.get(pid)?.price ?? null,
        measurement: () => med,
        packageName: (pid) => map?.get(pid)?.name ?? null,
        hasPackage: map ? (pid) => map.has(pid) : undefined,
        listPackages: cat
          ? () => cat.packages.filter((p) => p.operator === operator && !p.retired).map((p) => ({ packageId: p.id, name: p.name, priceMzn: p.price, gb: p.gb, validityDays: p.days }))
          : undefined,
      },
      signal: ctrl.signal,
      onTool: (_n, label) => {
        stopFlush();
        setMsgs((m) => m.map((x) => (x.id === id + 't' ? { ...x, status: `A consultar os teus dados… (${label})` } : x)));
      },
      // Texto a crescer: no máximo uma atualização de estado por FLUSH_MS; a vez seguinte substitui o provisório.
      onText: (text) => {
        pending = text;
        if (flushTimer.current) return;
        flushTimer.current = setTimeout(() => {
          flushTimer.current = null;
          if (pending !== null) flushText(id, pending);
        }, FLUSH_MS);
      },
    });
    stopFlush();
    if (abort.current === ctrl) abort.current = null;
    if (res.kind === 'cancelled') {
      setMsgs((m) => m.filter((x) => x.id !== id + 't'));
      return true;
    }
    if (res.kind === 'limit') {
      setMsgs((m) => m.map((x) => (x.id === id + 't' ? { id: id + 'e', me: false, text: res.message, error: true } : x)));
      return true;
    }
    if (res.kind === 'fallback') {
      if (res.reason === 'disabled') unavailable.current = true;
      setMsgs((m) => m.map((x) => (x.id === id + 't' ? { ...x, text: '', status: undefined } : x)));
      return false;
    }
    // Uma resposta interrompida (texto parcial) não entra no histórico: “Tentar novamente” volta a perguntar.
    if (!res.interrupted) history.current = [...history.current, { role: 'user' as const, content: t }, { role: 'assistant' as const, content: res.text }].slice(-40);
    const screens = res.screens.filter((s): s is { screen: SuggestedScreen; reason?: string } => (SCREENS as readonly string[]).includes(s.screen));
    const proposal: Proposal | undefined = res.proposal ? { packageId: res.proposal.packageId, activatedAt: res.proposal.activatedAt, name: map?.get(res.proposal.packageId)?.name ?? res.proposal.packageId, state: 'idle' } : undefined;
    const settingsProps: SettingsProp[] | undefined = res.settingsProposals.length ? res.settingsProposals.map((p) => ({ p, state: 'idle' as const })) : undefined;
    setMsgs((m) => m.map((x) => (x.id === id + 't' ? { id: id + 'a', me: false, text: res.text, ai: true, proposal, settingsProps, screens, interrupted: res.interrupted, retry: res.interrupted ? t : undefined } : x)));
    return true;
  };

  const classic = async (id: string, t: string, offlineNote?: string) => {
    try {
      const a = await api.insights.ask(t);
      setMsgs((m) => m.map((x) => (x.id === id + 't' ? { id: id + 'a', me: false, text: a.text, calc: a.calc, offlineNote } : x)));
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Algo correu mal.';
      setMsgs((m) => m.map((x) => (x.id === id + 't' ? { id: id + 'e', me: false, text: msg, error: true, retry: t } : x)));
    }
  };

  const ask = async (q: string, consented = false) => {
    const t = q.trim();
    if (t.length < 2) return;
    let useAi = assistantEnabled() && assistantReachable() && !unavailable.current;
    let note: string | undefined;
    if (useAi && !consented) {
      consent.current = await loadConsent();
      if (consent.current === null) {
        setConsentFor(t);
        return;
      }
      if (consent.current === false) {
        useAi = false;
        note = 'Modo local (IA desativada nas definições de Privacidade).';
      }
    }
    const id = String(Date.now());
    setMsgs((m) => [...m.filter((x) => !x.retry), { id: id + 'q', me: true, text: t }, { id: id + 't', me: false, text: '', typing: true }]);
    setInput('');
    // Uma pergunta nova cancela a anterior (que remove a sua bolha em curso).
    abort.current?.abort();
    stopFlush();
    if (useAi && (await askAi(id, t))) return;
    await classic(id, t, note ?? (useAi ? 'IA indisponível agora · resposta calculada localmente.' : undefined));
  };

  const answerConsent = async (ok: boolean) => {
    const q = consentFor;
    consent.current = ok;
    setConsentFor(null);
    await saveConsent(ok).catch(() => undefined);
    if (q) void ask(q, ok);
  };

  const canSend = input.trim().length >= 2;
  const composer = (
    <View style={{ paddingTop: 10, paddingBottom: 12, backgroundColor: colors.background }}>
      {/* Sem margem negativa: o ChipRow já tem 16 de padding interno, por isso o 1.º chip não é cortado. */}
      <ChipRow style={{ marginBottom: 10, marginHorizontal: 0 }}>
        {suggestions.map((s, i) => (
          <FilterChip key={s} testID={`sug-${i}`} label={s} icon={i === 0 ? 'spark' : undefined} onPress={() => void ask(s)} />
        ))}
      </ChipRow>
      <View style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <View style={{ flex: 1, height: 56, borderRadius: SHAPE.extraLarge, backgroundColor: colors.surfaceContainerHigh, flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8 }}>
            <TextInput testID="ask-input" value={input} onChangeText={setInput} onSubmitEditing={() => void ask(input)} returnKeyType="send" placeholder="Pergunta ou conversa comigo…" placeholderTextColor={colors.onSurfaceVariant} accessibilityLabel="Pergunta" style={{ flex: 1, fontSize: 16, color: colors.onSurface, fontFamily, paddingVertical: 0 }} />
          </View>
          <Touchable testID="send" accessibilityRole="button" accessibilityLabel="Enviar" disabled={!canSend} onPress={() => void ask(input)} style={{ width: 56, height: 56, borderRadius: SHAPE.extraLarge, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', opacity: canSend ? 1 : 0.5 }}>
            <Icon name="send" filled color={colors.onPrimary} />
          </Touchable>
        </View>
      </View>
    </View>
  );

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.background }}>
      <Scaffold
        title="Perguntar"
        actions={<IconButton icon="restart" accessibilityLabel="Nova conversa" onPress={() => { abort.current?.abort(); stopFlush(); history.current = []; setMsgs([WELCOME]); void writeJson(storeKey, null).catch(() => undefined); }} />}
        bottomInset={16}
        scrollRef={list}
        scrollProps={{ onContentSizeChange: () => list.current?.scrollToEnd({ animated: true }) }}
        overlay={composer}
      >
        {msgs.map((item) =>
          item.me ? (
            <View key={item.id} style={{ alignSelf: 'flex-end', maxWidth: '84%', backgroundColor: colors.primary, borderRadius: SHAPE.listOuter, borderBottomRightRadius: SHAPE.listInner, padding: 12, paddingHorizontal: 16, marginBottom: 8 }}>
              <Rich text={item.text} color={colors.onPrimary} />
            </View>
          ) : (
            <View key={item.id} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end', marginBottom: 8 }}>
              <ExpressiveShape shape="clover" size={32} color={item.error ? 'errorContainer' : 'tertiaryContainer'} style={{ marginBottom: 8 }}>
                <Icon name={item.error ? 'cloudOff' : 'spark'} size={16} filled color={item.error ? 'onErrorContainer' : 'onTertiaryContainer'} />
              </ExpressiveShape>
              <View style={{ maxWidth: '84%', backgroundColor: colors.surfaceContainerLowest, borderRadius: SHAPE.listOuter, borderBottomLeftRadius: SHAPE.listInner, padding: 12, paddingHorizontal: 16 }}>
                {item.typing && !item.text ? (
                  <Text variant="bodyLarge" color="onSurfaceVariant">{item.status ?? '• • •'}</Text>
                ) : item.typing ? (
                  <>
                    <Rich text={item.text} color={colors.onSurface} cursor={!item.status} />
                    {item.status ? <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 6 }}>{item.status}</Text> : null}
                  </>
                ) : (
                  <>
                    <Rich text={item.text} color={item.error ? colors.error : colors.onSurface} />
                    {item.calc ? (
                      <>
                        <View style={{ marginTop: 10, backgroundColor: colors.surfaceContainer, borderRadius: SHAPE.medium, padding: 10, paddingHorizontal: 12 }}>
                          <Text testID="answer-calc" variant="bodySmall" color="onSurfaceVariant" style={{ fontFamily: 'monospace', lineHeight: 18 }}>{item.calc}</Text>
                        </View>
                        <Tag label="Cálculo com os teus dados" icon="check" tone="success" style={{ marginTop: 8 }} />
                      </>
                    ) : null}
                    {item.proposal ? (
                      <View testID="assistant-proposal" style={{ marginTop: 10, backgroundColor: colors.surfaceContainer, borderRadius: SHAPE.medium, padding: 12 }}>
                        <Text variant="bodyMedium" emphasized>Registar {item.proposal.name}?</Text>
                        {item.proposal.state === 'done' ? (
                          <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 6 }}>Registado.</Text>
                        ) : item.proposal.state === 'cancelled' ? (
                          <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 6 }}>Cancelado.</Text>
                        ) : (
                          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                            <Button testID="assistant-confirm" label="Confirmar" size="small" loading={item.proposal.state === 'busy'} onPress={() => void confirmProposal(item.id, item.proposal!)} />
                            <Button testID="assistant-cancel" label="Cancelar" size="small" variant="text" disabled={item.proposal.state === 'busy'} onPress={() => setProposal(item.id, { state: 'cancelled' })} />
                          </View>
                        )}
                      </View>
                    ) : null}
                    {item.settingsProps?.map((sp, idx) => (
                      <View key={idx} testID={`assistant-settings-${idx}`} style={{ marginTop: 10, backgroundColor: colors.surfaceContainer, borderRadius: SHAPE.medium, padding: 12 }}>
                        <Text variant="bodyMedium" emphasized>{describeProposal(sp.p)}</Text>
                        {sp.state === 'done' ? (
                          <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 6 }}>Alterado.</Text>
                        ) : sp.state === 'cancelled' ? (
                          <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 6 }}>Cancelado.</Text>
                        ) : (
                          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                            <Button testID={`assistant-settings-confirm-${idx}`} label="Confirmar" size="small" loading={sp.state === 'busy'} onPress={() => void confirmSettings(item.id, idx, sp.p)} />
                            <Button testID={`assistant-settings-cancel-${idx}`} label="Cancelar" size="small" variant="text" disabled={sp.state === 'busy'} onPress={() => setSettingsProp(item.id, idx, 'cancelled')} />
                          </View>
                        )}
                      </View>
                    ))}
                    {item.screens?.length ? (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                        {item.screens.map((sc) => (
                          <Button key={sc.screen} testID={`assistant-open-${sc.screen}`} label={`Abrir ${SCREEN_LABELS[sc.screen]}`} size="small" variant="tonal" onPress={() => openScreen(sc.screen)} />
                        ))}
                      </View>
                    ) : null}
                    {item.interrupted ? <Text testID="assistant-interrupted" variant="labelMedium" color="onSurfaceVariant" style={{ marginTop: 8 }}>Resposta interrompida</Text> : null}
                    {item.offlineNote ? <Text testID="assistant-offline-note" variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 8 }}>{item.offlineNote}</Text> : null}
                    {item.ai ? <Text testID="assistant-note" variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 8 }}>{AI_NOTE}</Text> : null}
                    {item.retry ? <Touchable testID="ask-retry" accessibilityRole="button" onPress={() => void ask(item.retry!)} style={{ marginTop: 8, alignSelf: 'flex-start', paddingVertical: 4 }}><Text variant="labelLarge" color="primary">Tentar novamente</Text></Touchable> : null}
                  </>
                )}
              </View>
            </View>
          ),
        )}
      </Scaffold>
      <Dialog
        visible={consentFor !== null}
        onClose={() => setConsentFor(null)}
        icon="spark"
        title="Perguntar com IA"
        body={CONSENT_BODY}
        actions={[
          { label: 'Não aceito', testID: 'ai-consent-no', onPress: () => void answerConsent(false) },
          { label: 'Aceito', testID: 'ai-consent-yes', onPress: () => void answerConsent(true) },
        ]}
      />
    </KeyboardAvoidingView>
  );
}
