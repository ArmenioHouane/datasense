import { APP_VERSION } from '@/config/appInfo';
import React, { useState } from 'react';
import { Platform, Share, View } from 'react-native';
import { isLocalUrl, useServerStore } from '@/rn/server';
import { BottomSheet, Button, ChipRow, FilterChip, LeadingIcon, ListGroup, ListItem, Text, TextField, type IconName } from '@/components';
import { ApiError } from '@/api/client';
import { api } from '@/rn/api';
import { useAction } from '@/rn/resource';
import { snackbar } from '@/store/snackbar';

const KINDS = [
  { key: 'idea', label: 'Ideia' },
  { key: 'bug', label: 'Erro' },
  { key: 'prices', label: 'Preços errados' },
  { key: 'other', label: 'Outro' },
] as const;

/** Feedback — enviado ao servidor; no modo local (sem servidor) abre a partilha do Android para o enviares por WhatsApp/email. */
export function FeedbackSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [kind, setKind] = useState<(typeof KINDS)[number]['key']>('idea');
  const [msg, setMsg] = useState('');
  const local = isLocalUrl(useServerStore((s) => s.url));
  const send = useAction(
    async () => {
      if (!local) return api.me.feedback(kind, msg.trim(), APP_VERSION);
      const label = KINDS.find((k) => k.key === kind)!.label;
      const r = await Share.share({ message: `DataSense ${APP_VERSION} (${Platform.OS})\n[${label}] ${msg.trim()}` });
      if (r.action === Share.dismissedAction) throw new ApiError(0, 'CANCELLED', 'Envio cancelado');
      return { ok: true };
    },
    snackbar,
    { success: local ? 'Obrigado pelo feedback!' : 'Obrigado! Feedback enviado' },
  );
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
      {local ? <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginBottom: 8 }}>Vais escolher como enviar (WhatsApp, email…). Nada é enviado automaticamente.</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Cancelar" variant="outlined" style={{ flex: 1 }} onPress={onClose} />
        <Button testID="fb-send" label={local ? 'Partilhar' : 'Enviar'} icon="send" style={{ flex: 2 }} loading={send.busy} disabled={msg.trim().length < 3} onPress={async () => { if (await send.run()) { setMsg(''); onClose(); } }} />
      </View>
    </BottomSheet>
  );
}

export function NewsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const local = isLocalUrl(useServerStore((s) => s.url));
  const items: [IconName, string][] = [
    ['person', local ? 'Os teus dados ficam só neste telemóvel; exporta o histórico quando quiseres' : 'Conta própria: histórico guardado e disponível noutro telemóvel'],
    ['sync', local ? 'Funciona sem rede' : 'Funciona sem rede e sincroniza quando a ligação volta'],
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
