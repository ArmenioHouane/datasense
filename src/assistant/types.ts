/** Contrato do POST /v1/assistant (sem estado: o cliente reenvia as mensagens e executa as tools). */
export type TextBlock = { type: 'text'; text: string };
export type ToolUseBlock = { type: 'tool_use'; id: string; name: string; input: unknown };
export type ToolResultBlock = { type: 'tool_result'; tool_use_id: string; content: string };
/** Blocos devolvidos pelo servidor em `assistantContent` são opacos: reenviam-se inalterados. */
export type Block = TextBlock | ToolUseBlock | ToolResultBlock | { type: string; [k: string]: unknown };

export type AssistantMessage = { role: 'user' | 'assistant'; content: string | Block[] };
/** `summary`: resumo compacto (~300 caracteres) calculado no telemóvel; sem SMS nem saldo/crédito. */
export type AssistantContext = { now: number; timeZone: string; operator: string; summary?: string };
export type AssistantRequest = { messages: AssistantMessage[]; context: AssistantContext; /** true = resposta em SSE (o relay envia o texto à medida que chega). */ stream?: boolean };
export type AssistantUsage = { inputTokens: number; outputTokens: number; cacheReadTokens: number };
export type ToolCall = { id: string; name: string; input: unknown };

export type AssistantResponse =
  | { type: 'final'; text: string; usage: AssistantUsage; model?: string }
  | { type: 'tool_use'; assistantContent: Block[]; calls: ToolCall[]; usage?: AssistantUsage; model?: string };

/** Callbacks de streaming que `call` pode invocar (opcionais: sem streaming nunca são chamados). */
export type AssistantCallbacks = { onDelta?: (text: string) => void; onMeta?: (model: string) => void };
