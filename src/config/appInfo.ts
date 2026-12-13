import Constants from 'expo-constants';

/** Versão da app: vem do app.json (uma só fonte). */
export const APP_VERSION: string = Constants.expoConfig?.version ?? '1.0.0';
