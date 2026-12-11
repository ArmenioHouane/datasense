import { createNavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from './types';

/** Navegação fora dos ecrãs (após trocar de grupo de rotas, notificações, partilha). */
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

/** Navega quando a rota existir (ex.: logo após o onboarding, os ecrãs principais ainda estão a montar). */
export function navigateWhenReady<N extends keyof RootStackParamList>(name: N, params?: RootStackParamList[N], tries = 20) {
  const go = () => {
    const state = navigationRef.isReady() ? navigationRef.getRootState() : null;
    if (state?.routeNames.includes(name)) {
      // @ts-expect-error parâmetros genéricos de navegação
      navigationRef.navigate(name, params);
      return;
    }
    if (tries-- > 0) setTimeout(go, 50);
  };
  go();
}
