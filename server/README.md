# DataSense API

Backend do DataSense: contas, sessões, catálogo de pacotes, registos, leituras de saldo,
consumo por app/hora, conciliação, insights, pacote ideal e “Perguntar”.

- **Node.js ≥ 22.18** (testado em 24). Sem dependências de runtime: `node:sqlite`, `node:crypto`, `node:http`.
- Persistência em SQLite (WAL, chaves estrangeiras, migrações versionadas em `src/db.ts`).

```bash
cp .env.example .env      # definir AUTH_SECRET
npm start                 # API em http://localhost:8080
npm test                  # 13 testes de integração contra o servidor HTTP real
npm install && npm run typecheck
```

Docker: `docker build -t datasense-api . && docker run -p 8080:8080 -v ds-data:/data -e AUTH_SECRET=… datasense-api`

## Configuração externa necessária

| Variável | Obrigatória | Nota |
|---|---|---|
| `AUTH_SECRET` | **Sim, em produção** (≥ 32 caracteres) | `openssl rand -base64 48`. Mudar invalida todas as sessões. Sem ela, em produção o servidor recusa arrancar |
| `DB_PATH` | Não | Usar um volume persistente e fazer cópias de segurança do ficheiro |
| `PORT`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`, `CORS_ORIGINS` | Não | Ver `.env.example` |

### Assistente (relay para o Kilo Gateway)

`POST /v1/assistant` fala com o Kilo Gateway (API compatível com OpenAI, com streaming SSE). Sem `KILO_API_KEY` o assistente responde 503 `ASSISTANT_DISABLED`.

| Variável | Por omissão | Nota |
|---|---|---|
| `KILO_API_KEY` | vazia (assistente desligado) | Só no servidor. **A chave é um JWT que expira em ~30 dias**: um 401 do Kilo significa chave inválida/expirada e o assistente passa a responder `ASSISTANT_DISABLED` até ser renovada |
| `KILO_BASE_URL` | `https://ai-gateway.kilo.ai/api/v1` | |
| `ASSISTANT_MODELS` | `meta/muse-ember-1.1:free,nvidia/nemotron-3.5-super-vl:free,kilo-auto/free` | Cadeia separada por vírgulas; se um modelo falha antes de enviar texto, passa-se ao seguinte. O `nemotron-3.5-super-vl` não suporta streaming (é pedido com `stream:false`) |
| `ASSISTANT_DAILY_LIMIT` | `30` | Perguntas por dia por utilizador (ou por instalação, no modo anónimo) |
| `ASSISTANT_ANON` | desligado (`1` liga) | Aceita pedidos sem sessão com o cabeçalho `X-Install-Id` (8–64 caracteres `A-Za-z0-9-`) |
| `ASSISTANT_ANON_IP_DAILY_LIMIT` | `60` | Limite diário por IP (só anónimos) |
| `ASSISTANT_GLOBAL_DAILY_LIMIT` | `2000` | Limite diário global (só anónimos) |

Privacidade: o servidor nunca regista o conteúdo das mensagens nem das respostas, nem a chave; só modelo, tokens, tempos e estados. Mas os **modelos gratuitos podem guardar/usar os prompts** (em especial `kilo-auto/free`, que pode registar prompts): a política de privacidade da app deve dizê-lo e a app não deve enviar dados pessoais. Os contadores de quota são em memória (reiniciam com o processo).

Em produção: servir atrás de HTTPS (proxy/load balancer). O limite por IP é em memória — com várias
instâncias, colocar o limite no proxy.

### Desenvolvimento atrás de proxy corporativo

O `fetch` do Node ignora `HTTPS_PROXY` por omissão (o `curl` não). Para o relay chegar ao Kilo a partir de uma rede
assim, usa **Node ≥ 22.21 (ou 24)** e arranca com `NODE_USE_ENV_PROXY=1` (e, se o proxy inspeciona TLS,
`NODE_USE_SYSTEM_CA=1`). Em produção, num servidor com acesso direto à internet, nada disto é preciso.

## Endpoints

Todas as rotas exceto `auth/*`, `catalog` e `health` exigem `Authorization: Bearer <accessToken>`.
Erros: `{ "error": { "code", "message", "details?", "requestId" } }` com mensagens em português.

| Método | Rota | |
|---|---|---|
| POST | `/v1/auth/register` | nome, telefone (82–87), palavra-passe (≥ 8, letras e números), operadora |
| POST | `/v1/auth/login` | bloqueio após 5 falhas em 15 min; mensagem igual para número inexistente |
| POST | `/v1/auth/refresh` | rotação; reutilizar um refresh token revoga toda a família de sessões |
| POST | `/v1/auth/logout` | revoga a sessão (o access token deixa de valer imediatamente) |
| GET / PATCH | `/v1/me` | perfil (nome, email, operadora) + definições |
| PUT | `/v1/me/settings` | atualização parcial validada (tema, cor, alertas, limiar, fuso…) |
| POST | `/v1/me/password` | termina as outras sessões |
| GET / DELETE | `/v1/me/sessions[/:id]` | dispositivos com sessão |
| GET | `/v1/me/export.csv` | histórico em CSV (protegido contra injeção de fórmulas) |
| DELETE | `/v1/me/data` · `/v1/me` | apagar dados · apagar conta (com palavra-passe) |
| GET | `/v1/catalog` | 41 pacotes, 3 operadoras, com ETag |
| GET | `/v1/records?status=all\|active\|expired\|loss` | lista + resumo + contagens por filtro + gasto por mês |
| POST | `/v1/records/check` | conflito com pacote ativo da mesma operadora |
| POST | `/v1/records` | `Idempotency-Key`; `mode`: new / accumulate / replace; deteta duplicados |
| GET / PATCH / DELETE | `/v1/records/:id` | apagar = “Desfazer” (repõe os registos substituídos) |
| POST | `/v1/records/:id/readings` | saldo lido da operadora (USSD/SMS/manual) |
| GET | `/v1/records/:id/reconciliation` | comprado vs operadora vs dispositivo, custo real, consumo por dia |
| POST | `/v1/usage` | consumo por app e hora (substitui ao reenviar) |
| GET | `/v1/usage/apps` · `/v1/usage/heatmap` | por app (com variação) · mapa 7×24 no fuso do utilizador |
| GET | `/v1/insights` · `/v1/insights/ideal` | insights e pacote ideal calculados dos dados reais |
| POST | `/v1/ask` | respostas determinísticas com o cálculo usado |

**Consumo de cada pacote:** a última leitura de saldo da operadora é autoritativa; sem leitura, o consumo
medido no telemóvel é atribuído aos pacotes válidos em cada hora, gastando primeiro o mais antigo.
