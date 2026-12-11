import React, { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { BottomSheet, Button, ConnectedButtonGroup, Icon, ListGroup, ListItem, Steps, Text, Timeline } from '@/components';
import { ApiError } from '@/api/client';
import type { DataPackage, PackageRecord, RegisterMode } from '@/api/types';
import { dateTime, expiresAt, pricePerGb, relativeDay, volumeLabel } from '@/domain/format';
import { useGb } from '@/hooks';
import { api } from '@/rn/api';
import { operatorOf, pkgMap, useCatalogStore } from '@/store/catalog';
import { useVisibleRecords } from '@/store/data';

type Props = { visible: boolean; onClose: () => void; pkg: DataPackage; activatedAt: number; editing: boolean; busy: boolean; onConfirm: (mode: RegisterMode) => void };

/** Registo 3/3 — rever; o servidor indica se há conflito com um pacote ativo (acumular/substituir). */
export function ConfirmSheet({ visible, onClose, pkg, activatedAt, editing, busy, onConfirm }: Props) {
  const { colors } = useTheme();
  const gb = useGb();
  const catalog = useCatalogStore((s) => s.catalog);
  const records = useVisibleRecords();
  const [conflict, setConflict] = useState<PackageRecord | null>(null);
  const [checking, setChecking] = useState(false);
  const [mode, setMode] = useState<RegisterMode>('new');

  useEffect(() => {
    if (!visible || editing) return;
    let alive = true;
    setChecking(true);
    api.records
      .check(pkg.id, activatedAt)
      .then((r) => alive && (setConflict(r.conflict), setMode(r.conflict ? 'accumulate' : 'new')))
      .catch((e: unknown) => {
        if (!alive) return;
        // Sem rede: verificação local com o histórico em cache.
        if (e instanceof ApiError && (e.kind === 'network' || e.kind === 'timeout')) {
          const map = catalog ? pkgMap(catalog) : null;
          const c = records.find((r) => r.status === 'active' && map?.get(r.packageId)?.operator === pkg.operator && (r.expiresAt == null || r.expiresAt > activatedAt)) ?? null;
          setConflict(c);
          setMode(c ? 'accumulate' : 'new');
        }
      })
      .finally(() => alive && setChecking(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, pkg.id, activatedAt, editing]);

  const exp = expiresAt(pkg, activatedAt);
  const rows: [string, string][] = [
    ['Operadora', operatorOf(catalog, pkg.operator)?.name ?? pkg.operator],
    ['Volume', volumeLabel(pkg)],
    ['Preço', `${pkg.price} MZN · ${pricePerGb(pkg)} MZN/GB`],
    ['Ativado', dateTime(activatedAt)],
    ['Expira', exp ? dateTime(exp) : 'Sem validade'],
  ];
  const cpkg = conflict && catalog ? pkgMap(catalog).get(conflict.packageId) : null;
  return (
    <BottomSheet visible={visible} onClose={onClose} testID="confirm-sheet">
      <Steps total={3} current={2} />
      <Text variant="headlineSmall" align="center">{editing ? 'Confirmar alteração' : 'Confirmar registo'}</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" align="center" style={{ marginTop: 4, marginBottom: 16 }}>Passo 3 de 3 · revê antes de guardar</Text>
      <ListGroup>
        {rows.map(([k, v]) => (
          <ListItem key={k} minHeight={48} title={<Text variant="bodyMedium" color="onSurfaceVariant">{k}</Text>} trailing={<Text variant="labelLarge" tabular>{v}</Text>} />
        ))}
      </ListGroup>
      {exp ? <Timeline start={activatedAt} end={exp} /> : null}
      {checking ? (
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', marginBottom: 12, marginLeft: 4 }}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text variant="bodySmall" color="onSurfaceVariant">A verificar pacotes ativos…</Text>
        </View>
      ) : null}
      {conflict && cpkg ? (
        <View testID="conflict" style={{ backgroundColor: colors.warningContainer, borderRadius: 28, padding: 16, marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Icon name="error" color="onWarningContainer" filled />
            <View style={{ flex: 1 }}>
              <Text variant="titleMedium" color="onWarningContainer">Já tens um {cpkg.name} ativo</Text>
              <Text variant="bodySmall" color="onWarningContainer">{gb(conflict.freeGb)} livres até {conflict.expiresAt ? relativeDay(conflict.expiresAt) : '—'}. Como registar?</Text>
            </View>
          </View>
          <ConnectedButtonGroup style={{ marginTop: 12, marginBottom: 0 }} value={mode === 'replace' ? 'replace' : 'accumulate'} onChange={(m) => setMode(m)} options={[{ key: 'accumulate', label: 'Acumular saldo', testID: 'cf-acum' }, { key: 'replace', label: 'Substituir', testID: 'cf-subst' }]} />
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Editar" variant="outlined" style={{ flex: 1 }} onPress={onClose} />
        <Button testID="confirm" label={editing ? 'Guardar' : 'Registar'} icon="check" style={{ flex: 2 }} loading={busy} disabled={checking} onPress={() => onConfirm(mode)} />
      </View>
    </BottomSheet>
  );
}
