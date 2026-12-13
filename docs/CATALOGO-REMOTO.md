# Catálogo remoto (preços sem nova APK)

## Ativar
Definir no build `EXPO_PUBLIC_CATALOG_URL=https://exemplo.co.mz/datasense/catalog.json` (tem de ser HTTPS; sem a variável nada muda).

## Formato
Igual ao de `GET /v1/catalog`: `{ "version": "AAAA-MM-DD", "operators": [...], "packages": [...] }` (tipos em `src/api/types.ts`).
Validação estrita (`src/api/remoteCatalog.ts`): campos e tipos de cada operadora/pacote, `price > 0`, `gb > 0`, ids únicos, 1 a 500 pacotes, ≤ 1 MB.
Qualquer erro (rede, HTTP, JSON/formato inválido) é ignorado em silêncio: a app continua com a cache ou o catálogo embutido.

## Comportamento
- Pedido no arranque e no máximo 1x/24 h, com `If-None-Match` (o servidor estático deve devolver `ETag`; 304 só renova a data da verificação). Cache em AsyncStorage (`ds.catalog.remote.v1`).
- Só é usado se `version` >= versão embutida (comparação lexical, por isso usar datas ISO).
- Ids do catálogo embutido que o remoto já não lista ficam `retired: true` (registos antigos continuam legíveis).
- **Modo local** (`local://`): o catálogo validado é aplicado a `PACKAGES` do servidor embutido (`applyCatalogOverride`, só acrescenta/atualiza), logo ids novos podem ser registados.
- **Servidor remoto**: o servidor valida `packageId` contra o seu próprio catálogo, por isso o remoto só altera preço, volume, validade e `retired` de ids existentes; ids novos são ignorados (para os ter, atualizar o servidor).

## Publicar
1. Editar `server/src/domain/catalog.ts` e mudar `CATALOG_VERSION`.
2. `node server/scripts/export-catalog.ts --publish catalog.json`
3. Alojar `catalog.json` no URL configurado (HTTPS, com ETag e CORS não necessário em nativo).
4. Opcional: `node server/scripts/export-catalog.ts` atualiza o fixture de testes.
