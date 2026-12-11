import { useEffect, useMemo, useRef } from 'react';
import { AppState, Linking } from 'react-native';
import type { NavigationContainerRef } from '@react-navigation/native';
import { useActiveRecord } from '@/hooks';
import { addSharedTextListener, getInitialSharedText, HAS_NATIVE, notificationsGranted } from '@/native/device';
import { planAlerts } from '@/native/alerts';
import { addNotificationOpenListener, setupNotifications, syncAlerts } from '@/native/notifications';
import { usePackage, useCatalogStore } from '@/store/catalog';
import { useDataStore } from '@/store/data';
import { useDeviceStore } from '@/store/device';
import { useSessionStore } from '@/store/session';
import { useSmsStore } from '@/store/sms';
import type { RootStackParamList } from '@/navigation/types';

/**
 * Liga a app ao servidor e ao sistema enquanto há sessão: carrega dados, envia a fila sem rede
 * e o consumo ao voltar ao 1.º plano, agenda os alertas locais, recebe a partilha de SMS
 * e os toques nas notificações.
 */
export function useAppBridge(nav: NavigationContainerRef<RootStackParamList>) {
  const status = useSessionStore((s) => s.status);
  const settings = useSessionStore((s) => s.settings);
  const userId = useSessionStore((s) => s.user?.id);
  const onboarded = useDeviceStore((s) => (userId ? s.onboardedUsers.includes(userId) : false));
  const active = useActiveRecord();
  const pkg = usePackage(active?.packageId);
  const simulatedNotif = useDeviceStore((s) => s.simulated.notifications);
  const shared = useRef<string | null>(null);

  useEffect(() => {
    void useSessionStore.getState().bootstrap();
    void useCatalogStore.getState().load();
  }, []);

  useEffect(() => {
    if (status !== 'signedIn') return;
    const d = useDataStore.getState();
    // Depois de ter os registos do servidor: lê as SMS novas (pacotes e saldos por confirmar).
    void d.hydrate().then(() => d.flush()).then(() => d.refresh()).then(() => useSmsStore.getState().scan()).then(() => d.syncUsage());
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      const st = useDataStore.getState();
      void st.flush().then(() => st.refresh()).then(() => useSmsStore.getState().scan()).then(() => st.syncUsage());
      void useSessionStore.getState().refreshProfile();
    });
    const t = setInterval(() => {
      if (useDataStore.getState().pendingOps.length) void useDataStore.getState().flush();
    }, 30_000);
    // O Android atualiza o consumo continuamente: com a app aberta, sincroniza de 2 em 2 minutos.
    const u = setInterval(() => {
      if (AppState.currentState === 'active') void useDataStore.getState().syncUsage();
    }, 120_000);
    return () => {
      sub.remove();
      clearInterval(t);
      clearInterval(u);
    };
  }, [status]);

  useEffect(() => {
    if (!HAS_NATIVE) return;
    const open = (text: string) => {
      if (useSessionStore.getState().status === 'signedIn' && nav.isReady()) nav.navigate('Catalog', { sharedText: text });
      else shared.current = text;
    };
    const first = getInitialSharedText();
    if (first) open(first);
    return addSharedTextListener(open);
  }, [nav]);
  useEffect(() => {
    if (status === 'signedIn' && onboarded && shared.current && nav.isReady()) {
      nav.navigate('Catalog', { sharedText: shared.current });
      shared.current = null;
    }
  }, [status, onboarded, nav]);

  useEffect(() => {
    void setupNotifications();
    return addNotificationOpenListener((url) => void Linking.openURL(url));
  }, []);

  const plan = useMemo(() => (status === 'signedIn' && settings ? { active, pkg, settings } : null), [status, settings, active, pkg]);
  useEffect(() => {
    if (!plan) return;
    let alive = true;
    void (async () => {
      const allowed = HAS_NATIVE ? await notificationsGranted() : simulatedNotif;
      if (!alive) return;
      const alerts = planAlerts({
        now: Date.now(),
        notificationsAllowed: allowed,
        prefs: plan.settings.alerts,
        quietHours: [plan.settings.quietStart, plan.settings.quietEnd],
        pkg: plan.active && plan.pkg ? { name: plan.pkg.name, expiresAt: plan.active.expiresAt, freeGb: plan.active.freeGb, totalGb: plan.pkg.gb, price: plan.pkg.price } : null,
      });
      await syncAlerts(alerts).catch(() => undefined);
    })();
    return () => {
      alive = false;
    };
  }, [plan, simulatedNotif]);
}
