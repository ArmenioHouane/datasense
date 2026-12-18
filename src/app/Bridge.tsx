import { useEffect, useMemo, useRef } from 'react';
import { AppState, Linking } from 'react-native';
import type { NavigationContainerRef } from '@react-navigation/native';
import { useActiveRecord } from '@/hooks';
import { useNetSpeedStore } from '@/store/netspeed';
import { addSharedTextListener, cancelBackgroundSync, cancelSmsNightly, getInitialSharedText, HAS_NATIVE, hasUsageAccess, notificationsGranted, scheduleBackgroundSync, setLowBalanceWatch, clearLowBalanceWatch } from '@/native/device';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { inQuietHours, planAlerts, shouldWarnLowBalance } from '@/native/alerts';
import { formatGb } from '@/domain/format';
import { addNotificationOpenListener, setupNotifications, showNow, syncAlerts } from '@/native/notifications';
import { usePackage, useCatalogStore } from '@/store/catalog';
import { useDataStore } from '@/store/data';
import { useDeviceStore } from '@/store/device';
import { useSessionStore } from '@/store/session';
import { useSmsStore } from '@/store/sms';
import type { RootStackParamList } from '@/navigation/types';
import { flushBackoff } from '@/sync/outbox';

/** Voltar ao 1.º plano: a cadeia flush → refresh → SMS → consumo só corre se passou este tempo desde a última. */
const FOREGROUND_MIN_MS = 60_000;
/** O scan de SMS só repete passado este tempo. */
const SMS_SCAN_MIN_MS = 10 * 60_000;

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
    let stopped = false;
    let lastChain = 0;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // flush → refresh → SMS → consumo. O scan de SMS só corre se o último foi há mais de 10 min.
    const chain = async () => {
      lastChain = Date.now();
      const st = useDataStore.getState();
      await st.flush();
      await st.refresh();
      const at = useSmsStore.getState().lastScanAt;
      if (at == null || Date.now() - at > SMS_SCAN_MIN_MS) await useSmsStore.getState().scan();
      await st.syncUsage();
    };

    // Retentativas com pendentes: 30 s → 1 → 5 → 15 min; volta a 30 s quando envia tudo ou a rede regressa.
    const arm = () => {
      if (stopped) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void (async () => {
          const d = useDataStore.getState();
          if (d.pendingOps.length) {
            const left = await d.flush().catch(() => -1);
            failures = left === 0 ? 0 : failures + 1;
          } else failures = 0;
          arm();
        })();
      }, flushBackoff(failures));
    };
    arm();

    // Depois de ter os registos do servidor: lê as SMS novas (pacotes e saldos por confirmar).
    void useDataStore.getState().hydrate().then(chain).catch(() => undefined);

    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      const d = useDataStore.getState();
      // Voltar ao 1.º plano pode ser só um diálogo de permissões: a cadeia completa só corre se passou ≥ 60 s.
      if (Date.now() - lastChain >= FOREGROUND_MIN_MS) {
        failures = 0;
        arm();
        void chain().catch(() => undefined);
        void useSessionStore.getState().refreshProfile();
      } else if (d.pendingOps.length) {
        // Sem a cadeia completa, mas há alterações por enviar: tenta já (pode ter voltado a rede).
        failures = 0;
        arm();
        void d.flush();
      }
    });
    // A rede voltou (um pedido passou depois de uma falha): recomeça o intervalo curto.
    const unsub = useDataStore.subscribe((s, prev) => {
      if (prev.offline && !s.offline) {
        failures = 0;
        arm();
      }
    });
    // O Android atualiza o consumo continuamente: com a app aberta, sincroniza de 2 em 2 minutos.
    const u = setInterval(() => {
      if (AppState.currentState === 'active') void useDataStore.getState().syncUsage();
    }, 120_000);
    return () => {
      stopped = true;
      sub.remove();
      unsub();
      if (timer) clearTimeout(timer);
      clearInterval(u);
    };
  }, [status]);

  // Medição em 2.º plano: agenda com sessão e acesso de utilização (idempotente); cancela ao terminar sessão.
  useEffect(() => {
    if (!HAS_NATIVE) return;
    if (status === 'signedOut') {
      cancelBackgroundSync();
      cancelSmsNightly();
      return;
    }
    if (status !== 'signedIn') return;
    void hasUsageAccess().then((ok) => {
      if (ok && useSessionStore.getState().status === 'signedIn') scheduleBackgroundSync();
    }).catch(() => undefined);
  }, [status, onboarded]);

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

  // Notificação de velocidade: volta a ligar o serviço se o utilizador a tinha ativa (o Android pára-o ao reiniciar).
  useEffect(() => {
    useNetSpeedStore.getState().sync();
  }, []);

  useEffect(() => {
    void setupNotifications();
    return addNotificationOpenListener((url) => void Linking.openURL(url));
  }, []);

  // Saldo baixo: depende do consumo (não dá para agendar), por isso avisa quando o consumo medido cruza o limite — no máximo 1×/dia por pacote.
  const lowPct = settings?.lowBalancePct;
  const quietOn = settings?.alerts.quiet ?? false;
  const quietStart = settings?.quietStart;
  const quietEnd = settings?.quietEnd;
  const activeId = active?.id;
  const freeGb = active?.freeGb;
  const pkgGb = pkg?.gb;
  const pkgName = pkg?.name;
  useEffect(() => {
    if (status !== 'signedIn' || !activeId || freeGb == null || pkgGb == null || !pkgName || lowPct == null || quietStart == null || quietEnd == null) return;
    const now = Date.now();
    if (quietOn && inQuietHours(now, [quietStart, quietEnd])) return;
    const key = `ds.lowwarn.${activeId}`;
    void (async () => {
      const last = Number(await AsyncStorage.getItem(key).catch(() => null)) || null;
      if (!shouldWarnLowBalance(freeGb, pkgGb, lowPct, last, now)) return;
      if (!(HAS_NATIVE ? await notificationsGranted() : false)) return;
      await AsyncStorage.setItem(key, String(now)).catch(() => undefined);
      await showNow(`Saldo baixo: ${formatGb(freeGb)} livres`, `Restam menos de ${lowPct}% do teu ${pkgName}. Toca para ver como aproveitar.`, 'datasense://home', 'low-balance').catch(() => undefined);
    })();
  }, [status, activeId, freeGb, pkgGb, pkgName, lowPct, quietOn, quietStart, quietEnd]);

  // Alimenta o worker nativo (15 min) com o último saldo conhecido: o aviso de saldo baixo dispara mesmo com a app fechada.
  const activeExp = active?.expiresAt ?? null;
  useEffect(() => {
    if (status !== 'signedIn' || !activeId || freeGb == null || pkgGb == null || lowPct == null) { clearLowBalanceWatch(); return; }
    setLowBalanceWatch({ remainingGb: freeGb, totalGb: pkgGb, thresholdPct: lowPct, at: Date.now(), expiresAt: activeExp });
  }, [status, activeId, freeGb, pkgGb, lowPct, activeExp]);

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
