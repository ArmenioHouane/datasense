import { ApiError } from '../api/client.ts';
import type { Api } from '../api/endpoints.ts';
import type { PackageRecord, RecordSource, RegisterMode } from '../api/types.ts';

/**
 * Fila de alterações feitas sem rede. Cada operação tem um id estável que é usado
 * como chave de idempotência — reenviar nunca duplica dados no servidor.
 */
export type OutboxOp =
  | { id: string; at: number; type: 'createRecord'; tempId: string; body: { packageId: string; activatedAt: number; mode: RegisterMode; source: RecordSource } }
  | { id: string; at: number; type: 'deleteRecord'; recordId: string }
  | { id: string; at: number; type: 'reading'; recordId: string; remainingGb: number; source: 'ussd' | 'sms' | 'manual' };

export type OutboxStorage = { load(): Promise<OutboxOp[]>; save(ops: OutboxOp[]): Promise<void> };

export type FlushResult = { sent: number; failed: { op: OutboxOp; error: ApiError }[]; remaining: number; idMap: Record<string, string> };

export function uid(): string {
  const r = () => Math.random().toString(16).slice(2, 10);
  return `${Date.now().toString(16)}-${r()}-${r()}`;
}

export function createOutbox(api: Api, storage: OutboxStorage) {
  let ops: OutboxOp[] | null = null;
  let flushing: Promise<FlushResult> | null = null;
  const listeners = new Set<(n: number) => void>();

  async function all() {
    ops ??= await storage.load();
    return ops;
  }
  async function persist() {
    await storage.save(ops ?? []);
    listeners.forEach((l) => l(ops?.length ?? 0));
  }

  return {
    /** Esquece a fila em memória (terminar sessão: as alterações pertencem à conta anterior). */
    async reset() {
      ops = [];
      await persist();
    },
    async size() {
      return (await all()).length;
    },
    subscribe(l: (n: number) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    async enqueue(op: OutboxOp) {
      const list = await all();
      // Apagar um registo que ainda não chegou ao servidor: cancela a criação.
      if (op.type === 'deleteRecord') {
        const pending = list.find((o) => o.type === 'createRecord' && o.tempId === op.recordId);
        if (pending) {
          ops = list.filter((o) => o !== pending && !(o.type === 'reading' && o.recordId === op.recordId));
          return persist();
        }
      }
      list.push(op);
      await persist();
    },
    /** Envia por ordem; erros de rede param a fila (tenta mais tarde), erros de validação descartam a operação. */
    flush(): Promise<FlushResult> {
      flushing ??= (async () => {
        const result: FlushResult = { sent: 0, failed: [], remaining: 0, idMap: {} };
        try {
          const list = [...(await all())];
          for (const op of list) {
            try {
              if (op.type === 'createRecord') {
                const r = await api.records.create(op.body, op.id);
                result.idMap[op.tempId] = r.record.id;
              } else {
                const id = result.idMap[op.recordId] ?? op.recordId;
                if (op.type === 'deleteRecord') await api.records.remove(id).catch((e: unknown) => {
                  if (!(e instanceof ApiError && e.kind === 'not_found')) throw e;
                });
                else await api.records.reading(id, op.remainingGb, op.source);
              }
              result.sent++;
              ops = (ops ?? []).filter((o) => o.id !== op.id);
              await persist();
            } catch (e) {
              if (!(e instanceof ApiError)) throw e;
              if (e.retryable || e.kind === 'auth') break;
              result.failed.push({ op, error: e });
              ops = (ops ?? []).filter((o) => o.id !== op.id);
              await persist();
            }
          }
          result.remaining = (ops ?? []).length;
          return result;
        } finally {
          flushing = null;
        }
      })();
      return flushing;
    },
  };
}

/** Registo provisório mostrado logo na lista enquanto não há rede. */
export function optimisticRecord(tempId: string, packageId: string, activatedAt: number, pkg: { gb: number; price: number; days: number | null; hours: number | null; unlimitedValidity: boolean }, source: string): PackageRecord {
  const expiresAt = pkg.unlimitedValidity ? null : activatedAt + (pkg.hours ? pkg.hours * 3_600_000 : (pkg.days ?? 0) * 86_400_000);
  return { id: tempId, packageId, activatedAt, usedGb: 0, source, replacedBy: null, createdAt: Date.now(), updatedAt: Date.now(), expiresAt, status: 'active', freeGb: pkg.gb, lostGb: 0, lostMzn: 0, costPerUsedGb: null, pending: true };
}
