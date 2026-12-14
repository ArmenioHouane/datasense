/**
 * Catálogo oficial de pacotes de dados.
 *
 * Fontes (copiadas das páginas oficiais em 11/12/2026):
 * - Vodacom: vm.co.mz › Ofertas › Ofertas de Internet e Ofertas Sociais (volumes em MB da tabela “Informação Adicional”).
 * - Tmcel: NetGiro (pré-pago, *123# › 2) e MaxControle (pós-pago).
 *
 * Notas:
 * - Vodacom Mensal 1000: o cartão do site indica “7 dia(s)”, a tabela indica 30 dias — usamos 30 (como os restantes mensais).
 * - Tmcel MaxTurbo Ilimitado não entra: volume ilimitado (nada a medir nem a expirar) e é contratado com equipamento.
 * - Movitel: tabela lida no menu USSD *155# (capturas de ecrã de um cliente, 14/12/2026). Não vem do site oficial
 *   (que não publica os valores em HTML), por isso a operadora fica «por validar». Os volumes em GB do menu
 *   («1.5G», «3.2G», «6.1G», «16.2G») foram convertidos com 1 GB = 1024 MB, como na Vodacom. Os pacotes anteriores
 *   (fonte não verificada) continuam retirados. A tabela tinha «#. Seguinte»: pode haver mais pacotes por ver.
 *
 * Ao alterar preços/volumes: mudar CATALOG_VERSION (o cliente revalida com ETag).
 */
export type OperatorId = 'vodacom' | 'movitel' | 'tmcel';
export const OPERATOR_IDS: OperatorId[] = ['vodacom', 'movitel', 'tmcel'];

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
  /** Pré-pago (compra avulsa) ou pós-pago (mensalidade). */
  plan: 'prepaid' | 'postpaid';
  /** Dados só para estas apps (ofertas sociais); null = qualquer uso. */
  apps: string[] | null;
  /** Bónus noturno (NetGiro Happy Hour): MB extra válidos só entre `fromHour` e `toHour`. */
  bonus: { mb: number; fromHour: number; toHour: number; label: string } | null;
  /** Como ativar (USSD e menu). */
  activation: string;
  /** Nomes alternativos usados nas SMS das operadoras. */
  aliases: string[];
  /** Deixou de ser vendido; mantido só para ler registos antigos. */
  retired: boolean;
  /** Volume como a operadora o anuncia, quando difere de MB÷1024 (ex.: “100 GB” para 100 000 MB). */
  volumeLabel: string | null;
};

export type Operator = {
  id: OperatorId;
  name: string;
  brandColor: string;
  ussd: string;
  official: boolean;
  source: string;
  categories: string[];
  /** Remetentes conhecidos das SMS (minúsculas, sem espaços). */
  smsSenders: string[];
};

/** Apps das ofertas sociais → pacotes Android (para atribuir o consumo certo a cada pacote). */
export const APP_PACKAGES: Record<string, string[]> = {
  WhatsApp: ['com.whatsapp', 'com.whatsapp.w4b'],
  Facebook: ['com.facebook.katana', 'com.facebook.lite', 'com.facebook.orca', 'com.facebook.mlite'],
  Instagram: ['com.instagram.android', 'com.instagram.lite'],
  TikTok: ['com.zhiliaoapp.musically', 'com.ss.android.ugc.trill', 'com.zhiliaoapp.musically.go'],
  X: ['com.twitter.android', 'com.twitter.android.lite'],
  YouTube: ['com.google.android.youtube', 'com.google.android.apps.youtube.music'],
};

const WFTTI = ['WhatsApp', 'Facebook', 'X', 'TikTok', 'Instagram'];

type Raw = {
  name: string;
  price: number;
  mb: number;
  d?: number;
  h?: number;
  inf?: true;
  apps?: string[];
  bonusMb?: number;
  aliases?: string[];
  label?: string;
};

type RawOperator = Omit<Operator, 'id' | 'categories'> & {
  categories: { name: string; plan: 'prepaid' | 'postpaid'; activation: string; packages: Raw[] }[];
};

const V_ACT = '*111# › 5 Internet › escolher a validade';
const V_SOCIAL = '*111# › 5 Internet › 1 WFTTI+';
// O menu principal do *155# tem «3.Internet»; a tabela de pacotes vem daí (o submenu «SHOO!» tem Internet, Redes Sociais e Serviço de Dados).
const M_ACT = '*155# › 3 Internet › escolher o pacote';
const T_NETGIRO = '*123# › 2 NetGiro';

const RAW: Record<OperatorId, RawOperator> = {
  vodacom: {
    name: 'Vodacom',
    brandColor: '#E60000',
    ussd: '*111#',
    official: true,
    source: 'vm.co.mz · Ofertas de Internet e Ofertas Sociais',
    smsSenders: ['vodacom', 'vodacommz', 'vm', 'vmz', '84100', '111'],
    categories: [
      {
        name: 'Diário',
        plan: 'prepaid',
        activation: V_ACT,
        packages: [
          { name: 'Hora 5', price: 5, mb: 175, h: 6, aliases: ['por hora 5', 'pacote hora'] },
          { name: 'Diário 5', price: 5, mb: 170, d: 1 },
          { name: 'Diário 10', price: 10, mb: 340, d: 1 },
          { name: 'Diário 20', price: 20, mb: 680, d: 1 },
          { name: 'Diário 50', price: 50, mb: 1666, d: 1 },
          { name: 'Diário 100', price: 100, mb: 3331, d: 1 },
        ],
      },
      {
        name: 'Semanal',
        plan: 'prepaid',
        activation: V_ACT,
        packages: [
          { name: 'Semanal 50', price: 50, mb: 1536, d: 7 },
          { name: 'Semanal 100', price: 100, mb: 3277, d: 7 },
          { name: 'Semanal 200', price: 200, mb: 6661, d: 7 },
        ],
      },
      {
        name: 'Mensal',
        plan: 'prepaid',
        activation: V_ACT,
        packages: [
          { name: 'Mensal 100', price: 100, mb: 3072, d: 30 },
          { name: 'Mensal 200', price: 200, mb: 6246, d: 30 },
          { name: 'Mensal 500', price: 500, mb: 16589, d: 30 },
          { name: 'Mensal 1000', price: 1000, mb: 33280, d: 30 },
          { name: 'Mensal 1500', price: 1500, mb: 49869, d: 30 },
          { name: 'Mensal 2000', price: 2000, mb: 66560, d: 30, label: '66,6 GB' },
          { name: 'Mensal 3000', price: 3000, mb: 100000, d: 30, label: '100 GB' },
        ],
      },
      {
        name: 'Infinito',
        plan: 'prepaid',
        activation: V_ACT,
        packages: [
          { name: 'Infinito 5', price: 5, mb: 80, inf: true },
          { name: 'Infinito 10', price: 10, mb: 180, inf: true },
          { name: 'Infinito 20', price: 20, mb: 317, inf: true },
          { name: 'Infinito 50', price: 50, mb: 792, inf: true },
          { name: 'Infinito 100', price: 100, mb: 1946, inf: true },
        ],
      },
      {
        name: 'Sociais',
        plan: 'prepaid',
        activation: V_SOCIAL,
        packages: [
          { name: 'WhatsApp 5', price: 5, mb: 172, d: 1, apps: ['WhatsApp'] },
          { name: 'WhatsApp & Facebook 5', price: 5, mb: 172, d: 1, apps: ['WhatsApp', 'Facebook'], aliases: ['whatsapp e facebook 5', 'whatsapp facebook 5', 'whatsapp+facebook 5'] },
          { name: 'WhatsApp & Facebook 10', price: 10, mb: 333, d: 1, apps: ['WhatsApp', 'Facebook'], aliases: ['whatsapp e facebook 10', 'whatsapp facebook 10', 'whatsapp+facebook 10'] },
          { name: 'YouTube 10', price: 10, mb: 345, d: 1, apps: ['YouTube'] },
          { name: 'WFTTI 5', price: 5, mb: 172, d: 1, apps: WFTTI, aliases: ['wftti+ 5', 'wftti mais 5'] },
          { name: 'WFTTI 10', price: 10, mb: 345, d: 1, apps: WFTTI, aliases: ['wftti+ 10', 'wftti mais 10'] },
          { name: 'WFTTI 20', price: 20, mb: 614, d: 7, apps: WFTTI, aliases: ['wftti+ 20', 'wftti mais 20'] },
          { name: 'WFTTI 50', price: 50, mb: 1662, d: 30, apps: WFTTI, aliases: ['wftti+ 50', 'wftti mais 50'] },
        ],
      },
    ],
  },
  movitel: {
    name: 'Movitel',
    brandColor: '#F7A600',
    ussd: '*155#',
    official: false,
    source: 'Menu USSD *155# (capturas de ecrã, 14/12/2026) · por validar com a Movitel',
    smsSenders: ['movitel', '155'],
    categories: [
      {
        name: 'Diário',
        plan: 'prepaid',
        activation: M_ACT,
        packages: [
          { name: 'Hora 5', price: 5, mb: 175, h: 6, aliases: ['por hora 5', 'pacote hora'] },
          { name: 'Diário 5', price: 5, mb: 180, d: 1 },
          { name: 'Diário 10', price: 10, mb: 365, d: 1 },
          { name: 'Diário 20', price: 20, mb: 680, d: 1 },
        ],
      },
      {
        name: 'Semanal',
        plan: 'prepaid',
        activation: M_ACT,
        packages: [
          { name: 'Semanal 20', price: 20, mb: 600, d: 7 },
          { name: 'Semanal 50', price: 50, mb: 1536, d: 7 },
          { name: 'Semanal 100', price: 100, mb: 3277, d: 7 },
        ],
      },
      {
        name: 'Mensal',
        plan: 'prepaid',
        activation: M_ACT,
        packages: [
          { name: 'Mensal 100', price: 100, mb: 3072, d: 30 },
          { name: 'Mensal 200', price: 200, mb: 6246, d: 30 },
          { name: 'Mensal 500', price: 500, mb: 16589, d: 30 },
        ],
      },
    ],
  },
  tmcel: {
    name: 'Tmcel',
    brandColor: '#0072BC',
    ussd: '*123#',
    official: true,
    source: 'tmcel.mz · NetGiro (pré-pago) e MaxControle (pós-pago)',
    smsSenders: ['tmcel', 'mcel', 'netgiro', '123'],
    categories: [
      {
        name: 'NetGiro Diário',
        plan: 'prepaid',
        activation: T_NETGIRO,
        packages: [
          { name: 'NetGiro Diário 5', price: 5, mb: 190, d: 1, bonusMb: 190, aliases: ['netgiro 5', 'netgiro diario 5mt'] },
          { name: 'NetGiro Diário 10', price: 10, mb: 380, d: 1, bonusMb: 380, aliases: ['netgiro 10'] },
          { name: 'NetGiro Diário 20', price: 20, mb: 800, d: 1, bonusMb: 800, aliases: ['netgiro 20'] },
          { name: 'NetGiro Diário 50', price: 50, mb: 2000, d: 1, bonusMb: 2000 },
          { name: 'NetGiro Diário 100', price: 100, mb: 4000, d: 1, bonusMb: 4000 },
        ],
      },
      {
        name: 'NetGiro Semanal',
        plan: 'prepaid',
        activation: T_NETGIRO,
        packages: [
          { name: 'NetGiro Semanal 50', price: 50, mb: 1900, d: 7, bonusMb: 1900 },
          { name: 'NetGiro Semanal 100', price: 100, mb: 3800, d: 7, bonusMb: 3800 },
          { name: 'NetGiro Semanal 200', price: 200, mb: 7900, d: 7, bonusMb: 7900 },
          { name: 'NetGiro Semanal 500', price: 500, mb: 20000, d: 7, bonusMb: 20000 },
        ],
      },
      {
        name: 'NetGiro Mensal',
        plan: 'prepaid',
        activation: T_NETGIRO,
        packages: [
          { name: 'NetGiro Mensal 100', price: 100, mb: 3584, d: 30, bonusMb: 3584 },
          { name: 'NetGiro Mensal 200', price: 200, mb: 7168, d: 30, bonusMb: 7168 },
          { name: 'NetGiro Mensal 500', price: 500, mb: 18500, d: 30, bonusMb: 18500 },
          { name: 'NetGiro Mensal 1000', price: 1000, mb: 37888, d: 30, bonusMb: 37888 },
          { name: 'NetGiro Mensal 1500', price: 1500, mb: 57344, d: 30, bonusMb: 57344 },
          { name: 'NetGiro Mensal 2000', price: 2000, mb: 76800, d: 30, bonusMb: 76800 },
        ],
      },
      {
        name: 'NetGiro Sem validade',
        plan: 'prepaid',
        activation: T_NETGIRO,
        packages: [
          { name: 'NetGiro Sem Validade 50', price: 50, mb: 1600, inf: true, bonusMb: 1600 },
          { name: 'NetGiro Sem Validade 100', price: 100, mb: 3200, inf: true, bonusMb: 3200 },
        ],
      },
      {
        name: 'MaxControle',
        plan: 'postpaid',
        activation: 'Pós-pago: contratar numa loja Tmcel',
        packages: [
          { name: 'MaxControle 15', price: 300, mb: 15 * 1024, d: 60 },
          { name: 'MaxControle 35', price: 600, mb: 35 * 1024, d: 60 },
          { name: 'MaxControle 49', price: 900, mb: 49 * 1024, d: 60 },
          { name: 'MaxControle 70', price: 1550, mb: 70 * 1024, d: 60 },
          { name: 'MaxControle 115', price: 2560, mb: 115 * 1024, d: 60 },
          { name: 'MaxControle 180', price: 3700, mb: 180 * 1024, d: 60 },
          { name: 'MaxControle 260', price: 5300, mb: 260 * 1024, d: 60 },
        ],
      },
    ],
  },
};

/**
 * Pacotes retirados do catálogo — mantidos só para que registos antigos continuem legíveis.
 * Não podem ser registados de novo.
 */
const RETIRED: (Omit<Raw, 'apps' | 'bonusMb' | 'aliases' | 'label'> & { op: OperatorId; category: string })[] = [
  ...[['Ilimitado 50', 50, 1228.8, 1], ['Ilimitado 100', 100, 2500, 2], ['Ilimitado 200', 200, 5120, 7], ['Ilimitado 500', 500, 14336, 30], ['Ilimitado 1000', 1000, 30720, 30]].map(([name, price, mb, d]) => ({ op: 'tmcel' as const, category: 'Retirado', name: name as string, price: price as number, mb: mb as number, d: d as number })),
  ...[['D10', 10, 70, 1], ['D15', 15, 120, 1], ['D40', 40, 360, 1], ['S30', 30, 400, 7], ['S50', 50, 650, 7], ['S100', 100, 1331, 7], ['S200', 200, 2560, 7], ['M200', 200, 2048, 30], ['M300', 300, 3072, 30], ['M500', 500, 6144, 30], ['M1000', 1000, 12288, 30], ['M2000', 2000, 25600, 30], ['M3000', 3000, 38912, 30]].map(([name, price, mb, d]) => ({ op: 'movitel' as const, category: 'Retirado', name: name as string, price: price as number, mb: mb as number, d: d as number })),
  { op: 'movitel', category: 'Retirado', name: 'H1', price: 2, mb: 55, h: 1 },
  { op: 'movitel', category: 'Retirado', name: 'H2', price: 3, mb: 100, h: 1 },
  { op: 'movitel', category: 'Retirado', name: 'H5', price: 5, mb: 80, h: 5 },
];

/** Versão do catálogo — mudar sempre que preços ou pacotes mudem (o cliente usa ETag). */
export const CATALOG_VERSION = '2026-12-14';

export function packageId(op: OperatorId, name: string): string {
  return op[0] + '-' + name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export const OPERATORS: Operator[] = [];
export const PACKAGES = new Map<string, DataPackage>();

function make(op: OperatorId, category: string, plan: DataPackage['plan'], activation: string, r: Raw, retired: boolean): DataPackage {
  return {
    id: packageId(op, r.name),
    operator: op,
    category,
    name: r.name,
    price: r.price,
    gb: r.mb / 1024,
    mb: r.mb,
    days: r.d ?? null,
    hours: r.h ?? null,
    unlimitedValidity: !!r.inf,
    plan,
    apps: r.apps ?? null,
    bonus: r.bonusMb ? { mb: r.bonusMb, fromHour: 18, toHour: 6, label: 'Happy Hour 18h–6h' } : null,
    activation,
    aliases: r.aliases ?? [],
    retired,
    volumeLabel: r.label ?? null,
  };
}

for (const op of OPERATOR_IDS) {
  const r = RAW[op];
  OPERATORS.push({ id: op, name: r.name, brandColor: r.brandColor, ussd: r.ussd, official: r.official, source: r.source, categories: r.categories.map((c) => c.name), smsSenders: r.smsSenders });
  for (const c of r.categories) for (const raw of c.packages) {
    const p = make(op, c.name, c.plan, c.activation, raw, false);
    if (PACKAGES.has(p.id)) throw new Error(`id de pacote duplicado: ${p.id}`);
    PACKAGES.set(p.id, p);
  }
}
for (const r of RETIRED) {
  const p = make(r.op, r.category, 'prepaid', '', r, true);
  if (!PACKAGES.has(p.id)) PACKAGES.set(p.id, p);
}

/**
 * Modo local (API dentro da app): aplica um catálogo remoto JÁ validado por cima de PACKAGES, em runtime.
 * Só acrescenta/atualiza (nunca apaga — registos antigos têm de continuar legíveis) e ignora operadoras desconhecidas.
 */
export function applyCatalogOverride(packages: DataPackage[]): void {
  for (const p of packages) {
    if (!isOperator(p.operator) || typeof p.id !== 'string' || !p.id) continue;
    PACKAGES.set(p.id, p);
  }
}

/** Pacotes que podem ser registados (exclui retirados). */
export function sellable(p: DataPackage | undefined): p is DataPackage {
  return !!p && !p.retired;
}

/** O consumo desta app (nome de pacote Android) conta para este pacote? */
export function appCountsFor(p: DataPackage, androidPackage: string): boolean {
  if (!p.apps) return true;
  return p.apps.some((a) => APP_PACKAGES[a]?.includes(androidPackage));
}

export function isOperator(v: unknown): v is OperatorId {
  return typeof v === 'string' && (OPERATOR_IDS as string[]).includes(v);
}
