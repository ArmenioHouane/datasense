/** Consumo móvel de uma app numa hora (formato de POST /v1/usage). */
export type NativeHourlyBucket = { hour: number; packageName: string; label: string; fgBytes: number; bgBytes: number };

export type NativeSimCard = { subscriptionId: number; slot: number; carrierName: string | null; displayName: string | null; mcc: string | null; mnc: string | null };

export type DataSenseNativeEvents = { onSharedText(event: { text: string }): void };

export type DataSenseErrorCode = 'ERR_USAGE_ACCESS' | 'ERR_PERMISSION' | 'ERR_USSD' | 'ERR_NO_CONTEXT';

/** SMS da caixa de entrada (id do fornecedor de conteúdos, remetente, texto, data em ms). */
export type NativeSms = { id: number; sender: string | null; body: string | null; date: number };
