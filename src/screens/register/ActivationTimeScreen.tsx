import React, { useRef, useState } from 'react';
import { Animated, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { BottomActionBar, Button, Card, ChipRow, ExpressiveShape, FilterChip, Icon, ListGroup, ListItem, LeadingIcon, LoadingBlock, Scaffold, Steps, Switch, Text, Timeline, Touchable } from '@/components';
import { ApiError } from '@/api/client';
import { MONTH, WEEKDAY, dateTime, expiresAt, timeLeft, validity, volume, DAY } from '@/domain/format';
import { useRegisterPackage } from '@/hooks/useRegister';
import { api } from '@/rn/api';
import { operatorOf, usePackage, useCatalogStore } from '@/store/catalog';
import { useDataStore } from '@/store/data';
import { useRegisterDraft } from '@/store/register';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';
import { TimeDial } from './TimeDial';
import { ConfirmSheet } from './ConfirmSheet';

/** Registo 2/3 — só a hora de ativação; validade e expiração vêm do catálogo. */
export function ActivationTimeScreen({ navigation }: RootScreenProps<'ActivationTime'>) {
  const { colors } = useTheme();
  const d = useRegisterDraft();
  const p = usePackage(d.packageId);
  const catalog = useCatalogStore((s) => s.catalog);
  const alertsOn = useSessionStore((s) => s.settings?.alerts.h24 ?? true);
  const updateSettings = useSessionStore((s) => s.updateSettings);
  const refresh = useDataStore((s) => s.refresh);
  const register = useRegisterPackage();
  const [mode, setMode] = useState<'h' | 'm'>('h');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const shake = useRef(new Animated.Value(0)).current;

  if (!p) return <Scaffold back title="Hora de ativação" fixedTitle><LoadingBlock /></Scaffold>;
  const v = volume(p);
  const act = new Date(d.activatedAt);
  const exp = expiresAt(p, d.activatedAt);
  const now = Date.now();
  const err = d.activatedAt > now + 5 * 60_000 ? 'A hora não pode ser no futuro' : d.activatedAt < now - 60 * DAY ? 'Máximo de 60 dias atrás' : null;
  const days = Array.from({ length: 10 }, (_, i) => new Date(now - i * DAY));
  const setTime = (h: number | null, m: number | null) => {
    const n = new Date(d.activatedAt);
    if (h != null) n.setHours(h);
    if (m != null) n.setMinutes(m);
    d.setActivatedAt(n.getTime());
  };
  const review = () => {
    if (err) {
      Animated.sequence([10, -10, 7, -7, 0].map((x) => Animated.timing(shake, { toValue: x, duration: 60, useNativeDriver: true }))).start();
      snackbar(err);
      return;
    }
    setConfirm(true);
  };
  const confirmed = async (m: Parameters<typeof register>[2]) => {
    setBusy(true);
    try {
      if (d.editingId) {
        await api.records.update(d.editingId, d.activatedAt);
        await refresh();
        setConfirm(false);
        d.prefill({ editingId: null });
        navigation.goBack();
        snackbar('Hora de ativação corrigida');
      } else {
        const ok = await register(p.id, d.activatedAt, m, d.source);
        if (ok) setConfirm(false);
      }
    } catch (e) {
      snackbar(e instanceof ApiError ? e.message : 'Não foi possível guardar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Scaffold back title={d.editingId ? 'Corrigir hora' : 'Hora de ativação'} fixedTitle bottomInset={110}>
        <Steps total={3} current={1} />
        <Card color="primaryContainer" style={{ flexDirection: 'row', gap: 14, alignItems: 'center', padding: 16, paddingHorizontal: 18 }}>
          <ExpressiveShape shape="cookie9" size={56} color="primary">
            <Text variant="labelLarge" emphasized color="onPrimary" align="center" style={{ lineHeight: 16 }}>
              {v.value}
              {'\n'}
              <Text variant="labelSmall" color="onPrimary" style={{ fontSize: 10 }}>{v.unit}</Text>
            </Text>
          </ExpressiveShape>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text variant="titleMedium" color="onPrimaryContainer">{p.name}</Text>
            <Text variant="bodySmall" color="onPrimaryContainer">{operatorOf(catalog, p.operator)?.name} · {validity(p)} · {p.price} MZN</Text>
          </View>
          {!d.editingId ? <Button label="Mudar" variant="text" size="small" onPress={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('Catalog'))} /> : null}
        </Card>
        <ChipRow style={{ marginBottom: 12 }}>
          {days.map((day, i) => {
            const on = day.getDate() === act.getDate() && day.getMonth() === act.getMonth();
            return <FilterChip key={i} testID={`day-${i}`} label={i === 0 ? 'Hoje' : i === 1 ? 'Ontem' : `${WEEKDAY[day.getDay()]} ${day.getDate()} ${MONTH[day.getMonth()]}`} selected={on} onPress={() => { const n = new Date(d.activatedAt); n.setFullYear(day.getFullYear(), day.getMonth(), day.getDate()); d.setActivatedAt(n.getTime()); }} />;
          })}
        </ChipRow>
        <Card style={{ paddingBottom: 22 }}>
          <Text variant="labelMedium" color="onSurfaceVariant" style={{ marginBottom: 14 }}>INDICA A HORA</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 22 }}>
            {(['h', 'm'] as const).map((k, i) => (
              <React.Fragment key={k}>
                {i === 1 ? <Text style={{ fontSize: 48, lineHeight: 64 }}>:</Text> : null}
                <Touchable testID={`tbox-${k}`} accessibilityRole="button" accessibilityLabel={k === 'h' ? 'Horas' : 'Minutos'} onPress={() => setMode(k)} style={{ flex: 1, height: 80, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: mode === k ? colors.primaryContainer : colors.surfaceContainerHigh }}>
                  <Text style={{ fontSize: 57, lineHeight: 64 }} color={mode === k ? 'onPrimaryContainer' : 'onSurface'} tabular>{String(k === 'h' ? act.getHours() : act.getMinutes()).padStart(2, '0')}</Text>
                </Touchable>
              </React.Fragment>
            ))}
          </View>
          <TimeDial mode={mode} value={mode === 'h' ? act.getHours() : act.getMinutes()} onSelect={(val) => { if (mode === 'h') { setTime(val, null); setMode('m'); } else setTime(null, val); }} />
        </Card>
        <Card color="warningContainer">
          <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
            <Icon name="event" filled color="onWarningContainer" size={26} />
            <View style={{ flex: 1 }}>
              <Text variant="bodySmall" color="onWarningContainer">Expira (regra do catálogo)</Text>
              <Text variant="titleMedium" color="onWarningContainer" tabular>{exp ? dateTime(exp) : 'Sem validade'}</Text>
              <Text testID="time-status" variant="bodySmall" color={err ? 'error' : 'onWarningContainer'} emphasized={!!err}>{err ?? (exp ? (exp <= now ? 'Já expirou — fica só no histórico' : timeLeft(exp - now)) : 'O saldo não expira')}</Text>
            </View>
          </View>
          {exp && !err ? <Timeline start={d.activatedAt} end={exp} /> : null}
        </Card>
        <ListGroup>
          <ListItem leading={<LeadingIcon name="alarm" />} title="Lembrar antes de expirar" subtitle="24 h antes (Definições › Alertas)" trailing={<Switch value={alertsOn} onValueChange={(on) => void updateSettings({ alerts: { h24: on } })} accessibilityLabel="Lembrar antes de expirar" />} />
        </ListGroup>
      </Scaffold>
      <BottomActionBar>
        <Animated.View style={{ flex: 1, transform: [{ translateX: shake }] }}>
          <Button testID="review" label={d.editingId ? 'Rever e guardar' : 'Rever e registar'} icon="check" fullWidth onPress={review} />
        </Animated.View>
      </BottomActionBar>
      <ConfirmSheet visible={confirm} onClose={() => setConfirm(false)} pkg={p} activatedAt={d.activatedAt} editing={!!d.editingId} busy={busy} onConfirm={(m) => void confirmed(m)} />
    </View>
  );
}
