import type { IconName } from '@/components/icons/Icon';
import { SmsDetections, SmsPrompt, SmsUnrecognized } from '../sms/SmsDetections';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Easing, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '@/theme/ThemeProvider';
import { metaOf, useAppMeta } from '@/native/appInfo';
import { AnimatedNumber, AppLogo, Avatar, Button, Card, ChipRow, EmptyState, Fab, Grid2, FilterChip, Icon, IconButton, KeyValue, LeadingIcon, LinearProgress, ListGroup, ListItem, LoadingBlock, Scaffold, SectionHeader, ShapeIcon, StatusBanner, Tag, Text, Tile, Touchable, WavyRing } from '@/components';
import type { AppsUsage, Insight, PackageRecord, UsageOverview } from '@/api/types';
import { countdown, fmt, relativeDay, startOfDay, DAY, HOUR } from '@/domain/format';
import { agreement, closedReason, packageTone, type PackageTone } from '@/domain/packageTone';
import { MOTION, SHAPE } from '@/theme/tokens';
import { haptics } from '@/utils/haptics';
import { useHomeLayout, type HomeCardId } from '@/utils/homeLayout';
import { pulseSequence, useLoop, useReducedMotion } from '@/utils/motion';
import { appStyle } from '@/data/apps';
import { useGb, useNow } from '@/hooks';
import { useRegisterPackage } from '@/hooks/useRegister';
import { api } from '@/rn/api';
import { operatorOf, usePackage, useCatalogStore } from '@/store/catalog';
import { useDataStore, useVisibleRecords } from '@/store/data';
import { useResource } from '@/rn/resource';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { TabScreenProps } from '@/navigation/types';
import { PlanSheet } from './PlanSheet';
import { HomeLayoutSheet } from './HomeLayoutSheet';

export function HomeScreen({ navigation }: TabScreenProps<'Home'>) {
  const user = useSessionStore((s) => s.user)!;
  const data = useDataStore();
  const catalog = useCatalogStore((s) => s.catalog);
  const records = useVisibleRecords();
  const activeRecords = useMemo(() => records.filter((r) => r.status === 'active').sort((a, b) => a.activatedAt - b.activatedAt), [records]);
  const [selectedActiveId, setSelectedActiveId] = useState<string | null>(null);
  const active = useMemo(() => activeRecords.find((r) => r.id === selectedActiveId) ?? activeRecords[0] ?? null, [activeRecords, selectedActiveId]);
  const [plan, setPlan] = useState(false);
  const [customize, setCustomize] = useState(false);
  const layout = useHomeLayout();
  useEffect(() => {
    void layout.load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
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
      <IconButton testID="customize-home" icon="tune" accessibilityLabel="Personalizar início" onPress={() => setCustomize(true)} />
      <Touchable testID="avatar" accessibilityRole="button" accessibilityLabel="Conta" onPress={() => navigation.navigate('Account')} style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}>
        <Avatar name={user.name} />
      </Touchable>
    </>
  );

  const month = data.months.at(-1);
  const sections: Record<HomeCardId, React.ReactNode> = {
    topApps: shown ? <TopApps r={shown} apps={apps} navigation={navigation} /> : null,
    pace: shown ? <PaceTiles r={shown} apps={apps} navigation={navigation} /> : null,
    total: data.loaded ? <TotalUsage /> : null,
    insights: insights.length ? (
      <>
            <SectionHeader title="Para ti" action={<Button label="Ver tudo" size="small" variant="text" onPress={() => navigation.navigate('Insights')} style={{ height: 32 }} />} />
            <ListGroup>
              {insights.slice(0, 2).map((i) => (
                <ListItem key={i.id} leading={<LeadingIcon name={(i.icon || 'bulb') as IconName} tone={i.tone} />} title={i.title} subtitle={i.body} onPress={() => navigation.navigate('Insights')} />
              ))}
            </ListGroup>
      </>
    ) : null,
    month: month ? (
          <Card onPress={() => navigation.navigate('Packages')} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <LeadingIcon name="list" tone="tertiary" />
            <View style={{ flex: 1 }}>
              <Text variant="titleMedium">{month.label.split(' ')[0]}: {fmt(month.spent)} MZN</Text>
              <Text variant="bodySmall" color="onSurfaceVariant">{fmt(month.usedGb, 1)} GB usados · {fmt(month.lostGb, 1)} GB expiraram</Text>
            </View>
            <Icon name="chevronRight" />
          </Card>
    ) : null,
  };
  return (
    <View style={{ flex: 1 }}>
      <Scaffold leading={top} actions={topActions} largeTitle={null} bottomInset={120} onScrollY={(y) => setExtended(y < 80)} refreshing={manual} onRefresh={() => { setManual(true); void Promise.allSettled([data.refresh(), data.syncUsage(), loadExtras()]).finally(() => setManual(false)); }}>
        <Text variant="headlineMedium" style={{ marginHorizontal: 4, marginBottom: 16 }}>Olá, {user.name.split(' ')[0]}</Text>
        <StatusBanner offline={data.offline} pending={data.pendingOps.length} syncing={data.syncing} />
        <SmsDetections compact />
        <SmsUnrecognized />
        {!data.loaded ? (
          data.error ? <EmptyState icon={data.offline ? 'cloudOff' : 'error'} title={data.offline ? 'Sem ligação' : 'Não foi possível carregar'} body={data.error.message} action="Tentar novamente" onAction={() => void data.refresh()} /> : <LoadingBlock />
        ) : !shown ? (
          <EmptyState testID="home-empty" icon="package" title="Sem pacote ativo" body="Regista o pacote que ativaste para começar a medir." action="Registar pacote" onAction={() => navigation.navigate('Catalog')} />
        ) : (
          <Reveal index={0}>
            {activeRecords.length > 1 ? (
              <ChipRow style={{ marginBottom: 12 }} selectedIndex={activeRecords.findIndex((x) => x.id === active?.id)}>
                {activeRecords.map((rec) => {
                  const p = catalog?.packages.find((x) => x.id === rec.packageId);
                  const op = p ? operatorOf(catalog, p.operator)?.name : null;
                  return (
                    <FilterChip
                      key={rec.id}
                      testID={`active-pick-${rec.id}`}
                      label={`${op ? op + ' · ' : ''}${p?.name ?? rec.packageId}`}
                      selected={rec.id === active?.id}
                      onPress={() => setSelectedActiveId(rec.id)}
                    />
                  );
                })}
              </ChipRow>
            ) : null}
            <ActiveContent r={shown} userOperator={user.operator} onPlan={() => setPlan(true)} navigation={navigation} apps={apps} />
          </Reveal>
        )}
        {data.loaded ? <SmsPrompt /> : null}
        {data.loaded
          ? layout.order
              .filter((id) => !layout.hidden.includes(id))
              .map((id, i) => {
                const node = sections[id];
                return node ? <Reveal key={id} index={i + 1}>{node}</Reveal> : null;
              })
          : null}
      </Scaffold>
      <Fab testID="fab" icon="add" label="Pacote" extended={extended} onPress={() => navigation.navigate('Catalog')} />
      <HomeLayoutSheet visible={customize} onClose={() => setCustomize(false)} />
      {active && active.expiresAt ? <PlanSheet visible={plan} onClose={() => setPlan(false)} freeGb={active.freeGb} expiresAt={active.expiresAt} packageName={packageName(active.packageId)} /> : null}
    </View>
  );
}

function packageName(id: string): string {
  return useCatalogStore.getState().catalog?.packages.find((p) => p.id === id)?.name ?? '';
}

function ActiveContent({ r, userOperator, onPlan, navigation, apps }: { r: PackageRecord; userOperator: string; onPlan: () => void; navigation: TabScreenProps<'Home'>['navigation']; apps: AppsUsage | null }) {
  const { colors } = useTheme();
  const gb = useGb();
  // O relógio de 1 s vive só no <Countdown>; aqui um minuto chega (estado do pacote, «faltam n d»).
  const now = useNow(30_000);
  const register = useRegisterPackage();
  const catalog = useCatalogStore((s) => s.catalog);
  const p = usePackage(r.packageId);
  const [renewing, setRenewing] = useState(false);
  const wig = useRef(new Animated.Value(0)).current;
  const ms = r.expiresAt ? r.expiresAt - now : Number.POSITIVE_INFINITY;
  const soon = r.status === 'active' && ms < DAY && ms > 0 && r.freeGb > 0.05;
  useLoop(wig, () => Animated.sequence([Animated.delay(1400), ...[1, -1, 1, -1, 0].map((v) => Animated.timing(wig, { toValue: v, duration: 90, useNativeDriver: true }))]), { enabled: soon });
  const renew = async () => {
    setRenewing(true);
    await register(r.packageId, Date.now(), 'replace', 'renew');
    setRenewing(false);
    haptics.success();
  };
  if (!p) return <LoadingBlock rows={1} />;
  const used = r.usedGb;
  const free = r.freeGb;
  const pct = Math.min(100, Math.round((used / p.gb) * 100));
  const left = r.expiresAt ? (ms < DAY ? `${Math.max(1, Math.round(ms / HOUR))} h` : `${Math.round(ms / DAY)} d`) : '∞';
  const op = operatorOf(catalog, p.operator);
  const toneIn = { status: r.status, usedGb: used, freeGb: free, boughtGb: p.gb, expiresAt: r.expiresAt };
  const tone = packageTone(toneIn, now);
  const closed = tone === 'closed';
  const T = TONES[tone];
  const fg = colors[T.fg];
  return (
    <>
      {soon ? (
        <View testID="expiry-banner" style={{ flexDirection: 'row', gap: 14, backgroundColor: colors.warningContainer, borderRadius: SHAPE.extraLarge, padding: 18, paddingBottom: 14, marginBottom: 12 }} accessibilityLiveRegion="polite">
          <Animated.View style={{ transform: [{ rotate: wig.interpolate({ inputRange: [-1, 1], outputRange: ['-14deg', '14deg'] }) }] }}>
            <Icon name="hourglass" filled color="onWarningContainer" />
          </Animated.View>
          <View style={{ flex: 1 }}>
            <Text variant="titleMedium" color="onWarningContainer">{gb(free)} expiram {relativeDay(r.expiresAt!)}</Text>
            <Text variant="bodyMedium" color="onWarningContainer" style={{ opacity: 0.85 }} tabular>Faltam <Countdown expiresAt={r.expiresAt!} /> · ≈ {fmt(Math.round((free / p.gb) * p.price))} MZN</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <Button testID="alert-plan" label="Como aproveitar" size="small" variant="warning" onPress={onPlan} />
            </View>
          </View>
        </View>
      ) : null}
      <ToneCard tone={tone} testID="pkg-card" onPress={r.pending ? () => { haptics.warning(); snackbar('A aguardar ligação para sincronizar'); } : () => navigation.navigate('PackageDetail', { id: r.id })}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {!closed ? <PulseDot color={fg} /> : <Icon name="error" filled color={T.fg} size={16} />}
              <Text variant="labelMedium" color={T.fg} style={{ opacity: 0.8 }}>{(op?.name ?? '').toUpperCase()}{p.operator !== userOperator ? ' (PACOTE)' : ''} · {r.pending ? 'POR SINCRONIZAR' : STATE_LABEL[tone](closed ? closedReason(toneIn, now) : 'expired')}</Text>
            </View>
            <Text variant="titleLarge" color={T.fg}>{p.name}</Text>
          </View>
          <Tag label={closed ? (closedReason(toneIn, now) === 'expired' ? 'Expirou' : 'Esgotado') : left} icon={closed ? 'error' : 'schedule'} tone="neutral" style={{ backgroundColor: colors.surfaceContainerLowest }} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 14 }}>
          <WavyRing percent={pct} size={150} stroke={12} color={T.ring} track="surfaceContainerLowest">
            <AnimatedNumber value={free} format={fmtFree} variant="displaySmall" color={T.fg} tabular />
            <Text variant="labelMedium" color={T.fg}>{free >= 1 ? 'GB' : 'MB'} livres</Text>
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
        {closed ? <Button testID="renew" label="Renovar pacote" icon="refresh" style={{ flex: 1 }} loading={renewing} onPress={renew} /> : <Button testID="renew" label="Renovei agora" icon="refresh" variant="tonal" style={{ flex: 1 }} loading={renewing} onPress={renew} />}
        {closed ? <Button testID="other-pkg" label="Outro pacote" icon="add" variant="tonal" style={{ flex: 1 }} onPress={() => navigation.navigate('Catalog')} /> : null}
      </View>
    </>
  );
}


type HomeNav = TabScreenProps<'Home'>['navigation'];

/** Ritmo diário e consumo em 2.º plano. */
function PaceTiles({ r, apps, navigation }: { r: PackageRecord; apps: AppsUsage | null; navigation: HomeNav }) {
  const { colors } = useTheme();
  const gb = useGb();
  const now = useNow(60_000);
  const p = usePackage(r.packageId);
  if (!p) return null;
  const elapsedDays = Math.max(1 / 24, (now - r.activatedAt) / DAY);
  const pace = r.usedGb / elapsedDays;
  const totalDays = p.unlimitedValidity ? null : p.hours ? p.hours / 24 : p.days!;
  const ideal = totalDays ? p.gb / totalDays : null;
  return (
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
  );
}

/** As apps que mais gastam neste pacote. */
function TopApps({ r, apps, navigation }: { r: PackageRecord; apps: AppsUsage | null; navigation: HomeNav }) {
  const gb = useGb();
  const { dark } = useTheme();
  useAppMeta(apps?.apps.map((a) => a.packageName) ?? []);
  const topApps = apps?.apps.filter((a) => metaOf(a.packageName)?.system !== true).slice(0, 3) ?? [];
  return (
    <>
  <SectionHeader title={apps && apps.totalGb > 0.005 ? `Mais consumo neste pacote · ${gb(apps.totalGb)} medidos` : 'Mais consumo neste pacote'} action={<Button label="Ver tudo" size="small" variant="text" onPress={() => navigation.navigate('Usage')} style={{ height: 32 }} />} />
  {topApps.length ? (
    <ListGroup>
      {topApps.map((a, i) => {
        const st = appStyle(a.packageName, i, dark);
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

const fmtFree = (v: number) => (v >= 1 ? fmt(v, 1) : fmt(Math.round(v * 1024)));

/** Contagem decrescente com segundos: o único pedaço do Início que se repinta a cada segundo. */
function Countdown({ expiresAt }: { expiresAt: number }) {
  const now = useNow(1000);
  return <>{countdown(expiresAt - now, true)}</>;
}

/** Entrada escalonada (fade + deslize curto) dos cartões; só ao montar. */
function Reveal({ index, children }: { index: number; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      a.setValue(1);
      return undefined;
    }
    const t = Animated.timing(a, { toValue: 1, duration: MOTION.medium, delay: Math.min(index, 6) * 50, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    t.start();
    return () => t.stop();
  }, [a, index, reduced]);
  return <Animated.View style={{ opacity: a, transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }}>{children}</Animated.View>;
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
    Animated.timing(t, { toValue: 1, duration: MOTION.long + 250, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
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
  useLoop(o, () => pulseSequence(o, 1, 0.25, 900), { rest: 1 });
  return <Animated.View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color, opacity: o }} />;
}

/** Operadora (SMS/USSD) vs telemóvel (medido): mostra se contam a mesma história e porquê, em vez de dois números soltos. */
function Agreement({ used, measured, onPress }: { used: number; measured: number | null; onPress: () => void }) {
  const gb = useGb();
  const ag = agreement(used, measured);
  const none = ag.kind === 'no-measure';
  const title = none ? 'O telemóvel ainda não mediu consumo' : ag.kind === 'match' ? 'Operadora e telemóvel coincidem' : ag.operatorHigher ? `A operadora conta mais ${gb(ag.diffGb)}` : `O telemóvel mediu mais ${gb(ag.diffGb)}`;
  const hint = none ? 'Liga a medição em segundo plano para acompanhar o pacote sozinho.' : ag.kind === 'match' ? 'O saldo e a medição estão alinhados.' : ag.operatorHigher ? 'Pode ser hotspot, outro aparelho com o mesmo SIM ou chamadas. Atualiza o saldo para ajustar.' : 'O saldo da operadora está desatualizado: lê a SMS de saldo ou escreve-o à mão.';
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
              <AnimatedNumber value={mobile} format={gb} variant="displaySmall" tabular />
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
