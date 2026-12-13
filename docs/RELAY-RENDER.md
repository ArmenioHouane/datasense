# Relay do assistente no Render (só em horas definidas)

O relay é o servidor em `server/` a correr no Render. Guarda a chave do Kilo e faz a ponte entre a app e a IA.
A app em modo local não tem servidor próprio, por isso é por aqui que o assistente funciona.

## 1. Criar o serviço (uma vez)

1. Em [render.com](https://render.com), **New › Blueprint**, e escolhe o repositório `datasense`.
   O Render lê o `render.yaml` e cria o serviço `datasense-relay` (plano gratuito, região Frankfurt).
2. Quando pedir **KILO_API_KEY**, cola a chave. Fica só no Render; nunca vai para o repositório.
3. Espera pelo primeiro deploy e abre `https://<nome>.onrender.com/health`: deve responder `{"ok":true,...}`.

O `AUTH_SECRET` é gerado pelo Render. Os limites (30 perguntas por instalação/dia, 60 por IP, 500 no total)
estão no `render.yaml` e mudam-se lá.

## 2. Dizer à app onde está o relay

No GitHub: **Settings › Secrets and variables › Actions › Variables**, cria
`ASSISTANT_URL = https://<nome>.onrender.com` (sem barra no fim, tem de ser HTTPS). O próximo APK já o usa.

## 3. Horas de funcionamento (liga/desliga automático)

O workflow `Relay (horário)` suspende e retoma o serviço pela API do Render. Fora da janela o serviço está
desligado e a app usa o "Perguntar" clássico, sem erros visíveis.

Para o ativar:

1. No Render: **Account Settings › API Keys › Create API Key**.
2. No GitHub, **Secret** `RENDER_API_KEY` = essa chave.
3. No GitHub, **Variable** `RENDER_SERVICE_ID` = o id do serviço (`srv-...`, está no URL do serviço no Render).

Janela por omissão: **07:00 a 20:00 em Maputo** (05:00 e 18:00 UTC). Para mudar, edita os dois `cron` em
`.github/workflows/relay-schedule.yml` (estão em UTC; Maputo é UTC+2) e a comparação `0 5 * * *` no passo "Decidir".
Também se pode ligar ou desligar à mão em **Actions › Relay (horário) › Run workflow** (resume, suspend ou status).

Sem `RENDER_SERVICE_ID` o workflow não faz nada.

## 4. Coisas a saber

- **Arranque a frio:** no plano gratuito, um serviço que acabou de ser retomado (ou que esteve parado 15 min)
  demora até cerca de 1 minuto a responder. Convém que a janela comece uns minutos antes do uso real.
- **Os limites estão em memória** e voltam a zero quando o serviço é suspenso e retomado.
- **A chave do Kilo expira em cerca de 30 dias.** Quando caducar, o relay devolve "assistente indisponível" e
  a app cai no "Perguntar" clássico. Para renovar: Render › o serviço › Environment › `KILO_API_KEY`.
- **Privacidade:** o relay não regista o conteúdo das perguntas, só modelo, tokens, duração e estado. Os modelos
  gratuitos de terceiros podem registá-las do lado deles (o `kilo-auto/free` em especial).
- **Minutos do GitHub Actions:** o agendador corre 2 vezes por dia, cerca de 1 minuto cada.
