import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { Button, Card, Icon, IconButton, LeadingIcon, ListGroup, ListItem, Radio, SectionHeader, Switch, Text } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { dateTime, formatGb, volumeLabel } from '@/domain/format';
import { HAS_NATIVE } from '@/native/device';
import { pkgMap, packageNotes, useCatalogStore } from '@/store/catalog';
import { useSmsStore } from '@/store/sms';
import { assistantReachable } from '@/rn/assistant';
import type { Detection, Unrecognized } from '@/sms/detect';

/** Convite para ativar a leitura de SMS (Android, uma vez). */
export function SmsPrompt() {
  const enabled = useSmsStore((s) => s.enabled);
  const dismissed = useSmsStore((s) => s.promptDismissed);
  const enable = useSmsStore((s) => s.enable);
  const dismiss = useSmsStore((s) => s.dismissPrompt);
  const [busy, setBusy] = useState(false);
  if (!HAS_NATIVE || enabled || dismissed) return null;
  return (
    <Card testID="sms-prompt" color="tertiaryContainer" style={{ flexDirection: 'row', gap: 14 }}>
      <Icon name="sms" filled color="onTertiaryContainer" />
      <View style={{ flex: 1 }}>
        <Text variant="titleMedium" color="onTertiaryContainer">Registar pacotes pelas SMS</Text>
        <Text variant="bodyMedium" color="onTertiaryContainer" style={{ marginTop: 4 }}>
          O DataSense lê as SMS da operadora e propõe o pacote e o saldo. O texto das SMS nunca sai do telemóvel.
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          <Button testID="sms-enable" label="Ativar" size="small" loading={busy} onPress={async () => { setBusy(true); await enable(); setBusy(false); }} />
          <Button label="Agora não" size="small" variant="text" onPress={dismiss} />
        </View>
      </View>
    </Card>
  );
}

/** Pacotes e saldos encontrados nas SMS, por confirmar. */
export function SmsDetections({ compact }: { compact?: boolean }) {
  const detections = useSmsStore((s) => s.detections);
  if (!detections.length) return null;
  return (
    <View testID="sms-detections">
      <SectionHeader title="Nas tuas SMS" />
      {detections.slice(0, compact ? 3 : 10).map((d) => <DetectionCard key={d.key} d={d} />)}
    </View>
  );
}

function DetectionCard({ d }: { d: Detection }) {
  const { colors } = useTheme();
  const catalog = useCatalogStore((s) => s.catalog);
  const accept = useSmsStore((s) => s.accept);
  const dismiss = useSmsStore((s) => s.dismiss);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<string | null>(d.packageId);
  const map = catalog ? pkgMap(catalog) : null;
  const pkg = choice && map ? map.get(choice) : null;
  const activation = d.kind === 'activation';
  const run = async () => {
    setBusy(true);
    await accept(d, choice ?? undefined);
    setBusy(false);
  };
  return (
    <Card testID={`det-${d.sms.id}`} padding={16} style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <LeadingIcon name={activation ? 'package' : 'balance'} tone={activation ? 'primary' : 'teal'} />
        <View style={{ flex: 1 }}>
          <Text variant="titleMedium">{activation ? (pkg ? pkg.name : 'Pacote ativado') : `Saldo: ${formatGb(d.remainingGb ?? 0)}`}</Text>
          <Text variant="bodySmall" color="onSurfaceVariant">
            {activation ? `Ativado ${dateTime(d.activatedAt)}` : `${map?.get(d.packageId ?? '')?.name ?? ''} · SMS de ${dateTime(d.sms.date)}`}
            {activation && pkg ? ` · ${volumeLabel(pkg)} · ${pkg.price} MZN` : ''}
          </Text>
          {activation && pkg && packageNotes(pkg).length ? <Text variant="bodySmall" color="tertiary">{packageNotes(pkg).join(' · ')}</Text> : null}
        </View>
        <IconButton icon="close" size={40} accessibilityLabel="Ignorar" onPress={() => dismiss(d)} />
      </View>
      <View style={{ backgroundColor: colors.surfaceContainer, borderRadius: 12, padding: 10 }}>
        <Text variant="bodySmall" color="onSurfaceVariant" numberOfLines={3}>
          {d.sms.sender ? `${d.sms.sender}: ` : ''}
          {d.sms.body}
        </Text>
      </View>
      {activation && !d.packageId && d.candidates.length ? (
        <>
          <Text variant="labelLarge" color="onSurfaceVariant">A SMS não indica o nome. Qual destes?</Text>
          <ListGroup style={{ marginBottom: 0 }}>
            {d.candidates.map((id) => {
              const p = map?.get(id);
              if (!p) return null;
              return <ListItem key={id} testID={`cand-${id}`} minHeight={48} selected={choice === id} chevron={false} onPress={() => setChoice(id)} leading={<Radio selected={choice === id} />} title={p.name} subtitle={packageNotes(p).join(' · ') || `${volumeLabel(p)} · ${p.price} MZN`} />;
            })}
          </ListGroup>
        </>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Ignorar" variant="outlined" size="small" style={{ flex: 1 }} onPress={() => dismiss(d)} />
        <Button testID={`det-accept-${d.sms.id}`} label={activation ? 'Registar' : 'Atualizar saldo'} icon="check" size="small" style={{ flex: 2 }} loading={busy} disabled={activation && !choice} onPress={() => void run()} />
      </View>
    </Card>
  );
}

/** Linha “Ler SMS das operadoras” (permissões e privacidade). Só no Android. */
export function SmsToggleRow({ testID = 'sms-toggle' }: { testID?: string }) {
  const enabled = useSmsStore((s) => s.enabled);
  const permission = useSmsStore((s) => s.permission);
  const enable = useSmsStore((s) => s.enable);
  const disable = useSmsStore((s) => s.disable);
  if (!HAS_NATIVE) return null;
  return (
    <ListGroup>
      <ListItem
        leading={<LeadingIcon name="sms" />}
        title="Ler SMS das operadoras (opcional)"
        subtitle={enabled ? 'Ativo · propõe pacotes e saldos das SMS da Vodacom e Tmcel' : permission === 'denied' ? 'Autorização recusada — podes colar as SMS à mão' : 'Regista pacotes e saldos a partir das SMS. O texto nunca sai do telemóvel.'}
        trailing={<Switch testID={testID} value={enabled} onValueChange={(v) => (v ? void enable() : disable())} accessibilityLabel="Ler SMS das operadoras" />}
      />
    </ListGroup>
  );
}

/**
 * SMS de operadora que o leitor não percebeu. Fica recolhido numa linha discreta; ao abrir, mostra o texto já limpo
 * (sem números, códigos nem nomes) e, se houver relay, deixa pedir ajuda à IA — só quando o utilizador toca.
 */
export function SmsUnrecognized() {
  const list = useSmsStore((s) => s.unrecognized);
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  return (
    <View testID="sms-unrecognized">
      <ListGroup>
        <ListItem
          leading={<LeadingIcon name="help" />}
          title={`${list.length} ${list.length === 1 ? 'SMS que não percebi' : 'SMS que não percebi'}`}
          subtitle={open ? 'O texto mostrado já não tem números nem nomes' : 'Toca para ver e, se quiseres, pedir ajuda'}
          onPress={() => setOpen(!open)}
        />
      </ListGroup>
      {open ? list.slice(0, 5).map((u) => <UnrecognizedCard key={u.key} u={u} />) : null}
    </View>
  );
}

function UnrecognizedCard({ u }: { u: Unrecognized }) {
  const { colors } = useTheme();
  const assist = useSmsStore((s) => s.assist);
  const busy = useSmsStore((s) => s.assisting === u.key);
  const consent = useSmsStore((s) => s.aiConsent);
  const setConsent = useSmsStore((s) => s.setAiConsent);
  const dismiss = useSmsStore((s) => s.dismissUnrecognized);
  const ask = () => {
    if (consent) return void assist(u);
    Alert.alert(
      'Pedir ajuda à IA?',
      'Vai ser enviado o texto abaixo, sem números de telefone, códigos nem nomes. Mais nada sai do telemóvel e podes ignorar a resposta.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Enviar', onPress: () => { setConsent(true); void assist(u); } },
      ],
    );
  };
  return (
    <Card testID={`unrec-${u.key}`} padding={16} style={{ gap: 10 }}>
      <View style={{ backgroundColor: colors.surfaceContainer, borderRadius: 12, padding: 10 }}>
        <Text variant="bodySmall" color="onSurfaceVariant">
          {u.sender ? `${u.sender}: ` : ''}
          {u.body}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Ignorar" variant="outlined" size="small" style={{ flex: 1 }} onPress={() => dismiss(u.key)} />
        {assistantReachable() ? <Button testID={`unrec-ai-${u.date}`} label="Pedir ajuda à IA" icon="spark" size="small" style={{ flex: 2 }} loading={busy} onPress={ask} /> : null}
      </View>
    </Card>
  );
}
