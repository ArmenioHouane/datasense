# Assistente de IA (Perguntar)

O assistente corre num relay `POST /v1/assistant` (sem estado). O servidor chama os modelos; as **tools correm no telemóvel**
e só devolvem resultados agregados (≤ 8 KB). A resposta chega em **streaming** (SSE: `delta`, `tool_use`, `final`, `error`; o modelo nunca é enviado à app).

## Modo servidor vs. modo local

| Modo | Base do pedido | Autenticação |
|---|---|---|
| Servidor (URL da API não é `local://`) | o mesmo URL da API | `Authorization: Bearer <access token>` (renovado como nos outros pedidos) |
| Local (APK por omissão, `local://device`) | `EXPO_PUBLIC_ASSISTANT_URL` (sem barra final) | `X-Install-Id: <uuid>` aleatório (chave `ds.installId.v1`) |

- No modo local, **sem `EXPO_PUBLIC_ASSISTANT_URL` o assistente fica indisponível**: não há pedido de rede nem diálogo de
  consentimento e o “Perguntar” usa o classificador local.
- `EXPO_PUBLIC_ASSISTANT_URL` fica embutido no APK (é público; o relay tem de limitar o uso por `X-Install-Id`/IP).
- `EXPO_PUBLIC_ASSISTANT=0` desliga o assistente; em testes (jest) está sempre desligado.

## O que a app envia

- As mensagens da conversa (só texto), os resultados agregados das tools, a hora atual, o fuso e a operadora.
- **Nunca** o nome, o telefone nem o email. O id de instalação é aleatório e não identifica a pessoa.
- O texto das perguntas pode ser registado pelo fornecedor de IA (a app não mostra qual nem que modelo): a app avisa no
  consentimento (chave `ds.assistantConsent.v2`) e aconselha a não escrever dados pessoais.

## Tools

`get_active_package`, `get_usage_by_app`, `get_usage_summary`, `get_package_history`, `get_ideal_plan`, `get_hourly_pattern`,
`propose_register_package`, `list_packages`, `get_usage_by_day`, `get_insights`, `open_screen`, `get_package_forecast`, `compare_periods`.

- `open_screen` não navega: a UI mostra um botão “Abrir …” que o utilizador toca.
- `get_usage_by_day` faz um `usage.overview` por dia local (até 30, em lotes de 5): o `heatmap` agrega por dia da semana e
  hora, não por data. O dia de hoje é parcial.

## Streaming

`src/api/sse.ts` (parser puro) e `src/api/assistantStream.ts`. Timeout por inatividade (30 s sem bytes); teto total de 150 s
por pergunta. No telemóvel usa `fetch` de `expo/fetch` (corpo em stream). Stream cortado com texto parcial → resposta
marcada “interrompida” com “Tentar novamente”.
