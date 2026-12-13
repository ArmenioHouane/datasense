/** Identificador aleatório da instalação (modo local): serve só para limitar abusos no relay; não identifica a pessoa. */
export const INSTALL_ID_KEY = 'ds.installId.v1';
export const isValidInstallId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v);

export function newInstallId(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // versão 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export type InstallIdStore = { read: () => Promise<unknown>; write: (v: string) => Promise<unknown> };

/** Lê o id guardado (ou cria e guarda um). Se não der para guardar, devolve um id válido só para esta sessão. */
export async function getInstallId(store: InstallIdStore, make: () => string = newInstallId): Promise<string> {
  try {
    const v = await store.read();
    if (isValidInstallId(v)) return v;
  } catch {
    /* cria um novo */
  }
  const id = make();
  await Promise.resolve(store.write(id)).catch(() => undefined);
  return id;
}
