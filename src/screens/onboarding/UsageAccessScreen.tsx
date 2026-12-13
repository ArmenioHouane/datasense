import { APP_VERSION } from '@/config/appInfo';
import React from 'react';
import { View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Button, Card, ExpressiveShape, Icon, ListGroup, ListItem, Scaffold, Switch, Text } from '@/components';
import { HAS_NATIVE, openUsageAccessSettings } from '@/native/device';
import { useDeviceStore } from '@/store/device';
import type { RootScreenProps } from '@/navigation/types';
import { usePermissionState } from './usePermissionState';

/** Acesso de utilização: abre o ecrã do sistema e confirma ao voltar à app. */
export function UsageAccessScreen({ navigation }: RootScreenProps<'UsageAccess'>) {
  const { colors } = useTheme();
  const { state } = usePermissionState();
  const setDev = useDeviceStore((s) => s.set);
  const simulated = useDeviceStore((s) => s.simulated);
  const toggle = () => {
    if (HAS_NATIVE) void openUsageAccessSettings();
    else setDev({ simulated: { ...simulated, usage: !simulated.usage } });
  };
  return (
    <View style={{ flex: 1 }}>
      <Scaffold back={navigation.canGoBack()} largeTitle="Acesso a dados de utilização" bottomInset={110}>
        <ListGroup>
          <ListItem title="DataSense" subtitle={`Versão ${APP_VERSION}`} leading={<ExpressiveShape shape="cookie9" size={40} color="primary"><Icon name="data" size={22} color={colors.onPrimary} filled /></ExpressiveShape>} />
          <ListItem selected title="Permitir acesso de utilização" onPress={toggle} chevron={false} trailing={<Switch testID="usage-switch" value={state.usage} onValueChange={toggle} accessibilityLabel="Permitir acesso de utilização" />} />
        </ListGroup>
        <View style={{ flexDirection: 'row', gap: 12, paddingHorizontal: 16 }}>
          <Icon name="info" size={20} />
          <Text variant="bodyMedium" color="onSurfaceVariant" style={{ flex: 1 }}>O acesso de utilização permite que uma app veja que outras apps estás a usar e com que frequência, bem como o operador e outros detalhes.</Text>
        </View>
        <Card color="tertiaryContainer" style={{ marginTop: 24, flexDirection: 'row', gap: 14 }}>
          <Icon name="shield" filled color="onTertiaryContainer" />
          <View style={{ flex: 1 }}>
            <Text variant="titleMedium" color="onTertiaryContainer">Porque o DataSense precisa disto</Text>
            <Text variant="bodyMedium" color="onTertiaryContainer" style={{ marginTop: 4 }}>Para medir o consumo móvel por app e por hora. Enviamos para a tua conta só totais por app e hora — nunca o conteúdo do que usas.</Text>
          </View>
        </Card>
        {!HAS_NATIVE ? <Text variant="bodySmall" color="onSurfaceVariant" align="center">Pré-visualização: a medição só existe na app Android.</Text> : null}
      </Scaffold>
      <View style={{ position: 'absolute', left: 16, right: 16, bottom: 28, flexDirection: 'row', gap: 8 }}>
        <Button label="Agora não" variant="outlined" style={{ flex: 1 }} onPress={() => navigation.navigate('Permissions')} />
        <Button testID="usage-continue" label={state.usage ? 'Continuar' : 'Abrir definições'} style={{ flex: 1 }} onPress={() => (state.usage ? navigation.navigate('Permissions') : toggle())} />
      </View>
    </View>
  );
}
