import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, ExpressiveShape, Icon, Scaffold, Text, TextField } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { useAction } from '@/rn/resource';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';
import { ServerLink } from './ServerSheet';

export function LoginScreen({ navigation }: RootScreenProps<'Login'>) {
  const { colors } = useTheme();
  const login = useSessionStore((s) => s.login);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const act = useAction((p: string, pw: string) => login(p, pw), snackbar);
  const invalid = act.error?.code === 'INVALID_CREDENTIALS' ? act.error.message : null;
  const canSubmit = phone.replace(/\D/g, '').length >= 9 && password.length > 0;
  return (
    <Scaffold back fixedTitle background={colors.surfaceContainerLow}>
      <ExpressiveShape shape="cookie9" size={72} color="primary" style={{ marginLeft: 4, marginBottom: 20 }}>
        <Icon name="data" size={36} color={colors.onPrimary} filled />
      </ExpressiveShape>
      <Text variant="headlineMedium" style={{ marginHorizontal: 4 }}>Entrar no DataSense</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginHorizontal: 4, marginTop: 6, marginBottom: 24 }}>Usa o número de telemóvel com que criaste a conta.</Text>
      <TextField testID="login-phone" label="Número de telemóvel" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" placeholder="84 123 4567" error={act.fieldError('phone')} />
      <TextField testID="login-password" label="Palavra-passe" value={password} onChangeText={setPassword} password autoComplete="current-password" error={invalid ?? act.fieldError('password')} onSubmitEditing={() => canSubmit && void act.run(phone, password)} />
      <Button testID="login-submit" label="Entrar" fullWidth loading={act.busy} disabled={!canSubmit} onPress={() => void act.run(phone, password)} style={{ marginTop: 8 }} />
      <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 20 }}>
        <Text variant="bodyMedium" color="onSurfaceVariant">Ainda não tens conta?</Text>
        <Button testID="login-to-register" label="Criar conta" variant="text" size="small" onPress={() => navigation.replace('Register')} />
      </View>
      <ServerLink />
    </Scaffold>
  );
}
