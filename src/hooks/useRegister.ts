import { CommonActions, useNavigation } from '@react-navigation/native';
import { ApiError } from '@/api/client';
import type { RecordSource, RegisterMode } from '@/api/types';
import { dateTime, expiresAt } from '@/domain/format';
import { pkgMap, useCatalogStore } from '@/store/catalog';
import { useDataStore } from '@/store/data';
import { useDeviceStore } from '@/store/device';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import { useSuccess } from '@/store/success';
import { navigateWhenReady } from '@/navigation/ref';

/**
 * Regista no servidor (ou põe na fila sem rede), mostra a confirmação, abre o histórico
 * e oferece “Desfazer” (apaga o registo e repõe o que tinha sido substituído).
 */
export function useRegisterPackage() {
  const nav = useNavigation();
  const success = useSuccess();
  return async (packageId: string, activatedAt: number, mode: RegisterMode, source: RecordSource): Promise<boolean> => {
    const catalog = useCatalogStore.getState().catalog;
    const p = catalog ? pkgMap(catalog).get(packageId) : null;
    if (!p) {
      snackbar('Catálogo indisponível. Tenta novamente.');
      return false;
    }
    let r: Awaited<ReturnType<ReturnType<typeof useDataStore.getState>['register']>>;
    try {
      r = await useDataStore.getState().register({ packageId, activatedAt, mode, source });
    } catch (e) {
      snackbar(e instanceof ApiError ? e.message : 'Não foi possível registar.');
      return false;
    }
    const exp = expiresAt(p, activatedAt);
    success.show(source === 'renew' ? 'Pacote renovado' : r.queued ? 'Guardado sem ligação' : 'Pacote registado', `${p.name} · ${exp ? 'expira ' + dateTime(exp) : 'sem validade'}`);
    await new Promise((res) => setTimeout(res, 1400));
    success.hide();
    const user = useSessionStore.getState().user;
    const firstTime = !!user && !useDeviceStore.getState().onboardedUsers.includes(user.id);
    if (firstTime) {
      // Fim do onboarding: os ecrãs principais montam primeiro, depois abre-se o histórico.
      useDeviceStore.getState().markOnboarded(user!.id);
      navigateWhenReady('Main', { screen: 'Packages' });
    } else nav.dispatch(CommonActions.reset({ index: 0, routes: [{ name: 'Main', state: { routes: [{ name: 'Packages' }] } }] }));
    const text = r.queued ? 'Sem ligação: será enviado quando a rede voltar' : source === 'renew' ? `${p.name} renovado` : mode === 'replace' ? 'Registado · anterior substituído' : mode === 'accumulate' ? 'Registado · saldo acumulado' : `${p.name} registado`;
    setTimeout(
      () =>
        snackbar(text, {
          label: 'Desfazer',
          onPress: () => {
            useDataStore
              .getState()
              .remove(r.id)
              .then(() => snackbar('Registo anulado'))
              .catch((e: unknown) => snackbar(e instanceof ApiError ? e.message : 'Não foi possível anular'));
          },
        }),
      350,
    );
    return true;
  };
}
