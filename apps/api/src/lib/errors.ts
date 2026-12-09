/** Every API error leaves the server as `{ error: { code, message } }`. */
export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (code: string, message: string) => new AppError(400, code, message);
export const unauthorized = (message = 'Sign in to continue.') => new AppError(401, 'unauthorized', message);
export const forbidden = (code = 'forbidden', message = 'You do not have access to this.') => new AppError(403, code, message);
export const notFound = (what = 'Resource') => new AppError(404, 'not_found', `${what} not found.`);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
export const tooMany = (message = 'Too many requests. Try again shortly.', code = 'rate_limited') => new AppError(429, code, message);
export class InsufficientFunds extends AppError {
  constructor(message = 'Not enough balance for this payment.') {
    super(402, 'insufficient_funds', message);
  }
}

export function isPrismaError(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === code;
}
