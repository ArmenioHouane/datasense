/** Erro de API com código estável (o cliente traduz/mostra `message`). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, string> | undefined;
  constructor(status: number, code: string, message: string, details?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: Record<string, string>) => new ApiError(400, 'VALIDATION', message, details);
export const unauthorized = (message = 'Sessão inválida ou expirada', code = 'UNAUTHORIZED') => new ApiError(401, code, message);
export const notFound = (message = 'Não encontrado') => new ApiError(404, 'NOT_FOUND', message);
export const conflict = (code: string, message: string) => new ApiError(409, code, message);
export const tooMany = (message: string) => new ApiError(429, 'RATE_LIMITED', message);
