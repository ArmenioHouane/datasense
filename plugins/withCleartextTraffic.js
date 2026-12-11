/**
 * Permite HTTP sem TLS no build de release **só** quando DS_ALLOW_HTTP=1.
 * Usado nos APK de teste (Expo Orbit / telemóvel) para falar com a API a correr no PC
 * (ex.: http://192.168.1.20:8080). Em produção (sem a variável) o Android exige HTTPS.
 */
const { withAndroidManifest } = require('expo/config-plugins');

module.exports = function withCleartextTraffic(config) {
  if (process.env.DS_ALLOW_HTTP !== '1') return config;
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app) app.$['android:usesCleartextTraffic'] = 'true';
    return cfg;
  });
};
