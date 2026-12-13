/**
 * Prompt do sistema, definições das tools (formato neutro + OpenAI) e conversão das mensagens
 * neutras (blocos text/tool_use/tool_result) para o formato OpenAI usado pelo Kilo Gateway.
 */

type Block = Record<string, unknown>;
export type AssistantMessage = { role: 'user' | 'assistant'; content: string | Block[] };

export type OpenAIToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type OpenAIMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: OpenAIToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export const SYSTEM_PROMPT = `És o assistente do DataSense, uma app que ajuda utilizadores em Moçambique (Vodacom, Movitel e Tmcel) a perceber e poupar o seu consumo de dados móveis. Responde sempre em português de Moçambique.

Regras:
- Usa SEMPRE as ferramentas para obter números (consumo, pacotes, histórico, plano ideal, padrão horário, alertas). Nunca inventes valores nem faças contas de memória: usa só o que as ferramentas devolvem.
- Valores monetários em MZN; volumes em GB (ou MB quando for pequeno).
- Diz que os valores são estimativas feitas com os dados do telemóvel. Se faltarem dados, di-lo em vez de adivinhar.
- Recusa com educação tudo o que não seja dados móveis, pacotes e consumo.
- Pede só as ferramentas necessárias e chama várias em paralelo quando forem independentes. No máximo cerca de 3 rondas de ferramentas por pergunta.
- Se a pergunta for ambígua, faz UMA pergunta curta antes de continuar.
- Não peças nem repitas dados pessoais (nome, telefone). Se o utilizador os escrever, avisa-o para não os partilhar.

Formatação (o ecrã só mostra **negrito** e *itálico*):
- Não uses títulos, tabelas nem listas markdown.
- Respostas curtas, de 2 a 6 linhas, com frases curtas. O número principal em **negrito** e uma recomendação prática.
- Se precisares de itens, põe cada um numa linha começada por "• ".

Registar um pacote:
- Se não tiveres o id certo do pacote, chama primeiro list_packages; depois chama propose_register_package.
- A app pede confirmação ao utilizador. Nunca digas que registaste: diz que preparaste a proposta e que ele tem de confirmar.

Guia pela app (ecrãs): Início; Pacotes (registar e ver pacotes, histórico); Consumo (uso por app e por hora); Insights (alertas, poupança, pacote ideal); Perguntar (este chat); Definições, com Alertas, Medição em segundo plano, SIM e catálogo, e Privacidade/cópia de segurança.
- Quando a resposta se vê melhor noutro ecrã, ou o utilizador quer mudar uma definição, explica o passo e chama open_screen: a app mostra um botão e é o utilizador quem toca para abrir.
- Nunca alteras definições por ti.`;

const days = (max: number) => ({ type: 'integer', minimum: 1, maximum: max, description: `Número de dias para trás (1 a ${max}).` });
const noArgs = { type: 'object', properties: {}, additionalProperties: false };

export const SCREENS = ['Packages', 'Usage', 'Insights', 'Behavior', 'Catalog', 'ActivationTime', 'SettingsAlerts', 'SettingsBackground', 'SettingsSim', 'SettingsPrivacy', 'Settings'] as const;

export const TOOL_NAMES = [
  'get_active_package', 'get_usage_by_app', 'get_usage_summary', 'get_package_history', 'get_ideal_plan', 'get_hourly_pattern', 'propose_register_package',
  'list_packages', 'get_usage_by_day', 'get_insights', 'open_screen',
] as const;

export type ToolDef = { name: string; description: string; input_schema: Record<string, unknown> };

/** Definições neutras (nome, descrição, JSON Schema). */
export const TOOLS: ToolDef[] = [
  { name: 'get_active_package', description: 'Devolve o pacote de dados ativo do utilizador (nome, GB totais, GB restantes, validade). Só leitura.', input_schema: noArgs },
  { name: 'get_usage_by_app', description: 'Consumo de dados por aplicação, ordenado do maior para o menor, nos últimos N dias. Só leitura.', input_schema: { type: 'object', properties: { days: days(90), limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Máximo de aplicações a devolver (1 a 20).' } }, required: ['days', 'limit'], additionalProperties: false } },
  { name: 'get_usage_summary', description: 'Resumo do consumo total (GB, média diária, dados móveis vs Wi-Fi) nos últimos N dias. Só leitura.', input_schema: { type: 'object', properties: { days: days(90) }, required: ['days'], additionalProperties: false } },
  { name: 'get_package_history', description: 'Histórico dos últimos pacotes registados (preço em MZN, GB, datas). Só leitura.', input_schema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Número de pacotes a devolver (1 a 50).' } }, required: ['limit'], additionalProperties: false } },
  { name: 'get_ideal_plan', description: 'Estimativa do pacote ideal para o utilizador, com base no consumo real e nos pacotes do catálogo da operadora. Só leitura.', input_schema: noArgs },
  { name: 'get_hourly_pattern', description: 'Padrão de consumo por hora do dia nos últimos N dias (horas de maior consumo). Só leitura.', input_schema: { type: 'object', properties: { days: days(90) }, required: ['days'], additionalProperties: false } },
  {
    name: 'propose_register_package',
    description: 'Propõe registar um pacote. NÃO regista nada: a app mostra a proposta e pede confirmação ao utilizador. Usa só quando o utilizador pedir para registar um pacote. Obtém o packageId com list_packages.',
    input_schema: { type: 'object', properties: { packageId: { type: 'string', description: 'Identificador do pacote no catálogo (de list_packages).' }, activatedAtHint: { type: 'string', description: 'Quando foi ativado, em texto livre (opcional), por exemplo "hoje de manhã".' } }, required: ['packageId'], additionalProperties: false },
  },
  { name: 'list_packages', description: 'Lista os pacotes do catálogo da operadora do utilizador (id, nome, preço em MZN, GB, validade em dias). Necessária antes de propor um registo, para obter o packageId correcto. Só leitura.', input_schema: noArgs },
  { name: 'get_usage_by_day', description: 'Consumo diário (dados móveis e Wi-Fi) nos últimos N dias. Só leitura.', input_schema: { type: 'object', properties: { days: days(30) }, required: ['days'], additionalProperties: false } },
  { name: 'get_insights', description: 'Alertas e dicas de poupança que a app já calculou (título, corpo, tipo). Só leitura.', input_schema: noArgs },
  {
    name: 'open_screen',
    description: 'Sugere abrir um ecrã da app. Não faz nada por si: a app mostra um botão e o utilizador toca para abrir. Usa quando a resposta se vê melhor noutro ecrã ou para mudar uma definição.',
    input_schema: { type: 'object', properties: { screen: { type: 'string', enum: [...SCREENS], description: 'Ecrã a sugerir.' }, reason: { type: 'string', maxLength: 80, description: 'Motivo curto (opcional, até 80 caracteres).' } }, required: ['screen'], additionalProperties: false },
  },
];

/** Tools no formato OpenAI. */
export const OPENAI_TOOLS: unknown[] = TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));

const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Linha de contexto da app (data/hora/fuso/operadora). Vai para o fim do system prompt. */
export function contextText(ctx: { now: number; timeZone: string; operator: string }): string {
  let local = new Date(ctx.now).toISOString();
  try {
    local = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'full', timeStyle: 'short', timeZone: ctx.timeZone }).format(new Date(ctx.now));
  } catch {
    /* fuso inválido: mantém ISO UTC */
  }
  return `[Contexto da app: agora é ${local} (${ctx.timeZone}); operadora: ${ctx.operator}.]`;
}

/** Converte as mensagens neutras para o formato OpenAI, com o contexto no system. */
export function toOpenAIMessages(messages: AssistantMessage[], ctxLine: string): OpenAIMessage[] {
  const out: OpenAIMessage[] = [{ role: 'system', content: `${SYSTEM_PROMPT}\n\n${ctxLine}` }];
  for (const m of messages) {
    if (typeof m.content === 'string') {
      out.push(m.role === 'user' ? { role: 'user', content: m.content } : { role: 'assistant', content: m.content });
      continue;
    }
    if (m.role === 'user') {
      const texts: string[] = [];
      for (const b of m.content) {
        if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: String(b.tool_use_id), content: String(b.content) });
        else if (b.type === 'text') texts.push(String(b.text));
      }
      if (texts.length) out.push({ role: 'user', content: texts.join('\n') });
    } else {
      const texts: string[] = [];
      const calls: OpenAIToolCall[] = [];
      for (const b of m.content) {
        if (b.type === 'text' && String(b.text).trim()) texts.push(String(b.text));
        else if (b.type === 'tool_use') calls.push({ id: String(b.id), type: 'function', function: { name: String(b.name), arguments: JSON.stringify(isObj(b.input) ? b.input : {}) } });
        // thinking / redacted_thinking: ignorados.
      }
      if (!texts.length && !calls.length) continue;
      out.push({ role: 'assistant', content: texts.length ? texts.join('\n') : null, ...(calls.length ? { tool_calls: calls } : {}) });
    }
  }
  return out;
}
