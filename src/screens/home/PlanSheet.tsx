import React, { useState } from 'react';
import { View } from 'react-native';
import { BottomSheet, Button, LeadingIcon, LinearProgress, ListGroup, ListItem, Text, type IconName, type Tone } from '@/components';
import { fmt, hhmm } from '@/domain/format';
import { useGb } from '@/hooks';
import { scheduleSnooze } from '@/native/notifications';
import { snoozeTime } from '@/native/alerts';
import { snackbar } from '@/store/snackbar';

/** Sugestões para gastar o saldo antes de expirar (estimativas típicas de volume). */
const SPEND_PLAN: { id: string; icon: IconName; tone: Tone; title: string; sub: string; mb: number }[] = [
  { id: 'updates', icon: 'update', tone: 'success', title: 'Atualizar apps', sub: 'Play Store › Gerir apps', mb: 450 },
  { id: 'offline', icon: 'movie', tone: 'error', title: 'Vídeos offline', sub: 'YouTube · para a semana', mb: 1200 },
  { id: 'backup', icon: 'photos', tone: 'secondary', title: 'Backup do WhatsApp', sub: 'Definições › Conversas', mb: 600 },
];

export function PlanSheet({ visible, onClose, freeGb, expiresAt, packageName }: { visible: boolean; onClose: () => void; freeGb: number; expiresAt: number; packageName: string }) {
  const gb = useGb();
  const [sel, setSel] = useState<string[]>([]);
  const totalGb = SPEND_PLAN.filter((x) => sel.includes(x.id)).reduce((s, x) => s + x.mb, 0) / 1024;
  const over = totalGb > freeGb;
  const remindAt = snoozeTime(Date.now());
  const remindLabel = remindAt < expiresAt ? `Lembrar às ${hhmm(remindAt)}` : 'Lembrar mais tarde';
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text variant="titleLarge" style={{ marginBottom: 4 }}>Aproveita o saldo antes de expirar</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginBottom: 16 }}>Tens {gb(freeGb)} até às {hhmm(expiresAt)}. Toca para planear.</Text>
      <ListGroup>
        {SPEND_PLAN.map((x) => (
          <ListItem key={x.id} testID={`plan-${x.id}`} selected={sel.includes(x.id)} chevron={false} onPress={() => setSel((s) => (s.includes(x.id) ? s.filter((k) => k !== x.id) : [...s, x.id]))} leading={<LeadingIcon name={x.icon} tone={x.tone} />} title={x.title} subtitle={<Text variant="bodySmall" color="onSurfaceVariant">{x.sub}</Text>} trailing={<Text variant="bodyMedium" color="onSurfaceVariant" tabular>{x.mb >= 1000 ? `${fmt(x.mb / 1000, 1)} GB` : `${x.mb} MB`}</Text>} />
        ))}
      </ListGroup>
      <View style={{ marginHorizontal: 4, marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
          <Text variant="bodySmall" color="onSurfaceVariant">Plano</Text>
          <Text variant="labelLarge" color={over ? 'error' : 'onSurface'} tabular>{gb(totalGb)} de {gb(freeGb)}{over ? ' · excede' : ''}</Text>
        </View>
        <LinearProgress wavy percent={Math.min(100, (totalGb / Math.max(freeGb, 0.01)) * 100)} color={over ? 'error' : 'success'} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Fechar" variant="outlined" style={{ flex: 1 }} onPress={onClose} />
        <Button
          testID="plan-ok"
          label={remindLabel}
          icon="alarm"
          style={{ flex: 2 }}
          onPress={async () => {
            onClose();
            await scheduleSnooze(`${gb(freeGb)} expiram às ${hhmm(expiresAt)}`, `Do teu ${packageName}. Toca para ver como aproveitar.`, 'datasense://home').catch(() => undefined);
            snackbar(`Lembrete às ${hhmm(remindAt)}`);
          }}
        />
      </View>
    </BottomSheet>
  );
}
