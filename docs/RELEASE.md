# Release do DataSense (Android)

## Porque a chave de assinatura nunca pode mudar

O Android só aceita atualizar uma app por cima da instalação existente se o APK novo estiver assinado
com **a mesma chave**. Com outra chave, o utilizador tem de desinstalar primeiro, e isso **apaga os dados
locais** (a app corre em modo local, com tudo guardado no telemóvel). Se perder o keystore, já não é possível
publicar atualizações para quem tem a app instalada. Guarde cópias de segurança (ver abaixo).

Sem os secrets, o workflow assina com a chave debug do template: serve só para testes e **nunca** para publicar
(em tags `v*` o workflow falha nesse caso).

## 1. Gerar o keystore (uma única vez)

```bash
keytool -genkeypair -v -storetype PKCS12 \
  -keystore datasense-release.jks -alias datasense \
  -keyalg RSA -keysize 4096 -validity 10000
```

Anote a palavra-passe do keystore e a da chave (em PKCS12 devem ser iguais). Guarde o `.jks` e as palavras-passe
num gestor de segredos, com pelo menos uma cópia offline. **Nunca** faça commit do ficheiro.

Impressão digital de referência (guarde-a; o workflow mostra a mesma na summary):

```bash
keytool -list -v -keystore datasense-release.jks -alias datasense | grep SHA256
```

## 2. Secrets no GitHub (Settings › Secrets and variables › Actions)

| Secret | Conteúdo |
| --- | --- |
| `DS_KEYSTORE_BASE64` | keystore em base64: `base64 -w0 datasense-release.jks` (macOS: `base64 -i datasense-release.jks`; PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("datasense-release.jks"))`) |
| `DS_KEYSTORE_PASSWORD` | palavra-passe do keystore |
| `DS_KEY_ALIAS` | alias da chave (ex.: `datasense`) |
| `DS_KEY_PASSWORD` | palavra-passe da chave |

Para a IA, junta o secret `LLM_API_KEY` (chave da TokenHarbor). É embutida no APK como `EXPO_PUBLIC_LLM_API_KEY`
e fica visível a quem descompilar o APK: define um limite de gastos na conta do fornecedor. Numa tag `v*` sem este
secret o workflow falha; em execuções manuais só avisa e o APK sai sem IA.

O workflow descodifica o keystore para um ficheiro temporário do runner, passa as variáveis ao
`expo prebuild` e ao Gradle (o plugin `plugins/withReleaseSigning.js` configura `signingConfigs.release`)
e nunca imprime os valores.

## 3. Como o workflow se comporta

- **Tag `v*`**: exige os 4 secrets (falha com erro claro se faltar algum), `DS_ALLOW_HTTP` vazio (só HTTPS),
  APK assinado com a chave de release.
- **Execução manual (workflow_dispatch)**: `DS_ALLOW_HTTP=1` (HTTP permitido para testes); assina com a chave de
  release se os secrets existirem, senão com a debug.
- **versionCode**: `github.run_number` (sempre crescente), aplicado pelo plugin via `android.versionCode` da config do Expo.
  O `versionCode` do `app.json` é ignorado nos builds do CI. Se mudar de repositório/workflow, o contador recomeça:
  garanta que o novo valor é superior ao último publicado.
- A summary do job mostra o **SHA-256 do certificado** do APK: tem de ser idêntico em todas as releases.

## 4. Checklist de release

1. `version` no `app.json` atualizada (nome visível da versão).
2. CI (`ci.yml`) verde no commit a publicar.
3. Os 4 secrets existem e o keystore é o original (impressão digital igual à guardada).
4. Criar e enviar a tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.
5. No job, confirmar na summary: chave **release (própria)**, SHA-256 igual ao de referência, versionCode maior que o anterior.
6. Instalar o APK por cima da versão anterior num telemóvel de teste e confirmar que os dados se mantêm.
7. Confirmar que o HTTP em claro está desligado (o passo do manifesto não exige `usesCleartextTraffic` em tags).
8. Descarregar o artefacto `datasense-apk` e publicar/distribuir.
9. Confirmar que as cópias de segurança do keystore continuam acessíveis.

## Builds EAS (opcional)

`eas.json` já separa `preview` (HTTP permitido) de `production` (`DS_ALLOW_HTTP` vazio). Para assinar com EAS,
use as credenciais geridas pelo EAS (`eas credentials`) com o mesmo keystore, para manter a mesma chave.
