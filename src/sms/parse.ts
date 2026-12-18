/**
 * Interpretação de SMS das operadoras (Vodacom, Tmcel, Movitel), 100% no telemóvel.
 *
 * Não depende de um formato fixo: procura palavras-chave (ativação, saldo, expiração, falha),
 * extrai volume, preço, validade, data de expiração e nome do pacote, e encontra o pacote no
 * catálogo pelo nome (ou alias) ou, se não houver nome, pela combinação preço + volume + validade.
 *
 * O texto da SMS nunca sai do telemóvel — só o pacote e a hora são enviados ao servidor.
 */
import type { DataPackage, Operator, OperatorId } from '../api/types';

export type SmsKind = 'activation' | 'balance' | 'expiry' | 'failure' | 'other';
export type SmsInput = { body: string; sender?: string | null; date?: number | null };
export type SmsField = { field: 'Pacote' | 'Volume' | 'Preço' | 'Validade' | 'Expira' | 'Saldo' | 'Bónus'; value: string };

export type SmsAnalysis = {
  kind: SmsKind;
  operator: OperatorId | null;
  /** Pacote encontrado (null se não houver correspondência única). */
  packageId: string | null;
  /** Correspondências empatadas (o utilizador escolhe). */
  candidates: string[];
  /** Como foi encontrado: pelo nome (mais fiável) ou pelos atributos. */
  matchedBy: 'name' | 'attributes' | null;
  fields: SmsField[];
  volumeMb: number | null;
  bonusMb: number | null;
  priceMt: number | null;
  /** Valor realmente cobrado, lido de «debitado/cobrado/custo/pagaste…» (só ativações de remetente de operadora). */
  chargedMt: number | null;
  validity: { days?: number; hours?: number; unlimited?: boolean } | null;
  validUntil: number | null;
  /** Saldo de dados restante (SMS de saldo). */
  remainingMb: number | null;
  /** Hora de ativação estimada (data da SMS, ou validade − duração). */
  activatedAt: number | null;
  /** Explicação curta (para depuração e testes). */
  reasons: string[];
};

export type CatalogLike = { packages: DataPackage[]; operators: Operator[] };

/* ---------------- normalização ---------------- */

/** minúsculas, sem acentos, “activ” → “ativ”, espaços simples. */
export function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\u00a0/g, ' ')
    .replace(/activ/g, 'ativ')
    .replace(/accao|acção/g, 'acao')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ---------------- palavras-chave ---------------- */

const FAILURE = /\b(saldo insuficiente|credito insuficiente|nao (foi possivel|tens saldo|tem saldo|tem credito)|sem saldo suficiente|falhou|falha (na|no|ao)|erro\b|invalid[oa]|nao (foi|esta) (ativad|disponivel)|cancelad[oa]|recusad[oa]|insufficient|failed)/;
const ACTIVATION = new RegExp(
  [
    '\\bativad[oa]s?\\b',
    '\\bativaste\\b',
    '\\bativou\\b',
    '\\bfoi ativ',
    '\\bforam ativ',
    '\\besta ativ',
    '\\bsubscrev',
    '\\bsubscricao (do|de|efetuad|realizad|com sucesso)',
    '\\badquir(iu|iste|ido)',
    '\\bcompraste\\b',
    '\\bcomprou\\b',
    '\\bcompra (efetuada|realizada|bem sucedida|com sucesso|do pacote|de pacote)',
    '\\brenovad[oa]\\b',
    '\\brenovaste\\b',
    '\\bcom sucesso\\b',
    '\\bsucesso\\b',
    '\\bparabens\\b',
    '\\brecebe(ste|u) \\d',
    '\\bja (podes|pode) navegar',
    '\\byou have (subscribed|purchased|bought|activated)',
    '\\bsuccessfully\\b',
    '\\bactivated\\b',
  ].join('|'),
);
const BALANCE = /\b(saldo (de )?(dados|internet|mb|netgiro|do pacote|da oferta|disponivel)|saldo:? \d|o teu saldo|o seu saldo|seu saldo e|restam|resta(m)? \d|ainda tens|ainda tem|tens \d|tem \d|disponive(l|is)|remaining|balance|consumiste)/;
const EXPIRY = /\b(expira (hoje|amanha|em \d|dentro|as|a )|vai expirar|expirou|expira(ra|m)? (hoje|amanha)|termina (hoje|amanha)|acaba (hoje|amanha))/;
const ADVERT = /\b(aproveita|compra ja|ativa ja|marca \*|liga \*|digita \*|oferta especial|promocao|so hoje|nao percas|novidade|experimenta)\b/;
const MONEY = /\b(m-?pesa|e-?mola|mkesh|ponto ?24|transferi(ste|u|ste)|levantamento|deposito|pagaste|codigo de (verificacao|confirmacao|acesso)|\botp\b|\bpin\b)/;

const CATEGORY_HINTS: [RegExp, string][] = [
  [/\bdiari[oa]s?\b|\bdaily\b/, 'diario'],
  [/\bsemana(l|is)?\b|\bweekly\b/, 'semanal'],
  [/\bmensa(l|is)\b|\bmonthly\b/, 'mensal'],
  [/\bpor hora\b|\bhora \d|\b6 horas\b/, 'hora'],
  [/\binfinit[oa]s?\b|\bsem validade\b|\bnao expira\b/, 'infinito'],
  [/\bnetgiro\b/, 'netgiro'],
  [/\bwftti\b/, 'wftti'],
  [/\bmax ?controle\b/, 'maxcontrole'],
];

const APP_WORDS: [RegExp, string][] = [
  [/\bwhats ?app\b/, 'WhatsApp'],
  [/\bfacebook\b|\bfb\b/, 'Facebook'],
  [/\binstagram\b/, 'Instagram'],
  [/\btik ?tok\b/, 'TikTok'],
  [/\btwitter\b|\b x\b/, 'X'],
  [/\byou ?tube\b/, 'YouTube'],
];

/* ---------------- extração ---------------- */

type Vol = { mb: number; raw: string; index: number; bonus: boolean };

/** MB por unidade: GB/gigas/gigabytes, MB/megas/megabytes, KB/kilobytes e bytes (“536870912 bytes”). */
function mbPerUnit(unit: string): number {
  if (/^g/.test(unit)) return 1024;
  if (/^m/.test(unit)) return 1;
  if (/^k/.test(unit)) return 1 / 1024;
  return 1 / 1_048_576;
}

/** Volumes: “6.5GB”, “6,50 GB”, “1 536 MB”, “16589MB”, “1.536MB” (milhares), “800 Mb”, “512 KB”, “1.073.741.824 bytes”. */
export function extractVolumes(text: string): Vol[] {
  const out: Vol[] = [];
  const re = /(\d{1,3}(?:[ .\u00a0]\d{3})+|\d+(?:[.,]\d+)?)\s?(gigabytes?|gbytes?|gbs?|gigas?|megabytes?|mbytes?|mbs?|megas?|kilobytes?|kbytes?|kbs?|bytes?)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const rawNum = m[1]!;
    const unit = m[2]!.toLowerCase();
    const perUnit = mbPerUnit(unit);
    const smallUnit = perUnit < 1 || unit.startsWith('m');
    let n: number;
    if (/^\d{1,3}([ .\u00a0]\d{3})+$/.test(rawNum) && (smallUnit || /[ \u00a0]/.test(rawNum))) n = Number(rawNum.replace(/[ .\u00a0]/g, ''));
    else n = Number(rawNum.replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) continue;
    const mb = n * perUnit;
    const before = norm(text.slice(Math.max(0, m.index - 30), m.index));
    const after = norm(text.slice(m.index + m[0].length, m.index + m[0].length + 30));
    // Qualificador imediatamente antes (“bónus de 800MB”, “Bonus noturno: 300MB”) ou depois (“800MB de bónus”).
    const bonus = /(bonus|happy hour|gratis|extra|noturn[oa]|noite)[^.;!?\d]{0,12}$/.test(before) || /^\s*\(?\s*(de |em )?(bonus|extra|gratis|noturn|happy|para a noite|das 18)/.test(after);
    out.push({ mb: mb < 1 ? Math.round(mb * 10_000) / 10_000 : Math.round(mb * 100) / 100, raw: m[0], index: m.index, bonus });
  }
  return out;
}

/**
 * Valor cobrado (MT) em frases como «foi debitado o valor de 20,00MT», «cobrado 20 MT», «custo: 20MT», «pagaste 20MT»,
 * «pagamento de 20 MT». Frases terminadas por ponto cortam a procura (para não apanhar «Saldo: 15MT» da frase seguinte)
 * e o saldo restante nunca conta.
 */
export function extractCharged(text: string): number | null {
  const re = /\b(?:debitad[oa]s?|cobrad[oa]s?|custo|pagaste|pagamento)\b([^\d.;!?]{0,30}?)(\d+(?:[.,]\d{1,2})?)\s?(?:mt|mts|mzn|meticais)\b/gi;
  const t = norm(text);
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    if (/\b(restam?|resta|ficou|ficas|atual|actual|restante|disponivel|bonus)\b/.test(m[1]!)) continue;
    const n = Number(m[2]!.replace(',', '.'));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

/** Preço em meticais (ignora o saldo de crédito: “Saldo: 15MT”). */
export function extractPrice(text: string): { mt: number; raw: string } | null {
  const re = /(\d+(?:[.,]\d{1,2})?)\s?(mt|mts|mzn|meticais)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const before = norm(text.slice(Math.max(0, m.index - 22), m.index));
    if (/(saldo( de)?( credito)?|credito|bonus)\W*(e|de|:)?\W*$/.test(before)) continue;
    return { mt: Number(m[1]!.replace(',', '.')), raw: m[0] };
  }
  return null;
}

export function extractValidity(t: string): { days?: number; hours?: number; unlimited?: boolean; raw: string } | null {
  if (/\b(sem validade|nao expira|infinit[oa]|validade ilimitada)\b/.test(t)) return { unlimited: true, raw: 'sem validade' };
  const re = /\b(\d{1,3})\s?(dias?|days?|horas?|hours?|h)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 6);
    const before = t.slice(Math.max(0, m.index - 8), m.index);
    // Horários (“18h-6h”, “das 18h às 6h”, “às 23h59”) não são validade.
    if (/^h?\s*(-|–|as |a |\d)/.test(after) || /(das|as|a partir das|entre|[-–])\s*$/.test(before)) continue;
    const n = Number(m[1]);
    return /^d/.test(m[2]!) ? { days: n, raw: m[0] } : { hours: n, raw: m[0] };
  }
  return null;
}

/** “válido até 10/12/2026 23:59”, “expira a 10-12 às 23h59”, “até hoje às 23:59”. */
export function extractValidUntil(t: string, ref: number | null): { at: number; raw: string } | null {
  const dateRe = /(?:ate|expira(?:m|ra)?(?: (?:em|a|no dia|dia))?|validade(?: ate)?|valid[oa]s? ate|until|expires?(?: on)?|termina(?: em| a)?)\s*:?\s*(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?(?:\s*(?:as|a|,|-)?\s*(\d{1,2})[:h](\d{2}))?/;
  const m = t.match(dateRe);
  const base = new Date(ref ?? Date.now());
  if (m) {
    let year = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : base.getFullYear();
    const month = Number(m[2]) - 1;
    const day = Number(m[1]);
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;
    const h = m[4] != null ? Number(m[4]) : 23;
    const mi = m[5] != null ? Number(m[5]) : 59;
    let d = new Date(year, month, day, h, mi);
    // Sem ano: se ficou muito no passado, é do ano seguinte (ex.: SMS de 30/12 a expirar 05/01).
    if (!m[3] && d.getTime() < base.getTime() - 40 * 86_400_000) d = new Date(++year, month, day, h, mi);
    return { at: d.getTime(), raw: m[0] };
  }
  const rel = t.match(/\b(?:ate|expira(?:m)?|valid[oa]s? ate)\s+(hoje|amanha)(?:\s*(?:as|a)?\s*(\d{1,2})[:h](\d{2}))?/);
  if (rel) {
    const d = new Date(base);
    if (rel[1] === 'amanha') d.setDate(d.getDate() + 1);
    d.setHours(rel[2] != null ? Number(rel[2]) : 23, rel[3] != null ? Number(rel[3]) : 59, 0, 0);
    return { at: d.getTime(), raw: rel[0] };
  }
  return null;
}

/* ---------------- operadora ---------------- */

export function detectOperator(text: string, sender: string | null | undefined, operators: Operator[], fallback?: OperatorId | null): OperatorId | null {
  const s = (sender ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (s) {
    for (const o of operators) if (o.smsSenders.some((k) => (/^\d+$/.test(k) ? s === k : s.includes(k)))) return o.id;
  }
  if (/\bvodacom\b|\bwftti\b|\bvm\.co\.mz\b/.test(text)) return 'vodacom';
  if (/\bt ?mcel\b|\bnetgiro\b|\bmax ?controle\b/.test(text)) return 'tmcel';
  if (/\bmovitel\b/.test(text)) return 'movitel';
  return fallback ?? null;
}

/* ---------------- correspondência com o catálogo ---------------- */

/** Regex de um nome de pacote: tolera espaços, “&”/“e”/“+”, e não aceita mais dígitos a seguir (Mensal 100 ≠ Mensal 1000). */
function nameRegex(name: string): RegExp {
  const n = norm(name);
  const parts = n.split(/\s*&\s*|\s+/).filter(Boolean).map(esc);
  return new RegExp(`(?:^|[^a-z0-9])${parts.join('(?:\\s*(?:&|\\+|e|and)\\s*|[\\s_-]*)')}(?![0-9])`);
}

const regexCache = new WeakMap<DataPackage, RegExp[]>();
function packageRegexes(p: DataPackage): RegExp[] {
  let r = regexCache.get(p);
  if (!r) {
    r = [p.name, ...(p.aliases ?? [])].map(nameRegex);
    regexCache.set(p, r);
  }
  return r;
}

function durationMs(p: DataPackage): number | null {
  if (p.unlimitedValidity) return null;
  return p.hours ? p.hours * 3_600_000 : (p.days ?? 0) * 86_400_000;
}

function sameVolume(mb: number, p: DataPackage): boolean {
  const target = p.mb ?? p.gb * 1024;
  return Math.abs(mb - target) / target <= 0.03;
}

function attributeScore(p: DataPackage, f: { volumeMb: number | null; priceMt: number | null; validity: SmsAnalysis['validity'] }, t: string, apps: string[]): number {
  let s = 0;
  if (f.priceMt != null) s += f.priceMt === p.price ? 3 : -3;
  if (f.volumeMb != null) {
    const target = p.mb ?? p.gb * 1024;
    s += sameVolume(f.volumeMb, p) ? (Math.abs(f.volumeMb - target) / target <= 0.005 ? 4 : 3) : -3;
  }
  if (f.validity) {
    const v = f.validity;
    const ok = v.unlimited ? p.unlimitedValidity : v.hours ? p.hours === v.hours || (v.hours === 24 && p.days === 1) : p.days === v.days;
    s += ok ? 2 : -2;
  }
  for (const [re, key] of CATEGORY_HINTS) {
    if (!re.test(t)) continue;
    const name = norm(p.name + ' ' + p.category);
    if (key === 'netgiro' || key === 'wftti' || key === 'maxcontrole') s += name.includes(key) ? 2 : -1;
    else if (name.includes(key)) s += 1;
  }
  // Ofertas sociais: as apps mencionadas têm de coincidir com as do pacote.
  if (p.apps) {
    const same = apps.length > 0 && p.apps.length === apps.length && p.apps.every((a) => apps.includes(a));
    const wftti = /\bwftti\b/.test(t) && p.apps.length >= 5;
    s += same || wftti ? 3 : apps.length ? -2 : -1;
  } else if (apps.length && !/\b(dados|internet|navegar)\b/.test(t)) s -= 1;
  return s;
}

/* ---------------- análise ---------------- */

export function analyzeSms(input: SmsInput, catalog: CatalogLike, opts: { defaultOperator?: OperatorId | null; now?: number } = {}): SmsAnalysis {
  const r = analyzeWith(input, catalog, opts);
  // A operadora veio só da conta (a SMS não a identifica) e não houve correspondência: tenta todas.
  const t = norm(input.body ?? '');
  const detected = detectOperator(t, input.sender, catalog.operators, null);
  if (!detected && opts.defaultOperator && r.kind === 'activation' && !r.packageId && !r.candidates.length) {
    const any = analyzeWith(input, catalog, { ...opts, defaultOperator: null });
    if (any.packageId || any.candidates.length) return any;
  }
  return r;
}

function analyzeWith(input: SmsInput, catalog: CatalogLike, opts: { defaultOperator?: OperatorId | null; now?: number }): SmsAnalysis {
  const body = input.body ?? '';
  const t = norm(body);
  const reasons: string[] = [];
  const operator = detectOperator(t, input.sender, catalog.operators, opts.defaultOperator);
  const ref = input.date ?? opts.now ?? Date.now();
  const empty: SmsAnalysis = { kind: 'other', operator, packageId: null, candidates: [], matchedBy: null, fields: [], volumeMb: null, bonusMb: null, priceMt: null, chargedMt: null, validity: null, validUntil: null, remainingMb: null, activatedAt: null, reasons };

  const vols = extractVolumes(body);
  const main = vols.find((v) => !v.bonus) ?? null;
  const bonus = vols.find((v) => v.bonus) ?? null;
  const price = extractPrice(body);
  const validity = extractValidity(t);
  const until = extractValidUntil(t, ref);
  const apps = APP_WORDS.filter(([re]) => re.test(t)).map(([, a]) => a);

  // 1) Nome do pacote (o mais longo primeiro: “WhatsApp & Facebook 10” antes de “WhatsApp 5”).
  const pool = catalog.packages.filter((p) => !p.retired && (!operator || p.operator === operator));
  const byName = pool
    .filter((p) => packageRegexes(p).some((re) => re.test(t)))
    .sort((a, b) => b.name.length - a.name.length);
  let named: DataPackage | null = byName[0] ?? null;
  // Nome genérico (“Diário 20”) que também existe como NetGiro: desempata pelos atributos.
  if (named && byName.length > 1 && byName[1]!.name.length === named.name.length) named = null;

  const isMoney = MONEY.test(t);
  const hasVolume = vols.length > 0;
  let kind: SmsKind = 'other';
  if (FAILURE.test(t) && (hasVolume || named || /pacote|oferta|internet|dados|bundle/.test(t))) {
    kind = 'failure';
    reasons.push('falha/saldo insuficiente');
  } else if (ACTIVATION.test(t) && (hasVolume || named) && !(isMoney && !named && !/pacote|internet|dados|netgiro|wftti|bundle/.test(t))) {
    kind = 'activation';
    reasons.push('verbo de ativação');
  } else if (BALANCE.test(t) && hasVolume && !isMoney) {
    kind = 'balance';
    reasons.push('saldo de dados');
  } else if (EXPIRY.test(t) && (hasVolume || named || /pacote|dados|internet/.test(t))) {
    kind = 'expiry';
    reasons.push('aviso de expiração');
  } else if (ADVERT.test(t)) {
    reasons.push('publicidade');
  } else if (isMoney) {
    reasons.push('mensagem financeira');
  }
  // “O teu saldo é 2.1GB … pacote Semanal 200 ativo até …” → saldo, não nova ativação.
  if (kind === 'activation' && BALANCE.test(t) && !/\b(ativaste|subscrev|compraste|comprou|adquir|renovad|recebe(ste|u))/.test(t) && /\b(saldo|restam|resta|ainda tens)\b/.test(t)) {
    kind = 'balance';
    reasons.push('saldo com pacote mencionado');
  }

  const fields: SmsField[] = [];
  if (kind === 'other' || kind === 'failure') return { ...empty, kind, fields };

  let validityOut: SmsAnalysis['validity'] = validity ? { days: validity.days, hours: validity.hours, unlimited: validity.unlimited } : null;
  // Sem duração explícita: “válido até …” − data da SMS ≈ 1, 2, 7, 30 ou 60 dias.
  if (!validityOut && until && input.date != null) {
    const d = (until.at - input.date) / 86_400_000;
    const n = [1, 2, 7, 30, 60].find((x) => Math.abs(d - x) < 0.1);
    if (n) validityOut = { days: n };
    else if (Math.abs(d * 24 - 6) < 0.2) validityOut = { hours: 6 };
  }

  // 2) Pacote: pelo nome, senão pelos atributos.
  let packageId: string | null = null;
  let candidates: string[] = [];
  let matchedBy: SmsAnalysis['matchedBy'] = null;
  if (named) {
    packageId = named.id;
    matchedBy = 'name';
    reasons.push(`nome: ${named.name}`);
  } else if (kind === 'activation' && (main || price)) {
    const scored = pool
      .map((p) => ({ p, s: attributeScore(p, { volumeMb: main?.mb ?? null, priceMt: price?.mt ?? null, validity: validityOut }, t, apps) }))
      .filter((x) => x.s >= 5)
      .sort((a, b) => b.s - a.s);
    if (scored.length) {
      const top = scored.filter((x) => x.s === scored[0]!.s);
      if (top.length === 1) {
        packageId = top[0]!.p.id;
        matchedBy = 'attributes';
        reasons.push(`atributos: ${top[0]!.p.name} (${top[0]!.s})`);
      } else {
        candidates = top.map((x) => x.p.id);
        reasons.push(`ambíguo: ${top.map((x) => x.p.name).join(', ')}`);
      }
    }
  } else if (kind === 'balance' || kind === 'expiry') {
    // Saldo sem nome: se só há um nome genérico possível, fica por identificar (a app usa o pacote ativo).
    if (byName.length) candidates = byName.map((p) => p.id);
  }

  const pkg = packageId ? catalog.packages.find((p) => p.id === packageId)! : null;
  if (pkg) fields.push({ field: 'Pacote', value: pkg.name });

  let remainingMb: number | null = null;
  if (kind === 'balance') {
    const nonBonus = vols.filter((v) => !v.bonus);
    remainingMb = (nonBonus.length ? nonBonus : vols).reduce((s, v) => s + v.mb, 0);
    for (const v of nonBonus.length ? nonBonus : vols) fields.push({ field: 'Saldo', value: v.raw });
  } else if (main) fields.push({ field: 'Volume', value: main.raw });
  if (bonus && kind !== 'balance') fields.push({ field: 'Bónus', value: bonus.raw });
  if (price && kind === 'activation') fields.push({ field: 'Preço', value: price.raw });
  if (validity && kind === 'activation') {
    const raw = body.match(new RegExp(esc(validity.raw).replace(/\\ /g, '\\s?'), 'i'))?.[0];
    if (raw) fields.push({ field: 'Validade', value: raw });
  }
  if (until) {
    const raw = body.match(/(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?(?:\s*(?:às|as|a|,|-)?\s*\d{1,2}[:hH]\d{2})?/)?.[0];
    fields.push({ field: 'Expira', value: raw ?? until.raw });
  }

  // 3) Hora de ativação: data da SMS; validade − duração só se for coerente com essa data.
  let activatedAt: number | null = input.date ?? null;
  if (kind === 'activation' && pkg && until) {
    const dur = durationMs(pkg);
    if (dur) {
      const fromUntil = until.at - dur;
      if (input.date == null) activatedAt = fromUntil;
      else if (Math.abs(fromUntil - input.date) < 2 * 3_600_000) activatedAt = Math.min(fromUntil, input.date);
    }
  }
  if (activatedAt != null && opts.now != null && activatedAt > opts.now) activatedAt = opts.now;

  return {
    kind,
    operator: pkg?.operator ?? operator,
    packageId,
    candidates,
    matchedBy,
    fields,
    volumeMb: main?.mb ?? null,
    bonusMb: bonus?.mb ?? null,
    priceMt: price?.mt ?? null,
    chargedMt: kind === 'activation' && fromOperator(input.sender, catalog.operators) ? extractCharged(body) : null,
    validity: validityOut,
    validUntil: until?.at ?? null,
    remainingMb,
    activatedAt,
    reasons,
  };
}

const PHONE_SENDER = /^(\+|00)?(258)?8[2-7]\d{7}$/;

/** Remetente com forma de operadora: código curto (3–6 dígitos) ou nome com letras. Nunca um número de telemóvel normal nem vazio. */
export function isOperatorShapedSender(sender: string | null | undefined): boolean {
  const raw = (sender ?? '').trim();
  if (!raw || raw.length > 16 || raw.includes('@')) return false;
  const compact = raw.replace(/[\s-]/g, '');
  if (PHONE_SENDER.test(compact)) return false;
  if (/^\d{3,6}$/.test(compact)) return true;
  return /[a-z]/i.test(raw);
}

const senderMatches = (sender: string | null | undefined, operators: Operator[]) => {
  const s = (sender ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return !!s && operators.some((o) => o.smsSenders.some((k) => (/^\d+$/.test(k) ? s === k : s.includes(k))));
};

/** Remetente conhecido de uma operadora, ou SMS sem remetente (texto colado pelo utilizador). */
function fromOperator(sender: string | null | undefined, operators: Operator[]): boolean {
  return !(sender ?? '').trim() || senderMatches(sender, operators);
}

/**
 * Só SMS de remetentes de operadora (para nunca analisar conversas pessoais). O filtro principal é nativo (SmsInbox.kt);
 * isto é a segunda barreira. Remetente conhecido do catálogo → sim. Outro remetente com nome/código curto → só se o texto
 * trouxer volume de dados E tema de pacote. Números de telemóvel e remetente em falta → nunca.
 */
export function looksLikeOperatorSms(input: SmsInput, operators: Operator[]): boolean {
  if (!isOperatorShapedSender(input.sender)) return false;
  if (senderMatches(input.sender, operators)) return true;
  const t = norm(input.body ?? '');
  return /\d\s?(gb|mb)\b/.test(t) && /\b(pacote|dados|internet|netgiro|wftti|bundle|saldo|oferta)\b/.test(t);
}
