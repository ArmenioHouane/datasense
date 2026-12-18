/** Consumo de uma app numa hora (formato de POST /v1/usage). `net`: SIM ('mobile') ou Wi‑Fi; `sim`: ranhura do SIM de dados (0 = desconhecida). */
export type NativeHourlyBucket = { hour: number; packageName: string; label: string; fgBytes: number; bgBytes: number; net: 'mobile' | 'wifi'; sim: number };

/** Totais do aparelho no período, como nas Definições do Android. */
export type NativeDeviceTotals = { mobileBytes: number; wifiBytes: number };

export type NativeSimCard = { subscriptionId: number; slot: number; carrierName: string | null; displayName: string | null; mcc: string | null; mnc: string | null; number: string | null; isDataDefault: boolean };

/** Ícone (PNG em base64) e se é um serviço do sistema sem ícone no lançador. */
export type NativeAppInfo = { icon: string | null; system: boolean };

/** Ecrã USSD lido pelo serviço de acessibilidade. */
export type NativeUssdScreen = { text: string; hasInput: boolean; buttons: string[] };

export type DataSenseNativeEvents = { onSharedText(event: { text: string }): void };

export type DataSenseErrorCode = 'ERR_USAGE_ACCESS' | 'ERR_PERMISSION' | 'ERR_USSD' | 'ERR_NO_CONTEXT';

/** SMS da caixa de entrada (id do fornecedor de conteúdos, remetente, texto, data em ms). */
export type NativeSms = { id: number; sender: string | null; body: string | null; date: number };

/** Resumo mantido pelo trabalho periódico em segundo plano (bytes móveis). `lastError` != null: a última execução falhou (os valores são da última boa). */
export type NativeSnapshot = {
  updatedAt: number;
  lastRunAt: number;
  lastError: string | null;
  mobileBytesToday: number;
  mobileBytesLast24h: number;
  topApps: { pkg: string; label: string; bytes: number }[];
};

/** Última verificação diária de SMS (≈ 22:00): quantas SMS de pacote encontrou e se avisou. */
export type NativeSmsNightlyStatus = { lastRunAt: number; lastCount: number; notified: boolean; lastError: string | null };

/** Fabricante e se há um ecrã de arranque automático conhecido (xiaomi, transsion = Tecno/Infinix/itel, huawei, oppo, vivo, samsung, other). */
export type NativeOemInfo = { manufacturer: string; family: 'xiaomi' | 'transsion' | 'huawei' | 'oppo' | 'vivo' | 'samsung' | 'other'; autoStartKnown: boolean };
