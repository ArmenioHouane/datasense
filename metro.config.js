const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

/**
 * API local: a app corre o código de `server/` (rotas, regras, SQLite) dentro do telemóvel.
 * Esse código usa módulos do Node que o Hermes não tem — só para os ficheiros de `server/src`
 * trocamos esses módulos por versões feitas para a app (src/local/shims) e o `auth.ts` do servidor
 * pelo `src/local/auth.ts` (mesma interface, sem `node:crypto`).
 */
const SERVER_SRC = path.join(__dirname, 'server', 'src') + path.sep;
const SHIMS = {
  'node:sqlite': 'src/local/shims/sqlite.ts',
  'node:crypto': 'src/local/shims/crypto.ts',
  'node:fs': 'src/local/shims/fs.ts',
  'node:path': 'src/local/shims/path.ts',
};
const SERVER_AUTH = path.join(SERVER_SRC, 'auth.ts');
const LOCAL_AUTH = path.join(__dirname, 'src', 'local', 'auth.ts');

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const origin = context.originModulePath;
  if (origin && origin.startsWith(SERVER_SRC)) {
    const shim = SHIMS[moduleName];
    if (shim) return { type: 'sourceFile', filePath: path.join(__dirname, shim) };
    if (moduleName.startsWith('.') && path.resolve(path.dirname(origin), moduleName) === SERVER_AUTH) {
      return { type: 'sourceFile', filePath: LOCAL_AUTH };
    }
  }
  // O próprio src/local/localServer.ts também importa o auth do servidor.
  if (origin && origin.startsWith(path.join(__dirname, 'src', 'local') + path.sep) && moduleName.startsWith('.')) {
    if (path.resolve(path.dirname(origin), moduleName) === SERVER_AUTH) return { type: 'sourceFile', filePath: LOCAL_AUTH };
  }
  return (upstream ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
