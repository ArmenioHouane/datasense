import type { IconName } from '@/components/icons/Icon';
import { SmsDetections, SmsPrompt, SmsUnrecognized } from '../sms/SmsDetections';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Easing, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '@/theme/ThemeProvider';
import { metaOf, useAppMeta } from '@/native/appInfo';
import { AppLogo, Avatar, Button, Card, EmptyState, Fab, Grid2, FilterChip, Icon, KeyValue, LeadingIcon, LinearProgress, ListGroup, ListItem, LoadingBlock, Scaffold, SectionHeader, ShapeIcon, StatusBanner, Tag, Text, Tile, Touchable, WavyRing } from '@/components';
import type { AppsUsage, Insight, PackageRecord, UsageOverview } from '@/api/types';
import { countdown, fmt, relativeDay, startOfDay, DAY, HOUR } from '@/domain/format';
import { agreement, closedReason, packageTone, type PackageTone } from '@/domain/packageTone';
import { SHAPE } from '@/theme/tokens';
import { appStyle } from '@/data/apps';
import { useActiveRecord, useGb, useNow } from '@/hooks';
import { useRegisterPackage } from '@/hooks/useRegister';
import { api } from '@/rn/api';
import { operatorOf, usePackage, useCatalogStore } from '@/store/catalog';
import { useDataStore, useVisibleRecords } from '@/store/data';
import { useResource } from '@/rn/resource';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { TabScreenProps } from '@/navigation/types';
import { PlanSheet } from './PlanSheet';

export function HomeScreen({ navigation }: TabScreenProps<'Home'>) {
  const user = useSessionStore((s) => s.user)!;
  const data = useDataStore();
  const active = useActiveRecord();
  const records = useVisibleRecords();
  const [plan, setPlan] = useState(false);
  const [extended, setExtended] = useState(true);
  const [manual, setManual] = useState(false);
  const [apps, setApps] = useState<AppsUsage | null>(null);
  const [insights, setInsights] = useState<Insight[]>([]);
  // Sem pacote ativo, mostra o último que encerrou (a vermelho) em vez de um ecrã vazio.
  const lastClosed = useMemo(() => (active ? null : [...records].filter((r) => r.status === 'expired').sort((a, b) => b.activatedAt - a.activatedAt)[0] ?? null), [active, records]);
  const shown = active ?? lastClosed;

  const loadExtras = useCallback(async () => {
    const now = Date.now();
    const from = shown ? shown.activatedAt : now - 7 * DAY;
    const to = !active && shown?.expiresAt ? Math.min(now, shown.expiresAt) : now;
    const [a, i] = await Promise.allSettled([api.usage.apps(from, to, { net: 'mobile' }), api.insights.list()]);
    if (a.status === 'fulfilled') setApps(a.value);
    if (i.status === 'fulfilled') setInsights(i.value.insights);
  }, [shown, active]);

  // Vivo: ao entrar, ao voltar à app e de minuto a minuto (em silêncio) o pacote, o consumo e os insights atualizam-se.
  useFocusEffect(
    useCallback(() => {
      const tick = () => {
        void useDataStore.getState().refresh();
        void useDataStore.getState().syncUsage();
      };
      tick();
      const id = setInterval(tick, 60_000);
      const sub = AppState.addEventListener('change', (st) => st === 'active' && tick());
      return () => {
        clearInterval(id);
        sub.remove();
      };
    }, []),
  );
  useEffect(() => {
    void loadExtras();
  }, [loadExtras, data.version]);

  const top = <Text variant="titleLarge" color="primary" emphasized style={{ paddingLeft: 12 }}>DataSense</Text>;
  const topActions = (
    <>
      <Touchable testID="avatar" accessibilityRole="button" accessibilityLabel="Conta" onPress={() => navigation.navigate('Account')} style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}>
        <Avatar name={user.name} />
      </Touchable>
    </>
  );

  const month = data.months.at(-1);
  return (
    <View style={{ flex: 1 }}>
      <Scaffold leading={top} actions={topActions} largeTitle={null} bottomInset={96} onScrollY={(y) => setExtended(y < 80)} refreshing={manual} onRefresh={() => { setManual(true); void Promise.allSettled([data.refresh(), data.syncUsage(), loadExtras()]).finally(() => setManual(false)); }}>
        <Text variant="headlineMedium" style={{ marginHorizontal: 4, marginBottom: 16 }}>Olá, {user.name.split(' ')[0]}</Text>
        <StatusBanner offline={data.offline} pending={data.pendingOps.length} syncing={data.syncing} />
        <SmsDetections compact />
        <SmsUnrecognized />
        {!data.loaded ? (
          data.error ? <EmptyState icon={data.offline ? 'cloudOff' : 'error'} title={data.offline ? 'Sem ligação' : 'Não foi possível carregar'} body={data.error.message} action="Tentar novamente" onAction={() => void data.refresh()} /> : <LoadingBlock />
        ) : !shown ? (
          <EmptyState testID="home-empty" icon="package" title="Sem pacote ativo" body="Regista o pacote que ativaste para começar a medir." action="Registar pacote" onAction={() => navigation.navigate('Catalog')} />
        ) : (
          <ActiveContent r={shown} onPlan={() => setPlan(true)} navigation={navigation} apps={apps} />
        )}
        {data.loaded ? <TotalUsage /> : null}
        <SmsPrompt />
        {insights.length ? (
          <>
            <SectionHeader title="Para ti" action={<Button label="Ver tudo" size="small" variant="text" onPress={() => navigation.navigate('Insights')} style={{ height: 32 }} />} />
            <ListGroup>
              {insights.slice(0, 2).map((i) => (
                <ListItem key={i.id} leading={<LeadingIcon name={(i.icon || 'bulb') as IconName} tone={i.tone} />} title={i.title} subtitle={i.body} onPress={() => navigation.navigate('Insights')} />
              ))}
            </ListGroup>
          </>
        ) : null}
        {month ? (
          <Card onPress={() => navigation.navigate('Packages')} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <LeadingIcon name="list" tone="tertiary" />
            <View style={{ flex: 1 }}>
              <Text variant="titleMedium">{month.label.split(' ')[0]}: {fmt(month.spent)} MZN</Text>
              <Text variant="bodySmall" color="onSurfaceVariant">{fmt(month.usedGb, 1)} GB usados · {fmt(month.lostGb, 1)} GB expiraram</Text>
            </View>
            <Icon name="chevronRight" />
          </Card>
        ) : null}
      </Scaffold>
      <Fab testID="fab" icon="add" label="Pacote" extended={extended} onPress={() => navigation.navigate('Catalog')} />
      {active && active.expiresAt ? <PlanSheet visible={plan} onClose={() => setPlan(false)} freeGb={active.freeGb} expiresAt={active.expiresAt} packageName={packageName(active.packageId)} /> : null}
    </View>
  );
}

function packageName(id: string): string {
  return useCatalogStore.getState().catalog?.packages.find((p) => p.id === id)?.name ?? '';
}

function ActiveContent({ r, onPlan, navigation, apps }: { r: PackageRecord; onPlan: () => void; navigation: TabScreenProps<'Home'>['navigation']; apps: AppsUsage | null }) {
  const { colors } = useTheme();
  const gb = useGb();
  const now = useNow(1000);
  useAppMeta(apps?.apps.map((a) => a.packageName) ?? []);
  const register = useRegisterPackage();
  const catalog = useCatalogStore((s) => s.catalog);
  const p = usePackage(r.packageId);
  const [renewing, setRenewing] = useState(false);
  const freeShown = useTween(r.freeGb);
  const wig = useRef(new Animated.Value(0)).current;
  const ms = r.expiresAt ? r.expiresAt - now : Number.POSITIVE_INFINITY;
  const soon = r.status === 'active' && ms < DAY && ms > 0 && r.freeGb > 0.05;
  useEffect(() => {
    if (!soon) return;
    const l = Animated.loop(Animated.sequence([Animated.delay(1400), ...[1, -1, 1, -1, 0].map((v) => Animated.timing(wig, { toValue: v, duration: 90, useNativeDriver: true }))]));
    l.start();
    return () => l.stop();
  }, [soon, wig]);
  if (!p) return <LoadingBlock rows={1} />;
  const used = r.usedGb;
  const free = r.freeGb;
  const pct = Math.min(100, Math.round((used / p.gb) * 100));
  const left = r.expiresAt ? (ms < DAY ? `${Math.max(1, Math.round(ms / HOUR))} h` : `${Math.round(ms / DAY)} d`) : '∞';
  const elapsedDays = Math.max(1 / 24, (now - r.activatedAt) / DAY);
  const pace = used / elapsedDays;
  const totalDays = p.unlimitedValidity ? null : p.hours ? p.hours / 24 : p.days!;
  const ideal = totalDays ? p.gb / totalDays : null;
  const op = operatorOf(catalog, p.operator);
  const toneIn = { status: r.status, usedGb: used, freeGb: free, boughtGb: p.gb, expiresAt: r.expiresAt };
  const tone = packageTone(toneIn, now);
  const closed = tone === 'closed';
  const T = TONES[tone];
  const fg = colors[T.fg];
  const topApps = apps?.apps.filter((a) => metaOf(a.packageName)?.system !== true).slice(0, 3) ?? [];
  return (
    <>
      {soon ? (
        <View testID="expiry-banner" style={{ flexDirection: 'row', gap: 14, backgroundColor: colors.warningContainer, borderRadius: 28, padding: 18, paddingBottom: 14, marginBottom: 12 }} accessibilityLiveRegion="polite">
          <Animated.View style={{ transform: [{ rotate: wig.interpolate({ inputRange: [-1, 1], outputRange: ['-14deg', '14deg'] }) }] }}>
            <Icon name="hourglass" filled color="onWarningContainer" />
          </Animated.View>
          <View style={{ flex: 1 }}>
            <Text variant="titleMedium" color="onWarningContainer">{gb(free)} expiram {relativeDay(r.expiresAt!)}</Text>
            <Text variant="bodyMedium" color="onWarningContainer" style={{ opacity: 0.85 }} tabular>Faltam {countdown(ms, true)} · ≈ {fmt(Math.round((free / p.gb) * p.price))} MZN</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <Button testID="alert-plan" label="Como aproveitar" size="small" variant="warning" onPress={onPlan} />
            </View>
          </View>
        </View>
      ) : null}
      <ToneCard tone={tone} testID="pkg-card" onPress={r.pending ? () => snackbar('A aguardar ligação para sincronizar') : () => navigation.navigate('PackageDetail', { id: r.id })}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {!closed ? <PulseDot color={fg} /> : <Icon name="error" filled color={T.fg} size={16} />}
              <Text variant="labelMedium" color={T.fg} style={{ opacity: 0.8 }}>{(op?.name ?? '').toUpperCase()} · {r.pending ? 'POR SINCRONIZAR' : STATE_LABEL[tone](closed ? closedReason(toneIn, now) : 'expired')}</Text>
            </View>
            <Text variant="titleLarge" color={T.fg}>{p.name}</Text>
          </View>
          <Tag label={closed ? (closedReason(toneIn, now) === 'expired' ? 'Expirou' : 'Esgotado') : left} icon={closed ? 'error' : 'schedule'} tone="neutral" style={{ backgroundColor: colors.surfaceContainerLowest }} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 14 }}>
          <WavyRing percent={pct} size={150} stroke={12} color={T.ring} track="surfaceContainerLowest">
            <Text variant="displaySmall" color={T.fg} tabular>{freeShown >= 1 ? fmt(freeShown, 1) : fmt(Math.round(freeShown * 1024))}</Text>
            <Text variant="labelMedium" color={T.fg}>{freeShown >= 1 ? 'GB' : 'MB'} livres</Text>
          </WavyRing>
          <View style={{ flex: 1 }}>
            <KeyValue k="Usado" v={gb(used)} color={fg} />
            <KeyValue k="Pago" v={`${p.price} MZN`} color={fg} />
            {closed && r.lostGb > 0.01 ? <KeyValue k="Perdido" v={`${gb(r.lostGb)} · ${fmt(r.lostMzn)} MZN`} color={fg} /> : <KeyValue k="Custo/GB" v={r.costPerUsedGb ? fmt(r.costPerUsedGb, 2) : '—'} color={fg} />}
            <KeyValue k="Aproveit." v={`${pct}%`} color={fg} />
          </View>
        </View>
        {closed ? <Text variant="bodyMedium" color={T.fg} style={{ marginTop: 10, opacity: 0.9 }}>{closedReason(toneIn, now) === 'expired' ? 'Este pacote já expirou. Renova para voltares a medir.' : 'Os dados acabaram antes de expirar. Renova para não ficares sem internet.'}</Text> : tone === 'fresh' ? <Text variant="bodyMedium" color={T.fg} style={{ marginTop: 10, opacity: 0.9 }}>Intacto: ainda sem consumo.</Text> : null}
      </ToneCard>
      <Agreement used={used} measured={apps ? apps.totalGb : null} onPress={() => navigation.navigate(apps && apps.totalGb > 0.005 ? 'Usage' : 'SettingsBackground')} />
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
        {closed ? <Button testID="renew" label="Renovar pacote" icon="refresh" style={{ flex: 1 }} loading={renewing} onPress={async () => { setRenewing(true); await register(r.packageId, Date.now(), 'replace', 'renew'); setRenewing(false); }} /> : <Button testID="renew" label="Renovei agora" icon="refresh" variant="tonal" style={{ flex: 1 }} loading={renewing} onPress={async () => { setRenewing(true); await register(r.packageId, Date.now(), 'replace', 'renew'); setRenewing(false); }} />}
        {closed ? <Button testID="other-pkg" label="Outro pacote" icon="add" variant="tonal" style={{ flex: 1 }} onPress={() => navigation.navigate('Catalog')} /> : null}
      </View>
      <Grid2>
        <Tile onPress={() => navigation.navigate('Behavior')}>
          <ShapeIcon shape="burst" icon="trendUp" bg={colors.warningContainer} fg={colors.onWarningContainer} />
          <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 10 }}>Ritmo diário</Text>
          <Text variant="titleLarge" tabular>{gb(pace)}</Text>
          <Text variant="bodySmall" color={ideal && pace < ideal * 0.85 ? 'warning' : 'onSurfaceVariant'}>{ideal ? `${pace < ideal * 0.85 ? 'Abaixo' : pace > ideal * 1.15 ? 'Acima' : 'No ritmo'} · ideal ${gb(ideal)}` : 'Sem validade'}</Text>
        </Tile>
        <Tile onPress={() => navigation.navigate('Behavior')}>
          <ShapeIcon shape="clover" icon="moon" bg={colors.tertiaryContainer} fg={colors.onTertiaryContainer} />
          <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 10 }}>No 2.º plano</Text>
          <Text variant="titleLarge" tabular>{apps ? gb(apps.backgroundGb) : '—'}</Text>
          <Text variant="bodySmall" color="onSurfaceVariant">{apps && apps.totalGb > 0 ? `${Math.round((apps.backgroundGb / apps.totalGb) * 100)}% do consumo` : 'Sem medições ainda'}</Text>
        </Tile>
      </Grid2>
      <SectionHeader title={apps && apps.totalGb > 0.005 ? `Mais consumo neste pacote · ${gb(apps.totalGb)} medidos` : 'Mais consumo neste pacote'} action={<Button label="Ver tudo" size="small" variant="text" onPress={() => navigation.navigate('Usage')} style={{ height: 32 }} />} />
      {topApps.length ? (
        <ListGroup>
          {topApps.map((a, i) => {
            const st = appStyle(a.packageName, i);
            return <ListItem key={a.packageName} onPress={() => navigation.navigate('AppDetail', { packageName: a.packageName, label: a.label, from: r.activatedAt, to: Date.now() })} chevron={false} leading={<AppLogo icon={metaOf(a.packageName)?.icon} brand={st.brand} bg={st.bg} />} title={a.label} trailing={<Text variant="bodyMedium" color="onSurfaceVariant" tabular>{gb(a.gb)}</Text>} />;
          })}
        </ListGroup>
      ) : (
        <Card color="surfaceContainer" style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Icon name="info" />
          <Text variant="bodyMedium" color="onSurfaceVariant" style={{ flex: 1 }}>O consumo por app aparece aqui assim que o telemóvel enviar as primeiras medições.</Text>
        </Card>
      )}
    </>
  );
}

/* ---------------- estado visual do cartão ---------------- */

const TONES = {
  inuse: { bg: 'primaryContainer', fg: 'onPrimaryContainer', ring: 'primary' },
  fresh: { bg: 'successContainer', fg: 'onSuccessContainer', ring: 'success' },
  low: { bg: 'warningContainer', fg: 'onWarningContainer', ring: 'warning' },
  closed: { bg: 'errorContainer', fg: 'onErrorContainer', ring: 'error' },
} as const;

const STATE_LABEL: Record<PackageTone, (why: 'expired' | 'depleted') => string> = {
  inuse: () => 'ATIVO',
  fresh: () => 'INTACTO',
  low: () => 'A ACABAR',
  closed: (why) => (why === 'expired' ? 'ENCERRADO' : 'ESGOTADO'),
};

/** Cartão cuja cor muda com o estado (azul em uso, verde intacto, âmbar a acabar, vermelho encerrado), com transição suave. */
function ToneCard({ tone, onPress, testID, children }: { tone: PackageTone; onPress: () => void; testID?: string; children: React.ReactNode }) {
  const { colors } = useTheme();
  const target = colors[TONES[tone].bg];
  const prev = useRef(target);
  const cur = useRef(target);
  const t = useRef(new Animated.Value(1)).current;
  const [, redraw] = useState(0);
  useEffect(() => {
    if (cur.current === target) return;
    prev.current = cur.current;
    cur.current = target;
    t.setValue(0);
    Animated.timing(t, { toValue: 1, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    redraw((n) => n + 1);
  }, [target, t]);
  return (
    <Animated.View style={{ backgroundColor: t.interpolate({ inputRange: [0, 1], outputRange: [prev.current, cur.current] }), borderRadius: SHAPE.extraLarge, marginBottom: 12 }}>
      <Touchable testID={testID} accessibilityRole="button" onPress={onPress} style={{ padding: 20, borderRadius: SHAPE.extraLarge }}>
        {children}
      </Touchable>
    </Animated.View>
  );
}

/** Ponto que pulsa: o pacote está «vivo» e a ser medido. */
function PulseDot({ color }: { color: string }) {
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const l = Animated.loop(Animated.sequence([Animated.timing(o, { toValue: 0.25, duration: 900, useNativeDriver: true }), Animated.timing(o, { toValue: 1, duration: 900, useNativeDriver: true })]));
    l.start();
    return () => l.stop();
  }, [o]);
  return <Animated.View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color, opacity: o }} />;
}

/** Número que desliza até ao valor novo em vez de saltar. */
function useTween(value: number, ms = 700): number {
  const a = useRef(new Animated.Value(value)).current;
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = a.addListener(({ value: x }) => setV(x));
    return () => a.removeListener(id);
  }, [a]);
  useEffect(() => {
    Animated.timing(a, { toValue: value, duration: ms, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [value, ms, a]);
  return v;
}

/** Operadora (SMS/USSD) vs telemóvel (medido): mostra se contam a mesma história e porquê, em vez de dois números soltos. */
function Agreement({ used, measured, onPress }: { used: number; measured: number | null; onPress: () => void }) {
  const gb = useGb();
  const ag = agreement(used, measured);
  const none = ag.kind === 'no-measure';
  const title = none ? 'O telemóvel ainda não mediu consumo' : ag.kind === 'match' ? 'Operadora e telemóvel coincidem' : ag.operatorHigher ? `A operadora conta mais ${gb(ag.diffGb)}` : `O telemóvel mediu mais ${gb(ag.diffGb)}`;
  const hint = none ? 'Liga a medição em segundo plano para acompanhar o pacote sozinho.' : ag.kind === 'match' ? 'O saldo e a medição estão alinhados.' : ag.operatorHigher ? 'Pode ser hotspot, outro aparelho com o mesmo SIM ou chamadas. Atualiza o saldo para ajustar.' : 'O saldo da operadora está desatualizado: lê a SMS de saldo ou usa o USSD.';
  const tone = none ? 'surfaceContainer' : ag.kind === 'match' ? 'successContainer' : 'warningContainer';
  const fgc = none ? 'onSurfaceVariant' : ag.kind === 'match' ? 'onSuccessContainer' : 'onWarningContainer';
  const total = Math.max(used, measured ?? 0, 0.001);
  return (
    <Card testID="agreement" color={tone} onPress={onPress} padding={14} style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name={none ? 'info' : ag.kind === 'match' ? 'checkCircle' : 'sync'} color={fgc} />
        <View style={{ flex: 1 }}>
          <Text variant="titleSmall" color={fgc}>{title}</Text>
          <Text variant="bodySmall" color={fgc} style={{ opacity: 0.85 }}>{hint}</Text>
        </View>
      </View>
      <View style={{ marginTop: 10, gap: 6 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text variant="labelSmall" color={fgc}>Operadora</Text>
          <Text variant="labelSmall" color={fgc} tabular>{gb(used)}</Text>
        </View>
        <LinearProgress percent={(used / total) * 100} color="primary" track="surfaceContainerLowest" height={8} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text variant="labelSmall" color={fgc}>Telemóvel (medido)</Text>
          <Text variant="labelSmall" color={fgc} tabular>{measured != null && measured > 0.005 ? gb(measured) : '—'}</Text>
        </View>
        <LinearProgress percent={measured ? (measured / total) * 100 : 0} color="tertiary" track="surfaceContainerLowest" height={8} />
      </View>
    </Card>
  );
}

const RANGES = [
  { key: 0, label: 'Hoje' },
  { key: 7, label: '7 dias' },
  { key: 30, label: '30 dias' },
] as const;

/** Consumo TOTAL do telemóvel (dados móveis e Wi-Fi), independente do pacote. */
function TotalUsage() {
  const gb = useGb();
  const version = useDataStore((s) => s.version);
  const minute = Math.floor(useNow(60_000) / 60_000);
  const [range, setRange] = useState<(typeof RANGES)[number]['key']>(0);
  const res = useResource<UsageOverview>(() => {
    const now = Date.now();
    return api.usage.overview(range === 0 ? startOfDay(now) : now - range * DAY, now);
  }, [range, version, minute]);
  const d = res.data;
  const mobile = d?.mobile.gb ?? 0;
  const wifi = d?.wifi.gb ?? 0;
  const all = mobile + wifi;
  const days = range === 0 ? Math.max(1 / 24, (new Date().getHours() + 1) / 24) : range;
  const mobileShown = useTween(mobile);
  return (
    <View testID="total-usage" style={{ marginBottom: 12 }}>
      <SectionHeader title="O teu consumo total" />
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
        {RANGES.map((x) => <FilterChip key={x.key} testID={`tu-${x.key}`} label={x.label} selected={range === x.key} onPress={() => setRange(x.key)} />)}
      </View>
      <Card color="surfaceContainerLow" padding={16}>
        {!d ? <LoadingBlock rows={1} /> : all <= 0.0005 ? (
          <Text variant="bodyMedium" color="onSurfaceVariant">Ainda sem medições neste período. A app mede em segundo plano e atualiza sozinha.</Text>
        ) : (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Text variant="displaySmall" tabular>{gb(mobileShown)}</Text>
              <Text variant="bodyMedium" color="onSurfaceVariant">em dados móveis</Text>
            </View>
            <LinearProgress percent={all > 0 ? (mobile / all) * 100 : 0} color="primary" track="tertiaryContainer" height={10} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 }}>
              <Text variant="bodySmall" color="onSurfaceVariant" tabular>Wi-Fi {gb(wifi)}</Text>
              <Text variant="bodySmall" color="onSurfaceVariant" tabular>2.º plano {gb(d.mobile.backgroundGb)}</Text>
              <Text variant="bodySmall" color="onSurfaceVariant" tabular>≈ {gb(mobile / days)}/dia</Text>
            </View>
          </>
        )}
      </Card>
    </View>
  );
}
