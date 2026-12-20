/** Tipos das respostas da API (espelham server/src). */
export type OperatorId = 'vodacom' | 'movitel' | 'tmcel';

export type User = { id: string; name: string; email: string | null; phone: string; phoneMasked: string; operator: OperatorId; createdAt: number };

export type Settings = {
  theme: 'light' | 'dark' | 'system';
  seed: 'blue' | 'green' | 'violet' | 'orange';
  brandFont: boolean;
  language: 'pt-MZ' | 'pt-PT' | 'en' | 'ts';
  unit: 'auto' | 'mb';
  decimals: 1 | 2;
  lowBalancePct: number;
  alerts: { h24: boolean; h3: boolean; suggest: boolean; pace: boolean; night: boolean; weekly: boolean; quiet: boolean; renew: boolean };
  quietStart: number;
  quietEnd: number;
  dualSim: boolean;
  simSlot: 1 | 2;
  shareAnonymousStats: boolean;
  timeZone: string;
};

/** Alteração parcial das definições (PUT /v1/me/settings). */
export type SettingsPatch = Partial<Omit<Settings, 'alerts'>> & { alerts?: Partial<Settings['alerts']> };

export type Tokens = { accessToken: string; accessExpiresAt: number; refreshToken: string; refreshExpiresAt: number; sessionId: string };

export type DataPackage = {
  id: string;
  operator: OperatorId;
  category: string;
  name: string;
  price: number;
  gb: number;
  mb: number | null;
  days: number | null;
  hours: number | null;
  unlimitedValidity: boolean;
  plan: 'prepaid' | 'postpaid';
  /** Só para estas apps (ofertas sociais); null = uso geral. */
  apps: string[] | null;
  /** Bónus noturno (NetGiro Happy Hour). */
  bonus: { mb: number; fromHour: number; toHour: number; label: string } | null;
  /** Como ativar (USSD e menu). */
  activation: string;
  /** Nomes alternativos usados nas SMS. */
  aliases: string[];
  /** Já não é vendido (só para registos antigos). */
  retired: boolean;
  /** Volume como anunciado pela operadora (ex.: “100 GB”), quando difere de MB÷1024. */
  volumeLabel: string | null;
};
export type Operator = { id: OperatorId; name: string; brandColor: string; ussd: string; official: boolean; source: string; categories: string[]; smsSenders: string[] };
export type Catalog = { version: string; operators: Operator[]; packages: DataPackage[] };

export type RecordStatus = 'active' | 'expired' | 'replaced' | 'scheduled';
export type PackageRecord = {
  id: string;
  packageId: string;
  activatedAt: number;
  usedGb: number;
  source: string;
  replacedBy: string | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  status: RecordStatus;
  freeGb: number;
  lostGb: number;
  lostMzn: number;
  costPerUsedGb: number | null;
  /** Só no cliente: registo criado offline, ainda por sincronizar. */
  pending?: boolean;
};

export type Summary = { count: number; spent: number; boughtGb: number; usedGb: number; lostGb: number; lostMzn: number };
export type MonthSummary = Summary & { month: string; label: string; costPerUsedGb: number | null };
export type HistoryFilter = 'all' | 'active' | 'expired' | 'loss';
export type RecordList = { records: PackageRecord[]; summary: Summary; counts: Record<HistoryFilter, number>; months: MonthSummary[] };
export type RegisterMode = 'new' | 'accumulate' | 'replace';
export type RecordSource = 'catalog' | 'sms' | 'share' | 'renew' | 'onboarding';
/** Corpo de POST /v1/records. `chargedMt`: valor realmente cobrado (ex.: lido da SMS); substitui o preço do catálogo neste registo. */
export type CreateRecordBody = { packageId: string; activatedAt: number; mode: RegisterMode; source: RecordSource; chargedMt?: number };

export type Reconciliation = {
  reconciliation: { boughtGb: number; operatorUsedGb: number | null; deviceUsedGb: number | null; diffGb: number | null; diffPct: number | null; normal: boolean | null; costPerBoughtGb: number; costPerUsedGb: number | null; unusedGb: number; unusedMzn: number };
  reading: { remainingGb: number; source: 'ussd' | 'sms' | 'manual'; at: number } | null;
  daily: { day: string; mb: number }[];
  idealDailyMb: number;
};

export type NetKind = 'mobile' | 'wifi';
/** `changed`: o servidor viu horas novas ou com valores diferentes (ausente em servidores antigos). */
export type UsageUploadResult = { accepted: number; lastHour: number | null; changed?: boolean };
export type UsageBucket = { hour: number; packageName: string; label: string; fgBytes: number; bgBytes: number; net?: NetKind; sim?: number };
export type AppUsage = { packageName: string; label: string; fgGb: number; bgGb: number; gb: number; share: number; deltaPct: number | null };
export type AppsUsage = { from: number; to: number; net?: NetKind | 'all'; totalGb: number; backgroundGb: number; apps: AppUsage[] };
export type NetTotals = { gb: number; backgroundGb: number; lastHour: number | null };
export type UsageOverview = { from: number; to: number; mobile: NetTotals; wifi: NetTotals; sims: { sim: number; gb: number }[] };
export type UsageDaily = { days: number; timeZone: string; totalMobileGb: number; byDay: { day: string; mobileGb: number; wifiGb: number }[] };
export type Heatmap = { from: number; to: number; net?: NetKind | 'all'; timeZone: string; mb: number[][]; peak: { day: number; hour: number; mb: number }; hourTotals: number[] };

export type Insight = { id: string; kind: 'alert' | 'saving' | 'usage'; tone: 'warning' | 'error' | 'tertiary' | 'teal' | 'success'; icon: string; title: string; body: string; at: number; target: string };
export type Need = { dailyGb: number; weeklyGb: number; monthlyGb: number; basis: 'device' | 'records'; samples: number };
export type PlanOption = { packageId: string; name: string; topUp: { packageId: string; name: string } | null; monthlyCost: number; monthlyWasteGb: number; costPerUsedGb: number; tag: 'best' | 'current' | 'waste' | 'ok'; savingsVsCurrent: number | null };
export type Answer = { text: string; calc: string | null; intent: string };
export type Session = { id: string; device: string | null; createdAt: number; lastUsedAt: number; current: boolean };
