// Exporta o catálogo para os testes da app (src/__tests__/fixtures/catalog.json).
// Uso: node server/scripts/export-catalog.ts   (um teste do servidor garante que está atualizado)
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CATALOG_VERSION, OPERATORS, PACKAGES } from '../src/domain/catalog.ts';

export function catalogJson(): string {
  return JSON.stringify({ version: CATALOG_VERSION, operators: OPERATORS, packages: [...PACKAGES.values()] }, null, 1) + '\n';
}

/** Gera o JSON publicável do catálogo remoto: node server/scripts/export-catalog.ts --publish [ficheiro] (por omissão catalog.json). */
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--publish') {
  const out = process.argv[3] ?? 'catalog.json';
  writeFileSync(out, catalogJson());
  console.log('catálogo publicável (versão ' + CATALOG_VERSION + ') →', out);
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../../src/__tests__/fixtures/catalog.json', import.meta.url);
  writeFileSync(out, catalogJson());
  console.log('catálogo exportado →', fileURLToPath(out));
}
