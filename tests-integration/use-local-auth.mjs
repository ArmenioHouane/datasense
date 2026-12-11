// Reproduz nos testes o que o metro.config.js faz na app: o auth.ts do servidor é trocado por src/local/auth.ts.
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverAuth = path.join(root, 'server', 'src', 'auth.ts');
const localAuth = pathToFileURL(path.join(root, 'src', 'local', 'auth.ts')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const r = nextResolve(specifier, context);
    return r.url.startsWith('file:') && fileURLToPath(r.url) === serverAuth ? { ...r, url: localAuth } : r;
  },
});
