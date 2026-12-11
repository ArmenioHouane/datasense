import React, { useState } from 'react';
import { View } from 'react-native';
import { BottomSheet, Button, ChipRow, FilterChip, LeadingIcon, ListGroup, ListItem, Text, TextField, type IconName } from '@/components';
import { api } from '@/rn/api';
import { useAction } from '@/rn/resource';
import { snackbar } from '@/store/snackbar';

const KINDS = [
  { key: 'idea', label: 'Ideia' },
  { key: 'bug', label: 'Erro' },
  { key: 'prices', label: 'Preços errados' },
  { key: 'other', label: 'Outro' },
] as const;

/** Feedback — guardado no servidor. */
export function FeedbackSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [kind, setKind] = useState<(typeof KINDS)[number]['key']>('idea');
  const [msg, setMsg] = useState('');
  const send = useAction(() => api.me.feedback(kind, msg.trim(), '1.0.0'), snackbar, { success: 'Obrigado! Feedback enviado' });
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text variant="titleLarge" style={{ marginBottom: 4 }}>Ajuda e feedback</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginBottom: 14 }}>Diz-nos o que melhorar ou que preço mudou</Text>
      <ChipRow style={{ marginBottom: 18, marginHorizontal: -20 }}>
        {KINDS.map((k) => (
          <FilterChip key={k.key} testID={`fb-${k.key}`} label={k.label} selected={kind === k.key} onPress={() => setKind(k.key)} />
        ))}
      </ChipRow>
      <TextField testID="fb-message" label="Mensagem" value={msg} onChangeText={setMsg} multiline numberOfLines={3} maxLength={2000} placeholder="Ex.: o preço do Diário 20 mudou…" style={{ minHeight: 72 }} error={send.fieldError('message')} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Cancelar" variant="outlined" style={{ flex: 1 }} onPress={onClose} />
        <Button testID="fb-send" label="Enviar" icon="send" style={{ flex: 2 }} loading={send.busy} disabled={msg.trim().length < 3} onPress={async () => { if (await send.run()) { setMsg(''); onClose(); } }} />
      </View>
    </BottomSheet>
  );
}

export function NewsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const items: [IconName, string][] = [
    ['person', 'Conta própria: histórico guardado e disponível noutro telemóvel'],
    ['sync', 'Funciona sem rede e sincroniza quando a ligação volta'],
    ['balance', 'Conciliação com o saldo real da operadora'],
    ['grid', 'Mapa de horas com o consumo medido no telemóvel'],
    ['notificationsActive', 'Alertas de expiração agendados no telemóvel'],
  ];
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text variant="titleLarge" style={{ marginBottom: 12 }}>Novidades da 1.0</Text>
      <ListGroup>
        {items.map(([i, t]) => (
          <ListItem key={t} leading={<LeadingIcon name={i} />} title={<Text variant="bodyLarge">{t}</Text>} />
        ))}
      </ListGroup>
      <Button label="Fechar" fullWidth onPress={onClose} />
    </BottomSheet>
  );
}
