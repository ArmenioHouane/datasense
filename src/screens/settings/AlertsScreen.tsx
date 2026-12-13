import React, { useRef, useState } from 'react';
import { Animated, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { Button, Card, LoadingBlock, ExpressiveShape, Icon, LeadingIcon, ListGroup, ListItem, Scaffold, SectionHeader, Slider, Switch, Text, type IconName } from '@/components';
import type { Settings } from '@/api/types';
import { useActiveRecord, useGb } from '@/hooks';
import { usePackage } from '@/store/catalog';
import { showNow } from '@/native/notifications';
import { HAS_NATIVE } from '@/native/device';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';

type AlertKey = keyof Settings['alerts'];
const ROWS: Record<string, { key: AlertKey; icon: IconName; title: string; body: string }[]> = {
  Expiração: [
    { key: 'h24', icon: 'schedule', title: '24 h antes', body: 'Resumo do saldo que vai expirar' },
    { key: 'h3', icon: 'hourglass', title: '3 h antes', body: 'Aviso urgente com atalho “Como aproveitar”' },
    { key: 'suggest', icon: 'spark', title: 'Sugerir como usar o saldo', body: 'Atualizações, vídeos offline, backups' },
  ],
  Ritmo: [
    { key: 'pace', icon: 'trendUp', title: 'Ritmo fora do ideal', body: 'Se vais esgotar cedo ou sobrar muito' },
    { key: 'night', icon: 'moon', title: 'Consumo de madrugada', body: 'Mais de 100 MB entre 0h e 6h' },
    { key: 'renew', icon: 'savings', title: 'Renovação inteligente', body: 'Sugere o pacote ideal antes de renovar' },
  ],
  'Resumos e silêncio': [
    { key: 'weekly', icon: 'event', title: 'Resumo semanal', body: 'Domingo às 19:00' },
    { key: 'quiet', icon: 'bell', title: 'Horas de silêncio', body: '23:00 – 07:00 · alertas antecipados para antes das 23h' },
  ],
};

export function AlertsScreen(_: RootScreenProps<'SettingsAlerts'>) {
  const loaded = useSessionStore((s) => !!s.settings);
  if (!loaded) return <Scaffold back title="Notificações e alertas" largeTitle="Alertas"><LoadingBlock rows={4} /></Scaffold>;
  return <AlertsContent />;
}

function AlertsContent() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const gb = useGb();
  const active = useActiveRecord();
  const pkg = usePackage(active?.packageId);
  const settings = useSessionStore((s) => s.settings)!;
  const update = useSessionStore((s) => s.updateSettings);
  const [pct, setPct] = useState(settings.lowBalancePct);
  const headsUp = useRef(new Animated.Value(-160)).current;
  const pkgGb = pkg?.gb ?? 0;

  const test = async () => {
    const title = active && pkg ? `${gb(active.freeGb)} livres no ${pkg.name}` : 'Teste do DataSense';
    if (await showNow(title, 'As notificações estão a funcionar.', 'datasense://home').catch(() => false)) return snackbar('Notificação enviada');
    // Pré-visualização (web): aviso dentro da app.
    Animated.sequence([Animated.spring(headsUp, { toValue: insets.top + 8, useNativeDriver: true, friction: 8 }), Animated.delay(3200), Animated.timing(headsUp, { toValue: -160, duration: 300, useNativeDriver: true })]).start();
  };

  const section = (title: string) => (
    <View key={title}>
      <SectionHeader title={title} />
      <ListGroup>
        {ROWS[title]!.map((r) => (
          <ListItem key={r.key} leading={<LeadingIcon name={r.icon} />} title={r.title} subtitle={r.body} trailing={<Switch testID={`al-${r.key}`} value={settings.alerts[r.key]} onValueChange={(v) => void update({ alerts: { [r.key]: v } })} accessibilityLabel={r.title} />} />
        ))}
      </ListGroup>
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Scaffold back title="Notificações e alertas" largeTitle="Alertas" subtitle="Agendados no telemóvel; funcionam sem internet.">
        {section('Expiração')}
        <SectionHeader title="Saldo" />
        <Card>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text variant="titleMedium">Avisar quando o saldo baixar de</Text>
            <Text testID="lim-value" variant="titleLarge" color="primary" tabular>{pct}%</Text>
          </View>
          <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginBottom: 18 }}>{pkgGb ? `≈ ${gb((pkgGb * pct) / 100)} no pacote atual` : 'Aplica-se ao pacote ativo'}</Text>
          <Slider testID="slider" value={pct} min={5} max={50} step={5} onChange={setPct} onCommit={(v) => void update({ lowBalancePct: v })} format={(v) => `${v}%`} accessibilityLabel="Limiar de saldo" />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text variant="bodySmall" color="onSurfaceVariant">5%</Text>
            <Text variant="bodySmall" color="onSurfaceVariant">50%</Text>
          </View>
        </Card>
        {section('Ritmo')}
        {section('Resumos e silêncio')}
        <Button testID="test-notif" label="Enviar notificação de teste" icon="notificationsActive" variant="tonal" fullWidth onPress={() => void test()} />
        {!HAS_NATIVE ? <Text variant="bodySmall" color="onSurfaceVariant" align="center" style={{ marginTop: 10 }}>Pré-visualização: as notificações reais existem na app Android.</Text> : null}
      </Scaffold>
      <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 10, right: 10, top: 0, transform: [{ translateY: headsUp }], backgroundColor: colors.surfaceContainerHigh, borderRadius: 24, padding: 14, paddingHorizontal: 16, flexDirection: 'row', gap: 12, elevation: 8, shadowColor: colors.shadow, shadowOpacity: 0.25, shadowRadius: 14 }}>
        <ExpressiveShape shape="cookie9" size={36} color="primary"><Icon name="data" filled size={20} color={colors.onPrimary} /></ExpressiveShape>
        <View style={{ flex: 1 }}>
          <Text variant="bodySmall" color="onSurfaceVariant">DataSense · agora</Text>
          <Text variant="titleSmall">{active && pkg ? `${gb(active.freeGb)} livres no ${pkg.name}` : 'Teste do DataSense'}</Text>
          <Text variant="bodyMedium" color="onSurfaceVariant">As notificações estão a funcionar.</Text>
        </View>
      </Animated.View>
    </View>
  );
}
