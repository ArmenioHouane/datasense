import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Avatar, BottomSheet, Button, Text, TextField } from '@/components';
import { useAction } from '@/rn/resource';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';

/** Editar perfil (nome, email) — gravado na conta. */
export function EditProfileSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const user = useSessionStore((s) => s.user)!;
  const updateProfile = useSessionStore((s) => s.updateProfile);
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email ?? '');
  const act = useAction(() => updateProfile({ name: name.trim(), email: email.trim() || null }), snackbar, { success: 'Perfil atualizado' });
  useEffect(() => {
    if (visible) {
      setName(user.name);
      setEmail(user.email ?? '');
    }
  }, [visible, user]);
  const localErr = !name.trim() ? 'Indica o teu nome' : null;
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text variant="titleLarge" style={{ marginBottom: 16 }}>Editar perfil</Text>
      <View style={{ alignItems: 'center', marginBottom: 18 }}>
        <Avatar name={name || '?'} size={72} />
      </View>
      <TextField testID="pf-name" label="Nome" value={name} onChangeText={setName} autoCapitalize="words" error={act.fieldError('name') ?? (act.error ? localErr : null)} />
      <TextField testID="pf-email" label="Email (opcional)" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" error={act.fieldError('email')} />
      <TextField label="Número" value={user.phoneMasked} readOnly helper="O número identifica a conta e não pode ser alterado." />
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
        <Button label="Cancelar" variant="outlined" style={{ flex: 1 }} onPress={onClose} />
        <Button testID="pf-save" label="Guardar" style={{ flex: 2 }} loading={act.busy} disabled={!!localErr} onPress={async () => (await act.run()) && onClose()} />
      </View>
    </BottomSheet>
  );
}
