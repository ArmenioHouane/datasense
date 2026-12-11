const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  { ignores: ['jest/*', 'dist/*', 'dist-web/*', '.test-build/*', 'scripts/*', 'server/*', 'tests-integration/*', 'node_modules/*'] },
  { rules: { 'react-hooks/exhaustive-deps': 'warn', 'react-hooks/rules-of-hooks': 'error' } },
]);
