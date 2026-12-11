import type { LinkingOptions } from '@react-navigation/native';
import type { RootStackParamList } from './types';

/** Deep links das notificações: datasense://home, datasense://insights/ideal, datasense://registar … */
export const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['datasense://'],
  config: {
    screens: {
      Main: { screens: { Home: 'home', Packages: 'pacotes', Usage: 'consumo', Insights: { path: 'insights/:openIdeal?', parse: { openIdeal: (v: string) => v === 'ideal' } }, Ask: 'perguntar' } },
      Catalog: 'registar',
      Behavior: 'comportamento',
      SettingsAlerts: 'definicoes/alertas',
    },
  },
};
