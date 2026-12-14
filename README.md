# DataSense

**Inteligência de consumo de dados móveis para Moçambique.**

Aplicação Android (React Native / Expo SDK 54) com API própria (Node.js + SQLite). O utilizador
cria conta, regista os pacotes de internet que compra, e a app mede o consumo real por app e por
hora, concilia com o saldo da operadora e recomenda o pacote ideal.

[![CI](https://github.com/ArmenioHouane/datasense/actions/workflows/ci.yml/badge.svg)](https://github.com/ArmenioHouane/datasense/actions/workflows/ci.yml)
[![Android APK](https://github.com/ArmenioHouane/datasense/actions/workflows/android.yml/badge.svg)](https://github.com/ArmenioHouane/datasense/actions/workflows/android.yml)

<p align="center">
  <img src="docs/screenshots/05-home-dark.png" width="200" alt="Início" />
  <img src="docs/screenshots/09-usage-dark.png" width="200" alt="Consumo" />
  <img src="docs/screenshots/11-insights-dark.png" width="200" alt="Insights" />
  <img src="docs/screenshots/12-ideal-dark.png" width="200" alt="Pacote ideal" />
</p>

---

## Índice

- [Funcionalidades](#funcionalidades)
- [Arquitetura](#arquitetura)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Começar](#começar)
- [Gerar o APK (GitHub Actions)](#gerar-o-apk-github-actions)
- [Catálogo de pacotes e leitura de SMS](#catálogo-de-pacotes-e-leitura-de-sms)
- [Testes e CI](#testes-e-ci)
- [Configuração](#configuração)
- [Antes de publicar na Google Play](#antes-de-publicar-na-google-play)

## Funcionalidades

| Área | O que faz |
|---|---|
| **Conta e sincronização** | Registo e login, sessão segura (`expo-secure-store`), fila de operações sem rede enviada ao voltar a ligação |
| **Pacotes** | Catálogo oficial Vodacom e Tmcel, registo com hora de ativação, estado e validade em tempo real |
| **Consumo real** | Consumo por app e por hora (`NetworkStatsManager`), **dados móveis e Wi‑Fi separados** (só os móveis gastam o pacote), conciliação com o total do Android, mapa de horas 7×24 com 🔥 pico e chama verde de poupança |
| **Operadora e saldo** | Operadora e **número do SIM** detetados no registo (SIM 1, SIM 2 ou outro número), saldo por USSD **dentro da app** (serviço de acessibilidade) ou pelo marcador, volumes em GB/MB/KB/bytes |
| **Exportar** | Ficheiro **Excel (.xlsx)** guardado em Transferências (pacotes + consumo móvel + Wi‑Fi dos últimos 30 dias) |
| **SMS** | Leitura opcional das SMS da operadora para propor pacotes e saldos por registar; também por *Partilhar → DataSense* |
| **Insights** | Conciliação consumo × saldo, recomendação do pacote ideal, “Perguntar” em linguagem natural |
| **Alertas** | Notificações locais antes da expiração, renovação inteligente, resumo semanal, horas de silêncio |
| **Interface** | Material 3 Expressive, tema claro/escuro, gesto de voltar preditivo, edge-to-edge |

## Arquitetura

```
┌──────────────────────────── App Android (Expo) ────────────────────────────┐
│  Ecrãs (src/screens) ─ Stores Zustand (src/store) ─ Cliente API (src/api)  │
│            │                                             │                 │
│  Módulo nativo Kotlin (modules/datasense-native)         │  HTTPS / JSON   │
│  consumo · SIM · USSD · SMS · partilha                   │                 │
└──────────────────────────────────────────────────────────┼─────────────────┘
                                                           ▼
                                     ┌──────────── API (server/) ────────────┐
                                     │ Node ≥ 22.18 · node:http · node:sqlite │
                                     │ contas · registos · consumo · insights │
                                     └────────────────────────────────────────┘
```

## Estrutura do repositório

```
datasense/
├── App.tsx · index.ts · app.json   Entrada da app Expo e configuração
├── metro.config.js                 Liga o código do servidor à app (modo local)
├── src/
│   ├── api/                        Cliente HTTP e tipos da API
│   ├── app/                        Ligação app ↔ servidor ↔ sistema (Bridge)
│   ├── auth/                       Sessão
│   ├── components/                 Componentes Material 3
│   ├── local/                      API embutida na app: despachante, autenticação local e shims do Node
│   ├── native/                     Wrappers do módulo nativo, alertas, notificações, USSD
│   ├── navigation/                 Navegação e deep links (datasense://)
│   ├── screens/                    Ecrãs por área
│   ├── sms/                        Deteção e leitura de SMS
│   ├── store/                      Estado (Zustand)
│   ├── sync/                       Fila offline e envio de consumo
│   └── __tests__/                  Testes da app
├── modules/datasense-native/       Módulo nativo Android (Kotlin)
├── server/                         API (Node.js, sem dependências de runtime) + Dockerfile
├── plugins/                        Config plugins Expo
├── tests-integration/              Testes do cliente contra o servidor real
├── jest/                           Arranque do servidor para os testes de UI
├── assets/                         Ícones e splash
├── docs/screenshots/               Capturas de ecrã
└── .github/workflows/              CI e build do APK
```

## Começar

**Requisitos:** Node.js 24 (mínimo 22.18), npm. Para compilar localmente: Android Studio + SDK e JDK 17.

```bash
# 1. API
cd server
cp .env.example .env          # definir AUTH_SECRET (openssl rand -base64 48)
npm start                     # http://localhost:8080

# 2. App (noutro terminal, na raiz)
npm install
cp .env.example .env
npx expo run:android          # build nativo num emulador ou telemóvel
```

> O **Expo Go não serve**: a app tem um módulo nativo próprio. `npm run web` abre a interface no
> navegador, sem as funções nativas.

## Gerar o APK (GitHub Actions)

O workflow **Android APK** compila um APK de teste (release, JS embutido, assinado com a chave de
debug) que se instala em qualquer emulador ou telemóvel.

1. **Compilar:** *Actions* › **Android APK** › *Run workflow*. Em `api_url` pode indicar o endereço
   da API (opcional — também se muda dentro da app). Corre primeiro todos os testes e só depois
   compila (≈ 20–30 min na primeira vez). Também corre automaticamente em cada tag `v*`.
2. **Descarregar:** no fim da execução, em *Artifacts*, `datasense-apk`.
3. **Instalar:** arrastar o `.apk` para o [Expo Orbit](https://expo.dev/orbit), ou `adb install datasense-xxxx.apk`.
4. **Usar:** o APK abre em **modo local**: crie a conta no próprio ecrã de entrada e os dados ficam
   no telemóvel (SQLite), sem servidor nem rede. Funciona em redes que bloqueiam o dispositivo.
   Para ligar a uma API real, toque em **Usar um servidor** e indique o endereço
   (emulador → `10.0.2.2:8080`; telemóvel na mesma Wi-Fi → `IP-do-PC:8080`); **Voltar ao modo local** repõe o padrão.

> O modo local corre **o mesmo código do servidor** (`server/src`: rotas, validações, regras e migrações) dentro
> da app, sobre `expo-sqlite`; o `metro.config.js` troca os módulos do Node por versões para a app
> (`src/local/shims`) e o `auth.ts` por `src/local/auth.ts`. A conta e os dados são só deste telemóvel:
> desinstalar a app apaga-os, e não há sincronização entre dispositivos.
>
> Para gerar um APK ligado a uma API, indique `api_url` ao correr o workflow (ou a variável
> `EXPO_PUBLIC_API_URL` do repositório): desliga o modo local. Fora disso, em produção, o Android exige HTTPS.

**Alternativa — EAS Build:** `npx eas-cli build -p android --profile preview` (usa `eas.json`).


## Medição de consumo

- **Fonte:** `NetworkStatsManager`. O Android entrega o consumo por app em blocos de 2 h e o total do aparelho em blocos de 1 h; o DataSense reparte cada bloco de 2 h pelas horas **proporcionalmente ao tráfego real do aparelho** nessa hora, em vez de 50/50.
- **Móvel × Wi‑Fi:** cada medição leva `net` (`mobile`/`wifi`) e `sim` (posição do SIM de dados). A atribuição aos pacotes só usa `mobile`; os ecrãs de consumo têm o seletor *Dados móveis / Wi‑Fi*.
- **Primeiro / segundo plano:** vem de `querySummary` (estados *default* e *foreground*), que o Android separa melhor do que `queryDetails`.
- **Frescura:** a app sincroniza ao abrir o ecrã, ao voltar ao 1.º plano e de 2 em 2 minutos com a app aberta; o servidor substitui as horas reenviadas (não duplica).
- **Conciliação:** o ecrã *Consumo* compara «Android contabilizou X · DataSense Y» (o valor de Definições › Rede e Internet). Pequenas diferenças vêm de blocos horários e de tráfego de sistema/hotspot.
- **Dois SIM:** o Android 10+ só permite a apps normais medir o SIM de dados ativo (sem `READ_PRIVILEGED_PHONE_STATE`). Cada hora fica marcada com o SIM de dados desse momento; não é possível medir o SIM inativo.

## USSD dentro da app

Há três caminhos, do mais direto ao mais manual:

1. **Resposta única** (`TelephonyManager.sendUssdRequest`, Android 8+) quando o código de saldo está definido em `src/native/ussd.ts`.
2. **Sessão na app** (Android, opcional): ligar *Definições › Operadora e SIM › USSD dentro da app*, que abre as definições de acessibilidade do Android para ativar «DataSense · USSD». O serviço (`UssdAccessibilityService`) só lê a janela do telefone **durante uma consulta iniciada pelo utilizador**, mostra a resposta da operadora num painel da app, deixa responder aos menus (1, 2…) e oferece guardar o saldo encontrado. Não funciona no emulador (sem rede móvel) — testar num telemóvel com SIM.
3. **Marcador** (`tel:`) e colar a resposta, como último recurso.

> A Google Play restringe o uso de serviços de acessibilidade: ao publicar, é preciso justificar este uso na declaração de acessibilidade ou distribuir esta função fora da Play Store.

## Catálogo de pacotes e leitura de SMS

**Catálogo** (`server/src/domain/catalog.ts`, versão `2026-12-11`), copiado das páginas oficiais:

| Operadora | Pacotes | Notas |
|---|---|---|
| Vodacom | Diário (incl. Hora 5), Semanal, Mensal, Infinito, **Sociais** (WhatsApp, WhatsApp & Facebook, YouTube, WFTTI) — 29 | Volumes em MB da tabela oficial; ativar com `*111# › 5`. Mensal 1000: o cartão do site diz “7 dias”, a tabela 30 — usa-se 30 |
| Tmcel | **NetGiro** Diário/Semanal/Mensal/Sem validade (com bónus Happy Hour 18h–6h) e **MaxControle** (pós-pago) — 24 | MaxTurbo Ilimitado não entra: volume ilimitado e contratado com equipamento |
| Movitel | `*155#` › 3 Internet | 10 pacotes (Hora 5 a Mensal 500) lidos das capturas do menu USSD, **por validar** com a Movitel; a tabela tinha «#. Seguinte», pode haver mais |

- Pacotes retirados ficam no servidor marcados `retired`: os registos antigos continuam legíveis, mas já não se podem registar.
- O consumo é atribuído com as regras de cada pacote: **ofertas sociais só contam as suas apps**; o **bónus NetGiro** é gasto primeiro entre as 18h e as 6h.
- Para mudar preços: editar o catálogo, mudar `CATALOG_VERSION` e correr `node server/scripts/export-catalog.ts` (um teste falha se o catálogo da app ficar desatualizado).

**Leitura de SMS (Android):** com `READ_SMS`, a app lê a caixa de entrada dos últimos 30 dias, filtra
as SMS das operadoras e interpreta-as **no telemóvel** (`src/sms/parse.ts`): ativação, saldo,
expiração, falha, publicidade e M-Pesa; volume, preço, validade e data de expiração; pacote pelo
nome ou por preço + volume + validade. O Início mostra “Nas tuas SMS” com os pacotes e saldos por
confirmar — só o pacote e a hora (ou o saldo) vão para o servidor. É opcional e também funciona
colando a SMS ou com *Partilhar → DataSense*.

> Os formatos reais das SMS das operadoras não são públicos: o leitor não depende de um formato fixo
> e é testado com dezenas de variações (`src/__tests__/sms.test.ts`). SMS não reconhecidas podem ser
> enviadas em *Privacidade › Enviar feedback* para acrescentar como casos de teste.

## Testes e CI

| Comando | O que verifica |
|---|---|
| `npm run typecheck` | TypeScript estrito (app e servidor) |
| `npm run lint` | ESLint (`eslint-config-expo`) |
| `npm run test:server` | Integração HTTP: contas, sessões, segurança, CRUD, isolamento, consumo, insights, persistência |
| `npm run test:client` | Cliente contra o servidor real: rede perdida, offline, renovação de sessão, respostas inválidas |
| `npm run test:logic` | Operadora pelo SIM, saldo, leitor de SMS, plano de alertas, formatação |
| `npm run test:local` | API local (a que corre na app): SHA-256, autenticação local e o fluxo completo sem rede |
| `npm run test:ui` | App completa **com o servidor real**: cada ecrã, caminhos Android do módulo nativo |
| `npm run validate` | Tudo acima + bundle Android (Hermes) |

| Workflow | Quando | O que faz |
|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | push para `main`, pull requests | Tipos, lint, todos os testes e bundle Android |
| [`android.yml`](.github/workflows/android.yml) | manual ou tag `v*` | Corre o CI, depois `expo prebuild` + Gradle `assembleRelease` (arm64-v8a, armeabi-v7a, x86_64) e publica o APK |

## Configuração

| Variável | Onde | Notas |
|---|---|---|
| `AUTH_SECRET` | `server/.env` | Obrigatório em produção (≥ 32 caracteres); sem ele a API não arranca em `NODE_ENV=production` |
| `EXPO_PUBLIC_LOCAL_MODE` | `.env` / workflow | `1` = API embutida na app (dados no telemóvel, sem servidor). O workflow do APK ativa-o por omissão |
| `EXPO_PUBLIC_API_URL` | `.env` da app, `eas.json` ou variável do repositório | URL da API (com `EXPO_PUBLIC_LOCAL_MODE` vazio); HTTPS em release |
| `EXPO_PUBLIC_SERVER_SWITCH` | `.env` / workflow | `1` mostra “Alterar servidor” (só APK de teste) |
| `DS_ALLOW_HTTP` | `.env` / workflow | `1` permite HTTP no APK de release (só testes) |

**Alojamento da API:** Node 24 ou Docker (`server/Dockerfile`), volume persistente para `DB_PATH` e HTTPS à frente. Ver [`server/README.md`](server/README.md).

## Antes de publicar na Google Play

| O quê | Onde | Notas |
|---|---|---|
| Códigos USSD de saldo | `src/native/ussd.ts › USSD.balance` | Confirmar com cada operadora um código de resposta única. Até lá, a app usa a sessão por acessibilidade ou o marcador |
| Serviço de acessibilidade (USSD) | `modules/datasense-native/android/…/UssdAccessibilityService.kt` | A Play exige declaração de uso de acessibilidade; testar num telemóvel real |
| Preços da Movitel | `server/src/domain/catalog.ts` | Confirmar com a Movitel e ver a página «Seguinte» do menu; mudar `CATALOG_VERSION` |
| Assinatura | Android Studio / EAS | O APK de teste usa a chave de debug; para a Play Store é preciso uma keystore de release |
| Permissões restritas | Consola Google Play | Justificar `PACKAGE_USAGE_STATS`, `CALL_PHONE` e pedir exceção para `READ_SMS` |
| Fonte Google Sans Flex (opcional) | `assets/fonts` + `expo-font` | Sem ela usa a fonte do sistema |
