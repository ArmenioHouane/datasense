import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { HAS_NATIVE, hasUsageAccess, notificationsGranted } from '@/native/device';
import { useDeviceStore } from '@/store/device';

export type PermissionState = { usage: boolean; notifications: boolean; exactAlarm: boolean; battery: boolean };

/**
 * Estado real das autorizações (Android). Alarmes exatos e bateria não são consultáveis
 * sem código nativo adicional: ficam “feitos” quando o utilizador abre o ecrã do sistema.
 * Sem módulo nativo (pré-visualização web/testes) usa o estado simulado deste dispositivo.
 */
export function usePermissionState() {
  const dev = useDeviceStore();
  const [real, setReal] = useState({ usage: false, notifications: false });
  const refresh = useCallback(async () => {
    if (!HAS_NATIVE) return;
    setReal({ usage: await hasUsageAccess(), notifications: await notificationsGranted() });
  }, []);
  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void refresh());
    return () => sub.remove();
  }, [refresh]);
  const state: PermissionState = {
    usage: HAS_NATIVE ? real.usage : dev.simulated.usage,
    notifications: HAS_NATIVE ? real.notifications : dev.simulated.notifications,
    exactAlarm: dev.exactAlarmOpened,
    battery: dev.batteryOpened,
  };
  return { state, refresh };
}
