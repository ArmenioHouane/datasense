import type { OperatorId } from '../api/types';
import { extractVolumes, norm } from '../sms/parse';
import { parseUssdBalance, USSD, type UssdBalance } from './ussd';

/**
 * Fluxos USSD completos dentro da app: marca o código da operadora, navega os menus sozinha e devolve o resultado
 * (saldo de dados ou pacote ativado). Funciona por RÓTULOS («Internet», «Saldo», o preço e o volume do pacote), não por
 * números fixos, porque as operadoras mudam a ordem dos menus. A IA só entra, se existir, quando nenhum rótulo serve.
 *
 * Regras de segurança:
 *  - Nunca se confirma uma compra sem o utilizador ver o texto da operadora e tocar em «Confirmar» (`confirm`).
 *  - Se a navegação não avança (menu desconhecido, repetição, limite de passos), pára e deixa o utilizador continuar à mão.
 */

export type UssdScreenLike = { text: string; hasInput: boolean; buttons: string[] };
export type UssdIO = {
  start: (code: string) => Promise<UssdScreenLike>;
  reply: (text: string) => Promise<UssdScreenLike>;
};
export type MenuOption = { key: string; label: string };

export type UssdPackageTarget = { name: string; priceMzn: number; volumeMb: number; category?: string | null; validityDays?: number | null };
export type UssdGoal = { kind: 'balance' } | { kind: 'activate'; pkg: UssdPackageTarget };

export type UssdTrail = { sent: string | null; text: string; why: string };
export type UssdRunResult = {
  /** done: terminou; cancelled: o utilizador (ou o sinal) parou; stuck: não sei continuar; error: falha da operadora/telemóvel. */
  status: 'done' | 'cancelled' | 'stuck' | 'error';
  screen: UssdScreenLike | null;
  text: string;
  balance: UssdBalance | null;
  /** Só para ativação: o texto final indica sucesso, falha ou não se percebe. */
  outcome: 'success' | 'failed' | 'unknown' | null;
  trail: UssdTrail[];
  error?: string;
};

/** Contexto dado à IA quando nenhum rótulo serve. Devolve o texto a enviar ou null. */
export type UssdChooser = (ctx: { operator: OperatorId; goal: UssdGoal; text: string; options: MenuOption[]; trail: UssdTrail[] }) => Promise<string | null>;

export type RunOptions = {
  io: UssdIO;
  operator: OperatorId;
  goal: UssdGoal;
  /** Código inicial; por omissão, o menu principal da operadora. */
  code?: string;
  /** Mostra o texto de confirmação ao utilizador; true = confirmou. Sem isto, nunca se confirma uma compra. */
  confirm?: (text: string) => Promise<boolean>;
  chooser?: UssdChooser;
  onStep?: (t: UssdTrail) => void;
  signal?: AbortSignal;
  maxSteps?: number;
};

/* ---------------- leitura de menus ---------------- */

const LINE = /^\s*(\d{1,2})\s*[.)\-–:]\s*(.+?)\s*$/;

/** Opções numeradas de um menu USSD («1. Internet», «2 - Saldo», «3) Ajuda»). Aceita tudo numa só linha. */
export function parseMenu(text: string): MenuOption[] {
  const out: MenuOption[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (m) out.push({ key: m[1]!, label: m[2]!.trim() });
  }
  if (out.length >= 2 || /\n/.test(text.trim())) return out;
  // Menu numa só linha: «1.Diario 2.Semanal 3.Mensal».
  const one: MenuOption[] = [];
  const re = /(?:^|\s)(\d{1,2})\s*[.)\-–:]\s*(.+?)(?=\s+\d{1,2}\s*[.)\-–:]\s*\S|$)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) one.push({ key: m[1]!, label: m[2]!.trim() });
  return one.length >= 2 ? one : out;
}

const YES = /^(sim|confirm\w*|aceit\w*|ok|yes)\b/;
const NO = /^(nao|cancel\w*|recus\w*|no)\b/;

/** Ecrã «1. Sim  2. Não»: a operadora pede confirmação. */
export function confirmOption(options: MenuOption[]): MenuOption | null {
  const yes = options.find((o) => YES.test(norm(o.label)));
  return yes && options.some((o) => NO.test(norm(o.label))) ? yes : null;
}

/* ---------------- conhecimento dos fluxos ---------------- */

type Stage = { re: RegExp; /** Número habitual do menu (só se nenhum rótulo servir). */ hint?: string };

/** Caminho até ao saldo de dados, por rótulos. Vodacom: *111# › 5 Internet; Movitel: *155# › 3 Internet; Tmcel: *123# › 2 NetGiro. */
export const BALANCE_PATH: Record<OperatorId, Stage[]> = {
  vodacom: [{ re: /\b(internet|dados)\b/, hint: '5' }, { re: /\b(saldo|consult\w*|verific\w*)\b/ }],
  movitel: [{ re: /\b(internet|dados)\b/, hint: '3' }, { re: /\b(saldo|consult\w*|verific\w*)\b/ }],
  tmcel: [{ re: /\b(netgiro|internet|dados)\b/, hint: '2' }, { re: /\b(saldo|consult\w*)\b/ }],
};
/** Caminho até à lista de pacotes (o resto — validade, pacote, confirmação — decide-se pelo pacote). */
export const ACTIVATE_PATH: Record<OperatorId, Stage[]> = {
  vodacom: [{ re: /\b(internet|dados)\b/, hint: '5' }],
  movitel: [{ re: /\b(internet|dados)\b/, hint: '3' }],
  tmcel: [{ re: /\b(netgiro|internet|dados)\b/, hint: '2' }],
};

const CATEGORY_RE: [RegExp, RegExp][] = [
  [/diari/, /diari|daily|24 ?h|1 dia/],
  [/seman/, /seman|weekly|7 dias/],
  [/mensa|30 d/, /mensa|monthly|30 dias/],
  [/hora/, /\bhora|\bhoras|hourly/],
];

/** Regex do rótulo da validade (Diário/Semanal/Mensal…) a partir da categoria ou dos dias do pacote. */
export function categoryRegex(pkg: UssdPackageTarget): RegExp | null {
  const c = norm(pkg.category ?? '');
  for (const [k, re] of CATEGORY_RE) if (c && k.test(c)) return re;
  const d = pkg.validityDays;
  if (d === 1) return CATEGORY_RE[0]![1];
  if (d === 7) return CATEGORY_RE[1]![1];
  if (d === 30) return CATEGORY_RE[2]![1];
  return null;
}

/** Pontuação de um rótulo para um pacote: preço (+2), volume (+2), nome (+2). */
export function packageScore(label: string, pkg: UssdPackageTarget): number {
  const n = norm(label);
  let s = 0;
  if (new RegExp(`(^|[^\\d.,])${pkg.priceMzn}(?![\\d])\\s*(mt|mzn|mts|meticais)?\\b`).test(n)) s += 2;
  const vols = extractVolumes(label);
  if (vols.some((v) => Math.abs(v.mb - pkg.volumeMb) <= 1)) s += 2;
  const name = norm(pkg.name);
  if (name && n.includes(name)) s += 2;
  return s;
}

function bestPackage(options: MenuOption[], pkg: UssdPackageTarget): MenuOption | null {
  const scored = options.map((o) => ({ o, s: packageScore(o.label, pkg) })).sort((a, b) => b.s - a.s);
  const top = scored[0];
  if (!top || top.s < 2) return null;
  if (scored[1] && scored[1].s === top.s) return null; // empate: não adivinha
  return top.o;
}

const OK_RE = /\b(sucesso|ativad\w*|subscri\w*|compraste|parabens|foi ativ\w*|realizad\w*|efetuad\w*)\b/;
const FAIL_RE = /\b(insuficiente|falh\w*|erro|nao foi (possivel|ativad\w*)|invalid\w*|recusad\w*|cancelad\w*|indisponivel)\b/;
export function activationOutcome(text: string): 'success' | 'failed' | 'unknown' {
  const n = norm(text);
  if (FAIL_RE.test(n)) return 'failed';
  return OK_RE.test(n) ? 'success' : 'unknown';
}

/* ---------------- motor ---------------- */

const KEY_OK = /^[0-9*#]{1,12}$/;

export async function runUssdGoal(o: RunOptions): Promise<UssdRunResult> {
  const trail: UssdTrail[] = [];
  const max = o.maxSteps ?? 8;
  const path = (o.goal.kind === 'balance' ? BALANCE_PATH : ACTIVATE_PATH)[o.operator];
  let stage = 0;
  let usedCategory = false;
  const seen = new Set<string>();
  let screen: UssdScreenLike | null = null;

  const result = (status: UssdRunResult['status'], extra: Partial<UssdRunResult> = {}): UssdRunResult => {
    const text = screen?.text ?? '';
    const balance = o.goal.kind === 'balance' && text ? parseUssdBalance(text) : null;
    const outcome = o.goal.kind === 'activate' && status === 'done' ? activationOutcome(text) : null;
    return { status, screen, text, balance, outcome, trail, ...extra };
  };
  const log = (sent: string | null, text: string, why: string) => {
    const t = { sent, text, why };
    trail.push(t);
    o.onStep?.(t);
  };
  const cancelled = () => !!o.signal?.aborted;

  try {
    screen = await o.io.start(o.code ?? USSD[o.operator].menu);
  } catch (e) {
    return result('error', { error: e instanceof Error ? e.message : 'A operadora não respondeu' });
  }
  log(null, screen.text, `A abrir ${o.code ?? USSD[o.operator].menu}`);

  for (let step = 0; step < max; step++) {
    if (cancelled()) return result('cancelled');
    const text = screen.text;
    const opts = parseMenu(text);

    // Saldo de dados já na resposta, sem mais menus: terminou.
    if (o.goal.kind === 'balance' && parseUssdBalance(text) && opts.length < 2) return result('done');
    // Sem campo de resposta: é o texto final.
    if (!screen.hasInput) return result('done');

    let send: string | null = null;
    let why = '';

    // 1. Confirmação («1. Sim 2. Não»): só com o utilizador.
    const yes = confirmOption(opts);
    if (yes) {
      if (o.goal.kind !== 'activate' || !o.confirm) return result('stuck');
      const ok = await o.confirm(text);
      if (!ok || cancelled()) return result('cancelled');
      send = yes.key;
      why = 'Confirmaste';
    }

    // 2. Rótulos conhecidos.
    if (send === null && opts.length) {
      if (o.goal.kind === 'activate') {
        const p = bestPackage(opts, o.goal.pkg);
        if (p) {
          send = p.key;
          why = `Pacote ${p.label}`;
        } else if (!usedCategory) {
          const re = categoryRegex(o.goal.pkg);
          const c = re ? opts.find((x) => re.test(norm(x.label))) : undefined;
          if (c) {
            send = c.key;
            usedCategory = true;
            why = c.label;
          }
        }
      }
      if (send === null && stage < path.length) {
        const st = path[stage]!;
        const hit = opts.find((x) => st.re.test(norm(x.label)));
        const hinted = !hit && st.hint ? opts.find((x) => x.key === st.hint) : undefined;
        const pick = hit ?? hinted;
        if (pick) {
          send = pick.key;
          stage++;
          why = pick.label;
        }
      }
    }

    // 3. IA, só se nada serviu.
    if (send === null && o.chooser) {
      const r = await o.chooser({ operator: o.operator, goal: o.goal, text, options: opts, trail }).catch(() => null);
      const ok = r && KEY_OK.test(r.trim()) && (!opts.length || opts.some((x) => x.key === r.trim()));
      if (ok && !(opts.length && confirmOption(opts)?.key === r!.trim())) {
        send = r!.trim();
        why = 'Escolha assistida';
      }
    }

    if (send === null) return result('stuck');
    const loop = `${text}\u0000${send}`;
    if (seen.has(loop)) return result('stuck');
    seen.add(loop);

    try {
      screen = await o.io.reply(send);
    } catch (e) {
      return result('error', { error: e instanceof Error ? e.message : 'A operadora não respondeu' });
    }
    log(send, screen.text, why);
  }
  // Limite de passos: o utilizador continua à mão.
  return result(screen.hasInput ? 'stuck' : 'done');
}
