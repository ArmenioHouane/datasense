/* Arranca o backend real (base SQLite temporária) para os testes de interface. */
const { spawn } = require('node:child_process');
const { mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

module.exports = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-jest-'));
  const port = process.env.DS_TEST_PORT || '8790';
  const child = spawn(process.execPath, ['src/main.ts'], {
    cwd: join(__dirname, '..', 'server'),
    env: { ...process.env, PORT: port, DB_PATH: join(dir, 'test.db'), NODE_ENV: 'test', AUTH_SECRET: 'jest-'.padEnd(48, 'x') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  globalThis.__DS_SERVER__ = child;
  globalThis.__DS_DIR__ = dir;
  const url = `http://127.0.0.1:${port}/health`;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* ainda a arrancar */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('O servidor de teste não arrancou');
};
