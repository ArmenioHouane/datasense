# DataSense — Avaliação end‑to‑end (dezembro 2026)

O que falta para isto ser uma app completa, avaliado camada a camada: recolha de dados, SMS, segundo plano, widget, IA, dados e metadados, tracing, consistência visual e de ações, e monetização. No fim há um roteiro por fases e as decisões que só tu podes tomar.

> Base analisada: `datasense-complete/` (app Expo SDK 54 + módulo Kotlin + `server/`). As pastas `datasense/`, `merged/`, `modules/`, `patches/` e `src/` na raiz são versões anteriores. **Recomendo arquivá-las**: hoje há três cópias de `src/native` e isso já é uma fonte de confusão.

---

## 0. Veredito curto

A base técnica é boa: medição real por app e por hora, separação móvel/Wi‑Fi, fila offline idempotente, motor de regras de domínio testado, design system M3 próprio. **O que impede de ser uma app completa não é a UI — é tudo o que acontece quando a app está fechada**, e um conjunto de promessas que a interface faz mas o código não cumpre.

| Área | Estado | Bloqueia lançamento? |
|---|---|---|
| Recolha de consumo | Boa, mas **só corre com a app aberta** | Sim |
| SMS | Só lê a caixa quando a app abre; **sem captura em tempo real** | Sim (é o fluxo principal de registo) |
| Segundo plano / alertas de saldo | **Não existe**; o aviso de saldo baixo não está ligado a nada | Sim |
| Widget | Não existe | Não, mas é o ecrã mais usado deste tipo de app |
| IA (“Perguntar”) | Regex com 6 intenções; não é IA | Não |
| Correção dos números | **2 erros que dão saldos errados** (ver §1) | Sim |
| Tracing / crashes | Nenhum no cliente | Sim (vais lançar às cegas) |
| Definições | **4 definições que não fazem nada** | Sim (confiança) |
| Política Google Play | `READ_SMS` + acessibilidade (USSD) muito provavelmente recusados | Sim, se o canal for a Play |
| Monetização | Nenhuma | — |

---

## 1. Erros de correção encontrados (corrigir primeiro)

Todos verificados no código.

1. **O saldo “congela” depois de uma leitura.** [`server/src/routes/records.ts:43`](../server/src/routes/records.ts#L43): `used = rd ? p.gb - rd.remaining_gb : device`. Depois de uma leitura (USSD/SMS/manual) às 10h, o consumo medido depois das 10h nunca é descontado até haver outra leitura. Correto: `usado = (p.gb − saldo_lido) + consumo_atribuído_depois_de rd.at`. Este é o número principal do Início.
2. **A história muda quando o catálogo muda.** `records` guarda só `package_id`; preço, volume e validade vêm sempre do catálogo atual (`PACKAGES.get(...)`). Se a Vodacom mudar o preço do Semanal 200, todos os gastos passados, “MZN perdidos” e custo/GB são recalculados com o preço novo. Guardar no registo, no momento da compra: `price_mzn`, `gb`, `validity_hours`, `catalog_version`.
3. **SIM errado no histórico.** [`HourlyByApp.kt`](../modules/datasense-native/android/src/main/java/mz/datasense/nativemodule/HourlyByApp.kt) carimba **todas** as horas (incluindo os 30 dias de recuperação inicial) com o SIM de dados *atual*. Quem trocou de SIM de dados ontem vê o mês todo atribuído ao SIM novo. Mais: a atribuição de consumo aos pacotes ignora o `sim`, logo com pacotes em dois SIMs os saldos misturam-se. É preciso guardar `sim_slot` (ou o número) no registo e atribuir só o consumo desse SIM; para o passado, usar `sim = 0` (desconhecido) em vez de inventar.
4. **Falhas de sincronização invisíveis.** [`src/store/data.ts:143`](../src/store/data.ts#L143): `syncUsage` faz `catch { return 0 }`. Se o módulo nativo falhar num modelo de telemóvel, nunca o vais saber (ver §8).
5. **Aviso de saldo baixo não existe.** `shouldWarnLowBalance` ([`src/native/alerts.ts:67`](../src/native/alerts.ts#L67)) não é chamado em lado nenhum, mas *Definições › Alertas* deixa escolher o limiar (`lowBalancePct`) e o subtítulo diz “aviso a 20%”.
6. **Desempenho que degrada com o tempo (modo local).** `loadRows` lê **todo** o consumo horário desde o primeiro pacote em cada pedido de Início/Insights/Pacotes, em SQLite **síncrono na thread de JS**. São ~40 apps × 24 h × 2 redes ≈ 2 000 linhas/dia → ~700 mil linhas ao fim de um ano, e o servidor aceita até 400 dias. Vai haver bloqueios da UI ao fim de alguns meses. Solução no §7.

---

## 2. Recolha de dados (o “fetch”)

### Como está
- `NetworkStatsManager` por UID em blocos de 2 h, repartidos por hora em proporção ao total do aparelho (bem feito), separação 1.º/2.º plano por `querySummary`, móvel/Wi‑Fi.
- O JS chama `getHourlyByApp` ao abrir, ao voltar ao 1.º plano e de 2 em 2 min **com a app aberta**. Cursor + reenvio das últimas 3 h; o servidor faz upsert (idempotente).

### O que falta / melhorar
| # | Melhoria | Porquê |
|---|---|---|
| F1 | **Coletor nativo em WorkManager** (Kotlin, periódico de 15 min, `setRequiresBatteryNotLow(false)`), que escreve diretamente na mesma SQLite que a app usa | Sem isto, consumo, saldo estimado, alertas e widget só existem quando o utilizador abre a app. Em Kotlin e não em JS headless: não depende de arrancar o React Native nem a sessão, e sobrevive melhor ao *battery killer* |
| F2 | Totais rápidos para widget/alertas: `querySummaryForDevice(MOBILE, desde_ativação, agora)` — **1 chamada**, sem detalhe por app | O saldo estimado precisa só do total móvel; o detalhe por app pode ir de hora a hora |
| F3 | Corrigir o carimbo de SIM (§1.3) e registar `subscriberId`/ranhura em cada execução, não só no fim | Dual SIM é a norma em Moçambique |
| F4 | Recuperação inicial de 30 dias em fundo e por partes (7 dias primeiro, o resto depois) | Hoje são ~720 consultas `querySummary` + ~1 400 `querySummaryForDevice` numa chamada; em telemóveis de gama baixa (itel, Tecno) isso são segundos com o ecrã à espera |
| F5 | Cache dos ícones das apps (hoje PNG base64 de 96 px atravessa a ponte em cada ecrã) | Memória e lentidão nas listas |
| F6 | Erros com código e contexto (`ERR_USAGE_ACCESS`, `SecurityException`, OEM) enviados para o tracing | Ver §8 |
| F7 | Explicar no ecrã a diferença entre “Android contabilizou” e “operadora debitou” (arredondamentos, cabeçalhos, *zero-rating*) e **recalibrar** a estimativa com cada leitura | Torna a conciliação um argumento de confiança em vez de uma discrepância |

### Fabricantes agressivos com a bateria
Tecno, Infinix e itel (Transsion, HiOS/XOS) e Xiaomi dominam o mercado-alvo e matam trabalhos em fundo. WorkManager ajuda, mas é preciso: um ecrã de onboarding **específico por fabricante** (abre a página certa de “Arranque automático”/“Sem restrições”), deteção de execuções falhadas (“o último registo tem 6 h — o teu telemóvel está a parar o DataSense”) e não prometer precisão ao minuto.

---

## 3. Levar os pacotes “diretamente pelas SMS”

Hoje: lê a caixa de entrada dos últimos 30 dias **quando a app abre**, propõe “Nas tuas SMS”, e o utilizador confirma. Para ser automático é preciso captar a SMS no momento em que chega. Há três caminhos e a escolha depende do canal de distribuição:

| Opção | Como | Tempo real | Política Google Play |
|---|---|---|---|
| **A. `RECEIVE_SMS` + `BroadcastReceiver`** | Receiver nativo filtra remetentes das operadoras → `parse` → grava deteção → notificação “Registámos o Semanal 200 às 08:28 · Desfazer” | Sim | `READ_SMS`/`RECEIVE_SMS` só são aprovados para os usos da lista de exceções da Play. Um contador de dados **não está claramente nessa lista**: conta com recusa. Viável só fora da Play (APK direto) |
| **B. `NotificationListenerService`** | Lê a notificação da app de SMS quando a operadora envia (texto completo no `EXTRA_BIG_TEXT`) | Sim | Acesso especial que o utilizador ativa nas Definições; não usa permissões de SMS. É o caminho que apps de finanças usam. Exige declaração clara de uso de dados |
| C. Partilhar/colar (já existe) | Manual | Não | Sem problema |

**Recomendação:** duas *flavors* do mesmo código.
- **play**: B + C, sem `READ_SMS`, sem `CALL_PHONE`, sem serviço de acessibilidade.
- **direct** (APK no site/WhatsApp): A + leitura da caixa + USSD por acessibilidade.

Em ambas, o *parse* passa para Kotlin (ou o resultado vai para uma tabela `sms_detections` lida pelo JS), para funcionar com a app fechada. Com confiança alta (pacote identificado + hora + remetente oficial), o registo é **automático com “Desfazer”**; com confiança baixa, fica a notificação “Confirmar?”.

> Atenção ao texto em Privacidade: “O texto das SMS nunca sai do telemóvel” tem de continuar verdade também no feedback de SMS não reconhecidas — pedir consentimento explícito e mascarar números/valores antes de enviar.

---

## 4. Segundo plano: o que é possível e o que não é

| Desejo | Possível? | Como |
|---|---|---|
| Medir consumo com a app fechada | **Sim** | WorkManager (F1) |
| Avisar saldo baixo / pacote a acabar com a app fechada | **Sim** | O mesmo worker calcula o saldo estimado e publica a notificação; os alertas por hora (24 h / 3 h antes) já estão bem agendados com `expo-notifications` |
| Atualizar widget | **Sim** | O worker chama `updateAppWidget` |
| Ler SMS ao chegar | Sim (§3) | Receiver ou listener de notificações |
| **Desligar os dados em 2.º plano de outra app** | **Não diretamente.** Só apps de sistema (`MANAGE_NETWORK_POLICY`). Hoje a app abre a página da app nas Definições — é o máximo sem VPN |
| Bloquear dados móveis de apps escolhidas | **Sim, com `VpnService` local** (técnica do NetGuard): a VPN aceita só as apps bloqueadas (`addAllowedApplication`) e descarta os pacotes — não é preciso reencaminhar tráfego. Ativa só em rede móvel. “Só em 2.º plano” aproxima-se com “bloquear com ecrã desligado” | Funcionalidade *premium* forte (“Poupar dados”). Custos: ocupa a VPN do sistema (conflito com VPN do utilizador), exige declaração `VpnService` na Play e notificação persistente |
| Correr USSD sozinho em fundo | **Não** de forma fiável (precisa de ecrã e o diálogo da operadora) | Manter iniciado pelo utilizador |

Mostrar ao utilizador, em Privacidade, o **estado real do segundo plano** (“última medição há 12 min · OK”), não só as permissões.

---

## 5. Widget

Não existe. Para este produto é o ecrã principal: o utilizador quer ver “2,7 GB · expira hoje 08:28” sem abrir nada.

- **Implementação:** nativo no módulo (Jetpack Glance ou `RemoteViews`), não em JS. A app (e o worker) escrevem um *snapshot* pequeno (`SharedPreferences`/DataStore): pacote, livres, total, expira, ritmo, atualizado‑às. O widget só lê. Alternativa JS: `react-native-android-widget`, mas depende de arrancar o RN para cada atualização.
- **Tamanhos:** 2×1 (anel + GB livres), 4×2 (anel + expira + top app + botão “Registar”). Cores Material You dinâmicas, modo escuro.
- **Ações:** toque → Início; botão “Atualizar saldo” → abre a sessão USSD; botão “+” → `datasense://registar`.
- **Estados:** sem pacote, sem permissão de utilização, dados desatualizados (>3 h) — todos com texto, nunca valores vazios.
- Atualização: pelo worker (≤15 min) e sempre que um registo/leitura muda.

---

## 6. IA: como implementar com tools

### Hoje
`POST /v1/ask` → [`ask()` em `server/src/domain/insights.ts`](../server/src/domain/insights.ts): expressões regulares para 6 intenções. Perguntas fora disso respondem “Ainda não sei responder a isso”. O ponto forte: **as funções de domínio já são as tools certas** e já devolvem o cálculo.

### Arquitetura recomendada
```
App ──pergunta──▶ /v1/assistant (servidor: autenticação, limites, chave do Kilo)
                      │  Kilo Gateway (OpenAI-compatível; tools, streaming SSE)
App ◀──tool_use─────┘  as tools correm NO TELEMÓVEL (os dados estão lá no modo local)
App ──tool_result──▶ /v1/assistant ──▶ resposta final em streaming
```
- **A chave da API nunca vai no APK.** O servidor é um *relay* fino: junta o *system prompt* e as definições das tools, chama o modelo, devolve os pedidos de tool à app. A app executa as tools sobre a SQLite local (as mesmas funções do domínio) e devolve os resultados. Funciona igual com o servidor remoto.
- **Tools de leitura** (sem confirmação): `get_active_packages`, `get_usage_by_app(from,to,net)`, `get_heatmap(from,to,app?)`, `estimate_need()`, `get_ideal_plans(operator)`, `get_spend_by_month(n)`, `get_lost_packages()`, `search_catalog(operator, maxPrice?, minGb?, days?)`, `get_balance_readings(recordId)`.
- **Tools de ação** (a app mostra um cartão “Confirmar”, nunca executa sozinha): `register_package`, `add_balance_reading`, `set_alert`, `open_app_data_settings(package)`, `block_app_mobile_data` (se existir a VPN).
- **Regras no *system prompt*:** números só a partir de tools; mostrar o cálculo (o cartão “Cálculo com os teus dados” já existe — manter); português de Moçambique; respostas curtas; dizer quando faltam dados.
- **Fallback sem rede:** o motor de regex atual continua como resposta offline.
- **Custos e controlo:** modelos gratuitos do Kilo Gateway em cadeia com fallback, limite diário por utilizador no servidor, registo de tokens por pedido.
- **Modelo:** o relay usa o Kilo Gateway com uma cadeia de modelos gratuitos (`ASSISTANT_MODELS`: `meta/muse-ember-1.1:free`, `nvidia/nemotron-3.5-super-vl:free`, `kilo-auto/free`), com fallback automático e streaming SSE (o nemotron é pedido sem streaming). Custo por pergunta ≈ zero, mas sem garantias de qualidade/disponibilidade e com a privacidade dos modelos gratuitos (ver `server/README.md`). Decisão em aberto: migrar para um modelo pago se a qualidade não chegar.
- **IA proativa** (mais valor que o chat): resumo semanal escrito pelo modelo a partir dos números já calculados; explicação de anomalias (“TikTok gastou 3× mais na terça entre 22h e 1h”); sugestão de renovação 6 h antes de expirar.

---

## 7. Dados armazenados e metadados

### Inventário atual
| Onde | O quê |
|---|---|
| Servidor / SQLite local | `users` (telefone, nome, email, operadora, hash da palavra‑passe, settings JSON), `sessions`, `login_attempts`, `records`, `idempotency`, `readings`, `usage_hourly` (hora × app × rede × SIM), `feedback` |
| SecureStore | tokens |
| AsyncStorage | cache de registos, fila offline, cursor de consumo, SMS tratadas, estado do dispositivo, catálogo |

### Lacunas
1. **Snapshot do pacote no registo** (§1.2) e `sim_slot`/`msisdn` no registo (§1.3).
2. **Agregados diários** `usage_daily(user, day_local, package_name, net, sim, fg, bg)`, mantidos pelo upsert horário. Insights, “Pacote ideal” e “Perguntar” usam os diários; o horário fica só para o mapa de horas. Resolve o §1.6.
3. **Retenção:** horário 90 dias, diário 2 anos, configurável e explicado em Privacidade.
4. **Telefone não verificado:** qualquer pessoa cria conta com qualquer número. Antes de pagamentos (M‑Pesa) é obrigatório OTP por SMS.
5. **Metadados de dispositivo e versão:** a versão está escrita à mão em 5 sítios (`'1.0.0'` em `sheets.tsx`, `AboutScreen`, `SettingsScreen`, `AccountScreen`, `UsageAccessScreen`). Usar `expo-application`. Guardar em `sessions`: versão da app, modelo, fabricante, Android, *flavor*. São essenciais para tracing e suporte.
6. **Proveniência de cada número:** em cada leitura/registo guardar `source` (já existe), `confidence` e, para SMS, o `smsKey` (já usado como chave de idempotência) — permite auditoria e “Desfazer” fiável.
7. **Eventos de domínio** (tabela `events` local, ring buffer): pacote registado, leitura, alerta mostrado, alerta tocado, SMS detetada/aceite/recusada. Base para métricas de produto e para o widget/IA.
8. **Conta obrigatória no modo local:** criar conta com palavra‑passe para dados que nunca saem do telemóvel é atrito sem benefício, e desinstalar apaga tudo. Proposta: **local-first sem login** para começar; conta (com OTP) só para cópia de segurança, vários dispositivos e Premium.

---

## 8. Tracing e observabilidade

Hoje: zero no cliente; no servidor, logs JSON básicos.

| Camada | Proposta |
|---|---|
| Crashes e erros JS + nativos | **Sentry** (`@sentry/react-native` com plugin Expo; apanha crashes Kotlin e ANR). Contexto: versão, *flavor*, fabricante, Android, operadora, modo local/remoto — **nunca** telefone, SMS ou nomes |
| Saúde da recolha | Métricas por execução do worker: duração, buckets lidos, erro, hora da última medição. Alerta interno se >X% dos utilizadores de um fabricante falham |
| Ecrã “Diagnóstico” | Em *Sobre*: últimos 50 eventos do ring buffer local, estado de permissões, última sincronização, botão “Enviar relatório” (com consentimento) |
| Analítica de produto | Opt-in real, ligado ao switch “Partilhar estatísticas anónimas” (que hoje **não faz nada**). PostHog ou equivalente, eventos do §7.7 sem dados pessoais. Funil: instalação → acesso de utilização → 1.º pacote → 7 dias ativo |
| Servidor | `request_id` propagado (header) cliente ↔ servidor, latência por rota, contagem de tokens da IA por utilizador |
| Precisão | Métrica-chave do produto: **erro médio entre saldo estimado e saldo lido** (cada leitura USSD/SMS é um ponto de verdade). Mostra se a medição melhora ou piora por fabricante |

---

## 9. Consistência de ecrãs, ações e visual

### Definições que prometem e não fazem
| Definição | Problema |
|---|---|
| Idioma (EN, Xichangana) | Não há i18n; todo o texto está em português no código. Ou retirar as opções, ou introduzir i18n (`i18next`) — Xichangana/Emakhuwa seriam um diferencial real |
| “Aviso a X%” (saldo baixo) | Não ligado (§1.5) |
| Partilhar estatísticas anónimas | Gravado e nunca lido |
| *Catálogo de pacotes* em Definições | Abre o ecrã *Operadora e SIM* (`to: 'SettingsSim'`) |
| Exportar | Privacidade exporta **CSV** por partilha de texto; Pacotes exporta **Excel**. Unificar num só “Exportar” |

### Ações duplicadas ou ambíguas
- **Registar pacote** tem 4 entradas no Início (FAB “Pacote”, botão “Outro”, estado vazio, SMS). O FAB sobrepõe-se à lista “Mais consumo neste pacote” (visível na captura). Manter FAB + SMS; retirar “Outro”.
- **“Renovei agora”** regista e substitui sem confirmação — um toque acidental altera o histórico. Pôr “Desfazer” no snackbar (como já existe nas SMS) ou confirmação.
- **Ícone de lupa no Início abre “Perguntar”**, que já é uma aba com ícone ✨. Lupa sugere pesquisa. Remover ou trocar por ✨ — ou fazer dela uma pesquisa real (apps, pacotes, definições).
- **Atualizar saldo** (USSD) existe só dentro do detalhe do pacote; devia estar no cartão principal do Início e no widget — é a ação mais frequente.

### Visual
- O **Perguntar** não usa `Scaffold`: barra superior diferente, título não colapsa como nos outros separadores; os *chips* de sugestões ficam cortados à esquerda; botão de enviar quadrado (raio 16) ao lado de um campo em pílula (raio 28).
- **Barra do Início:** o avatar não está encostado à direita (as ações seguem o título em vez de ficarem no fim).
- **Tokens ignorados:** `SHAPE`/`SPACE` existem em `theme/tokens.ts`, mas há raios soltos nos ecrãs (4, 5, 12, 14, 16, 18, 20, 22, 24, 28) — 5, 14, 18 e 22 não existem na escala. Há cores fixas em `OperatorScreen` e `SimScreen` (cores de marca: aceitável, mas centralizar em `data/brands.ts`).
- **Estados por ecrã:** Alertas, SIM, Aparência e Conta não têm estados de carregamento/erro; o Perguntar não tem estado offline explícito (mostra o erro da API dentro da bolha).
- **Nomenclatura:** “Pacote”, “Registar pacote”, “Outro”, “Renovei agora” — definir verbos fixos: *Registar*, *Renovar*, *Atualizar saldo*, *Ver tudo*.

Para uma passagem completa ecrã a ecrã, a próxima etapa é uma revisão de design com as capturas atuais (posso fazer com `/design:design-critique`).

---

## 10. Pronto para publicar?

| Item | Estado |
|---|---|
| Keystore de release, `versionCode` automático | Falta |
| Política de privacidade e termos (URL público) | Link existe no texto da Conta, sem URL |
| Apagar conta também por página web (exigência da Play) | Só dentro da app |
| Declarações Play: `PACKAGE_USAGE_STATS`, `READ_SMS`, `CALL_PHONE`, acessibilidade, (`VpnService`) | Por fazer; ver §3 — recomendo a *flavor* `play` sem SMS/acessibilidade |
| Movitel sem catálogo | A app aceita Movitel no registo mas não deixa registar pacotes — ou se obtém o catálogo, ou se avisa logo no onboarding |
| Códigos USSD de saldo de resposta única | Todos `null` |
| Lei de dados aplicável em Moçambique | Validar com jurídico antes de qualquer uso agregado de dados (§11) |

---

## 11. Monetização

Contexto: utilizador muito sensível ao preço, que compra pacotes diários/semanais, paga com **M‑Pesa / e‑Mola / mKesh**, e instala apps por APK com frequência. Anúncios contradizem a proposta (gastam dados do utilizador).

| Modelo | Como | Prós | Contras |
|---|---|---|---|
| **1. Comissão na compra de pacotes** (recomendado) | “Pacote ideal” → **Comprar** → pagamento M‑Pesa → ativação via operadora ou distribuidor de recargas | Alinhado com o valor da app (recomenda e vende o certo); receita por transação sem pedir subscrição | Precisa de parceria (operadora ou agregador de recargas). Sem parceria, o botão só abre o USSD (sem comissão) |
| **2. DataSense+ (freemium)** | ~50–100 MZN/mês (menos que um pacote semanal). Premium: bloqueio de apps em dados móveis (VPN), IA ilimitada, widgets grandes, histórico >90 dias, dual SIM completo, exportação | Receita recorrente | Na Play, bens digitais exigem **Google Play Billing** (verificar se Moçambique tem faturação alternativa). Na *flavor* direta, M‑Pesa C2B |
| **3. Parcerias / white-label com operadora** | A operadora distribui o DataSense com a sua marca, ou paga por *leads* de pacote | Volume | Negociação longa; perda de neutralidade |
| **4. Dados agregados anónimos** | Relatórios de padrões de consumo para operadoras/ISPs | Margem alta | Só com consentimento explícito (o switch atual), anonimização forte e enquadramento legal; risco reputacional |
| 5. Anúncios | — | — | **Não recomendo** |

Sequência sugerida: lançar grátis → medir retenção → **comissão (1)** assim que houver parceria → **DataSense+ (2)** com a funcionalidade de bloqueio como âncora. A métrica que vende a qualquer parceiro: **MZN poupados por utilizador/mês** (a app já calcula MB perdidos e custo/GB — falta pô-la em destaque).

---

## 12. Roteiro

**Fase 1 — Números certos e app honesta (1–2 semanas)**
1. Corrigir §1.1 (saldo após leitura), §1.2 (snapshot de preço/volume, migração 4), §1.3 (SIM).
2. Ligar o aviso de saldo baixo; retirar ou implementar idioma, estatísticas anónimas; corrigir o destino do “Catálogo”.
3. `expo-application` para a versão; Sentry; `syncUsage` com erros reportados.
4. Agregados diários + retenção (§7.2–3).

**Fase 2 — Funcionar com a app fechada (2–3 semanas, precisa de telemóveis reais: 1 Transsion, 1 Xiaomi, 1 Samsung)**
5. Worker nativo WorkManager (F1/F2) a escrever na SQLite.
6. Alertas de saldo e expiração calculados pelo worker.
7. Widget 2×1 e 4×2.
8. Onboarding de bateria por fabricante + estado “última medição” visível.

**Fase 3 — SMS automática e distribuição (2 semanas)**
9. *Flavors* `play` / `direct`; NotificationListener (play) e receiver de SMS (direct); registo automático com “Desfazer”.
10. Declarações da Play, privacidade pública, apagar conta por web, keystore.

**Fase 4 — IA e monetização (3–4 semanas)**
11. Relay `/v1/assistant` + tools locais + confirmação de ações + fallback offline.
12. Local-first sem login obrigatório; conta com OTP para cópia de segurança e Premium.
13. DataSense+ e/ou compra de pacotes com comissão; bloqueio por VPN como funcionalidade premium.

---

## 13. Decisões que precisas de tomar

1. **Canal de distribuição:** Play Store, APK direto, ou ambos (*flavors*)? Decide SMS, USSD por acessibilidade e meios de pagamento.
2. **Servidor:** manter o modo local por omissão ou passar a local-first com conta opcional na cloud? A IA e o Premium precisam de um servidor de qualquer forma.
3. **Modelo de IA:** modelos gratuitos do Kilo (custo zero, sem garantias) ou um modelo pago — medir a qualidade antes de decidir.
4. **Monetização principal:** comissão em pacotes (precisa de parceiro) ou subscrição.
5. **Bloqueio de apps por VPN:** avançar? É a funcionalidade mais diferenciadora, mas a mais custosa de manter.
