const { rmSync } = require('node:fs');
module.exports = async () => {
  globalThis.__DS_SERVER__?.kill();
  if (globalThis.__DS_DIR__) rmSync(globalThis.__DS_DIR__, { recursive: true, force: true });
};
