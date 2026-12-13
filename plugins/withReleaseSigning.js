/**
 * Assinatura de release + versionCode automático, aplicados ao android/app/build.gradle gerado.
 *
 * - Assinatura: só quando TODAS existem: DS_KEYSTORE_PATH, DS_KEYSTORE_PASSWORD, DS_KEY_ALIAS, DS_KEY_PASSWORD.
 *   Cria signingConfigs.release (valores lidos com System.getenv no Gradle, sem segredos no ficheiro)
 *   e faz buildTypes.release usá-lo. Sem as variáveis não faz nada (continua a chave debug do template; forks).
 * - versionCode: se DS_VERSION_CODE for um inteiro positivo, define android.versionCode na config do Expo.
 *
 * Idempotente: pode correr várias vezes sobre o mesmo ficheiro.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARK = '// datasense-release-signing';
const REQUIRED = ['DS_KEYSTORE_PATH', 'DS_KEYSTORE_PASSWORD', 'DS_KEY_ALIAS', 'DS_KEY_PASSWORD'];

/** Índice do '}' que fecha o '{' em openIdx (ignora strings simples; suficiente para o build.gradle do template). */
function matchingBrace(src, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

function applySigning(src) {
  if (src.includes(MARK)) return src;

  const sigRe = /signingConfigs\s*\{/;
  const sigMatch = sigRe.exec(src);
  if (!sigMatch) throw new Error('withReleaseSigning: bloco signingConfigs não encontrado em build.gradle');
  const releaseConfig = `
        ${MARK}
        release {
            storeFile file(System.getenv('DS_KEYSTORE_PATH'))
            storePassword System.getenv('DS_KEYSTORE_PASSWORD')
            keyAlias System.getenv('DS_KEY_ALIAS')
            keyPassword System.getenv('DS_KEY_PASSWORD')
        }`;
  const sigEnd = sigMatch.index + sigMatch[0].length;
  src = src.slice(0, sigEnd) + releaseConfig + src.slice(sigEnd);

  const btMatch = /buildTypes\s*\{/.exec(src);
  if (!btMatch) throw new Error('withReleaseSigning: bloco buildTypes não encontrado em build.gradle');
  const btOpen = btMatch.index + btMatch[0].length - 1;
  const btClose = matchingBrace(src, btOpen);
  const btBody = src.slice(btOpen, btClose);
  const relMatch = /\brelease\s*\{/.exec(btBody);
  if (!relMatch) throw new Error('withReleaseSigning: buildTypes.release não encontrado em build.gradle');
  const relOpen = btOpen + relMatch.index + relMatch[0].length - 1;
  const relClose = matchingBrace(src, relOpen);
  let relBody = src.slice(relOpen + 1, relClose);

  if (/signingConfig\s+signingConfigs\.\w+/.test(relBody)) {
    relBody = relBody.replace(/signingConfig\s+signingConfigs\.\w+/, 'signingConfig signingConfigs.release');
  } else {
    relBody = `\n            signingConfig signingConfigs.release` + relBody;
  }
  return src.slice(0, relOpen + 1) + relBody + src.slice(relClose);
}

module.exports = function withReleaseSigning(config) {
  const sign = REQUIRED.every((k) => (process.env[k] || '').length > 0);
  const code = /^\d+$/.test(process.env.DS_VERSION_CODE || '') ? parseInt(process.env.DS_VERSION_CODE, 10) : 0;
  // versionCode pela configuração oficial: o Expo grava-o no build.gradle, qualquer que seja a ordem dos plugins
  // (um regex no build.gradle podia ser sobrescrito pelo versionCode do app.json).
  if (code > 0) config.android = { ...(config.android || {}), versionCode: code };
  if (!sign) return config;

  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error('withReleaseSigning: só suporta build.gradle em Groovy');
    }
    cfg.modResults.contents = applySigning(cfg.modResults.contents);
    return cfg;
  });
};
