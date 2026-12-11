import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, ConnectedButtonGroup, Scaffold, Text, TextField } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import type { OperatorId } from '@/api/types';
import { useAction } from '@/rn/resource';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';
import { ServerLink } from './ServerSheet';

const OPS: { key: OperatorId; label: string }[] = [
  { key: 'vodacom', label: 'Vodacom' },
  { key: 'movitel', label: 'Movitel' },
  { key: 'tmcel', label: 'Tmcel' },
];

export function RegisterScreen({ navigation }: RootScreenProps<'Register'>) {
  const { colors } = useTheme();
  const register = useSessionStore((s) => s.register);
  const [f, setF] = useState({ name: '', phone: '', password: '', email: '', operator: 'vodacom' as OperatorId });
  const act = useAction(() => register({ ...f, email: f.email.trim() || undefined }), snackbar);
  const err = (k: string) => act.fieldError(k);
  const taken = act.error?.code === 'PHONE_TAKEN' ? act.error.message : null;
  const pwHint = f.password && (f.password.length < 8 || !/\d/.test(f.password) || !/[A-Za-zÀ-ÿ]/.test(f.password)) ? 'Mínimo 8 caracteres, com letras e números' : null;
  return (
    <Scaffold back fixedTitle title="Criar conta" background={colors.surfaceContainerLow}>
      <Text variant="headlineMedium" style={{ marginHorizontal: 4 }}>Cria a tua conta</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginHorizontal: 4, marginTop: 6, marginBottom: 24 }}>O teu histórico de pacotes fica guardado e disponível noutro telemóvel.</Text>
      <TextField testID="reg-name" label="Nome" value={f.name} onChangeText={(name) => setF({ ...f, name })} autoCapitalize="words" autoComplete="name" error={err('name')} />
      <TextField testID="reg-phone" label="Número de telemóvel" value={f.phone} onChangeText={(phone) => setF({ ...f, phone })} keyboardType="phone-pad" autoComplete="tel" placeholder="84 123 4567" error={taken ?? err('phone')} />
      <TextField testID="reg-password" label="Palavra-passe" value={f.password} onChangeText={(password) => setF({ ...f, password })} password autoComplete="new-password" error={err('password')} helper={pwHint ?? 'Mínimo 8 caracteres, com letras e números'} />
      <TextField testID="reg-email" label="Email (opcional)" value={f.email} onChangeText={(email) => setF({ ...f, email })} keyboardType="email-address" autoCapitalize="none" autoComplete="email" error={err('email')} />
      <Text variant="labelMedium" color="onSurfaceVariant" style={{ marginLeft: 4, marginBottom: 8, marginTop: 4 }}>OPERADORA PRINCIPAL</Text>
      <ConnectedButtonGroup value={f.operator} onChange={(operator) => setF({ ...f, operator })} options={OPS.map((o) => ({ ...o, testID: `reg-op-${o.key}` }))} />
      <Button testID="reg-submit" label="Criar conta" fullWidth loading={act.busy} disabled={!f.name.trim() || !f.phone.trim() || !!pwHint || !f.password} onPress={() => void act.run()} />
      <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 20 }}>
        <Text variant="bodyMedium" color="onSurfaceVariant">Já tens conta?</Text>
        <Button label="Entrar" variant="text" size="small" onPress={() => navigation.replace('Login')} />
      </View>
      <ServerLink />
    </Scaffold>
  );
}
