import { SmsDetections, SmsPrompt } from '../sms/SmsDetections';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '@/theme/ThemeProvider';
import { metaOf, useAppMeta } from '@/native/appInfo';
import { AppLogo, Avatar, Button, Card, EmptyState, Fab, Grid2, Icon, IconButton, KeyValue, LeadingIcon, ListGroup, ListItem, LoadingBlock, Scaffold, SectionHeader, ShapeIcon, StatusBanner, Tag, Text, Tile, Touchable, WavyRing } from '@/components';
import type { AppsUsage, Insight } from '@/api/types';
import { countdown, fmt, relativeDay, DAY, HOUR } from '@/domain/format';
import { appStyle } from '@/data/apps';
import { useActiveRecord, useGb, useNow } from '@/hooks';
import { useRegisterPackage } from '@/hooks/useRegister';
import { api } from '@/rn/api';
import { operatorOf, usePackage, useCatalogStore } from '@/store/catalog';
import { useDataStore } from '@/store/data';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { TabScreenProps } from '@/navigation/types';
import { PlanSheet } from './PlanSheet';

export function HomeScreen({ navigation }: TabScreenProps<'Home'>) {
  const user = useSessionStore((s) => s.user)!;
  const data = useDataStore();
  const active = useActiveRecord();
  const [plan, setPlan] = useState(false);
  const [extended, setExtended] = useState(true);
  const [apps, setApps] = useState<AppsUsage | null>(null);
  const [insights, setInsights] = useState<Insight[]>([]);

  const loadExtras = useCallback(async () => {
    const now = Date.now();
    const from = active ? active.activatedAt : now - 7 * DAY;
    const [a, i] = await Promise.allSettled([api.usage.apps(from, now), api.insights.list()]);
    if (a.status === 'fulfilled') setApps(a.value);
    if (i.status === 'fulfilled') setInsights(i.value.insights);
  }, [active]);

  // Histórico: ao entrar no ecrã. Consumo e insights: quando os dados mudam.
  useFocusEffect(
    useCallback(() => {
      void useDataStore.getState().refresh();
    }, []),
  );
  useEffect(() => {
    void loadExtras();
  }, [loadExtras, data.version]);

  const top = <Text variant="titleLarge" color="primary" emphasized style={{ paddingLeft: 12 }}>DataSense</Text>;
  const topActions = (
    <>
      <IconButton icon="search" accessibilityLabel="Perguntar" onPress={() => navigation.navigate('Ask')} />
      <Touchable testID="avatar" accessibilityRole="button" accessibilityLabel="Conta" onPress={() => navigation.navigate('Account')} style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}>
        <Avatar name={user.name} />
      </Touchable>
    </>
  );

  const month = data.months.at(-1);
  return (
    <View style={{ flex: 1 }}>
      <Scaffold leading={top} actions={topActions} largeTitle={null} bottomInset={96} onScrollY={(y) => setExtended(y < 80)} refreshing={data.loading && data.loaded} onRefresh={() => { void data.refresh(); void data.syncUsage(); void loadExtras(); }}>
        <Text variant="headlineMedium" style={{ marginHorizontal: 4, marginBottom: 16 }}>Olá, {user.name.split(' ')[0]}</Text>
        <StatusBanner offline={data.offline} pending={data.pendingOps.length} syncing={data.syncing} />
        <SmsDetections compact />
        {!data.loaded ? (
          data.error ? <EmptyState icon={data.offline ? 'cloudOff' : 'error'} title={data.offline ? 'Sem ligação' : 'Não foi possível carregar'} body={data.error.message} action="Tentar novamente" onAction={() => void data.refresh()} /> : <LoadingBlock />
        ) : !active ? (
          <EmptyState testID="home-empty" icon="package" title="Sem pacote ativo" body="Regista o pacote que ativaste para começar a medir." action="Registar pacote" onAction={() => navigation.navigate('Catalog')} />
        ) : (
          <ActiveContent onPlan={() => setPlan(true)} navigation={navigation} apps={apps} />
        )}
        <SmsPrompt />
        {insights.length ? (
          <>
            <SectionHeader title="Para ti" action={<Button label="Ver tudo" size="small" variant="text" onPress={() => navigation.navigate('Insights')} style={{ height: 32 }} />} />
            <ListGroup>
              {insights.slice(0, 2).map((i) => (
                <ListItem key={i.id} leading={<LeadingIcon name={(i.icon as never) ?? 'bulb'} tone={i.tone} />} title={i.title} subtitle={i.body} onPress={() => navigation.navigate('Insights')} />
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

function ActiveContent({ onPlan, navigation, apps }: { onPlan: () => void; navigation: TabScreenProps<'Home'>['navigation']; apps: AppsUsage | null }) {
  const { colors } = useTheme();
  const gb = useGb();
  const now = useNow(1000);
  useAppMeta(apps?.apps.map((a) => a.packageName) ?? []);
  const register = useRegisterPackage();
  const catalog = useCatalogStore((s) => s.catalog);
  const r = useActiveRecord()!;
  const p = usePackage(r.packageId);
  const [renewing, setRenewing] = useState(false);
  const wig = useRef(new Animated.Value(0)).current;
  const ms = r.expiresAt ? r.expiresAt - now : Number.POSITIVE_INFINITY;
  const soon = ms < DAY && r.freeGb > 0.05;
  useEffect(() => {
    if (!soon) return;
    const l = Animated.loop(Animated.sequence([Animated.delay(1400), ...[1, -1, 1, -1, 0].map((v) => Animated.timing(wig, { toValue: v, duration: 90, useNativeDriver: true }))]));
    l.start();
    return () => l.stop();
  }, [soon, wig]);
  if (!p) return <LoadingBlock rows={1} />;
  const used = r.usedGb;
  const free = r.freeGb;
  const pct = Math.round((used / p.gb) * 100);
  const left = r.expiresAt ? (ms < DAY ? `${Math.max(1, Math.round(ms / HOUR))} h` : `${Math.round(ms / DAY)} d`) : '∞';
  const elapsedDays = Math.max(1 / 24, (now - r.activatedAt) / DAY);
  const pace = used / elapsedDays;
  const totalDays = p.unlimitedValidity ? null : p.hours ? p.hours / 24 : p.days!;
  const ideal = totalDays ? p.gb / totalDays : null;
  const op = operatorOf(catalog, p.operator);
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
      <Card testID="pkg-card" color="primaryContainer" onPress={r.pending ? () => snackbar('A aguardar ligação para sincronizar') : () => navigation.navigate('PackageDetail', { id: r.id })}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View>
            <Text variant="labelMedium" color="onPrimaryContainer" style={{ opacity: 0.75 }}>{(op?.name ?? '').toUpperCase()} · {r.pending ? 'POR SINCRONIZAR' : 'ATIVO'}</Text>
            <Text variant="titleLarge" color="onPrimaryContainer">{p.name}</Text>
          </View>
          <Tag label={left} icon="schedule" tone="neutral" style={{ backgroundColor: colors.surfaceContainerLowest }} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 14 }}>
          <WavyRing percent={pct} size={150} stroke={12} track="surfaceContainerLowest">
            <Text variant="displaySmall" color="onPrimaryContainer" tabular>{free >= 1 ? fmt(free, 1) : fmt(Math.round(free * 1024))}</Text>
            <Text variant="labelMedium" color="onPrimaryContainer">{free >= 1 ? 'GB' : 'MB'} livres</Text>
          </WavyRing>
          <View style={{ flex: 1 }}>
            <KeyValue k="Usado" v={gb(used)} color={colors.onPrimaryContainer} />
            <KeyValue k="Pago" v={`${p.price} MZN`} color={colors.onPrimaryContainer} />
            <KeyValue k="Custo/GB" v={r.costPerUsedGb ? fmt(r.costPerUsedGb, 2) : '—'} color={colors.onPrimaryContainer} />
            <KeyValue k="Aproveit." v={`${pct}%`} color={colors.onPrimaryContainer} />
          </View>
        </View>
      </Card>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
        <Button testID="renew" label="Renovei agora" icon="refresh" variant="tonal" style={{ flex: 1 }} loading={renewing} onPress={async () => { setRenewing(true); await register(r.packageId, Date.now(), 'replace', 'renew'); setRenewing(false); }} />
        <Button label="Outro" icon="add" variant="outlined" style={{ flex: 1 }} onPress={() => navigation.navigate('Catalog')} />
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
      <SectionHeader title="Mais consumo neste pacote" action={<Button label="Ver tudo" size="small" variant="text" onPress={() => navigation.navigate('Usage')} style={{ height: 32 }} />} />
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
