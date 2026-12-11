import { badRequest } from './errors.ts';

/**
 * Validação mínima e explícita (sem dependências). Cada regra devolve o valor
 * normalizado ou acumula uma mensagem por campo; `done()` lança 400 com os detalhes.
 */
export class V {
  private errors: Record<string, string> = {};
  private body: Record<string, unknown>;
  constructor(body: unknown) {
    if (body == null || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Corpo do pedido inválido');
    this.body = body as Record<string, unknown>;
  }
  private fail(f: string, m: string) {
    this.errors[f] ??= m;
    return undefined;
  }
  has(f: string) {
    return this.body[f] !== undefined;
  }
  str(f: string, o: { min?: number; max?: number; optional?: boolean; pattern?: RegExp; msg?: string } = {}): string | undefined {
    const v = this.body[f];
    if (v === undefined || v === null || v === '') return o.optional ? undefined : this.fail(f, 'Campo obrigatório');
    if (typeof v !== 'string') return this.fail(f, 'Tem de ser texto');
    const s = v.trim();
    if (o.min && s.length < o.min) return this.fail(f, o.msg ?? `Mínimo de ${o.min} caracteres`);
    if (o.max && s.length > o.max) return this.fail(f, `Máximo de ${o.max} caracteres`);
    if (o.pattern && !o.pattern.test(s)) return this.fail(f, o.msg ?? 'Formato inválido');
    return s;
  }
  num(f: string, o: { min?: number; max?: number; optional?: boolean; int?: boolean } = {}): number | undefined {
    const v = this.body[f];
    if (v === undefined || v === null) return o.optional ? undefined : this.fail(f, 'Campo obrigatório');
    if (typeof v !== 'number' || !Number.isFinite(v)) return this.fail(f, 'Tem de ser um número');
    if (o.int && !Number.isInteger(v)) return this.fail(f, 'Tem de ser inteiro');
    if (o.min !== undefined && v < o.min) return this.fail(f, `Mínimo ${o.min}`);
    if (o.max !== undefined && v > o.max) return this.fail(f, `Máximo ${o.max}`);
    return v;
  }
  bool(f: string, optional = true): boolean | undefined {
    const v = this.body[f];
    if (v === undefined) return optional ? undefined : this.fail(f, 'Campo obrigatório');
    if (typeof v !== 'boolean') return this.fail(f, 'Tem de ser verdadeiro/falso');
    return v;
  }
  oneOf<T extends string>(f: string, values: readonly T[], optional = false): T | undefined {
    const v = this.body[f];
    if (v === undefined) return optional ? undefined : this.fail(f, 'Campo obrigatório');
    if (!values.includes(v as T)) return this.fail(f, `Valor inválido (${values.join(', ')})`);
    return v as T;
  }
  arr(f: string, max: number): unknown[] | undefined {
    const v = this.body[f];
    if (!Array.isArray(v)) return this.fail(f, 'Tem de ser uma lista');
    if (v.length > max) return this.fail(f, `Máximo de ${max} elementos`);
    return v;
  }
  obj(f: string, optional = true): Record<string, unknown> | undefined {
    const v = this.body[f];
    if (v === undefined) return optional ? undefined : this.fail(f, 'Campo obrigatório');
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return this.fail(f, 'Tem de ser um objeto');
    return v as Record<string, unknown>;
  }
  error(f: string, m: string) {
    this.fail(f, m);
  }
  done() {
    if (Object.keys(this.errors).length) throw badRequest(Object.values(this.errors)[0]!, this.errors);
  }
}

/** Número de telemóvel de Moçambique: 82–87 + 7 dígitos (aceita +258 / 258 e espaços). */
export function normalizePhone(raw: string): string | null {
  const d = raw.replace(/[\s()-]/g, '').replace(/^(\+?258)/, '');
  return /^8[2-7]\d{7}$/.test(d) ? d : null;
}

export function maskPhone(p: string): string {
  return `${p.slice(0, 2)} ••• ${p.slice(5, 7)} ${p.slice(7)}`;
}
