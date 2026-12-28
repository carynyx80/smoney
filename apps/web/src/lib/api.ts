/** Browser/server API client for the Okxmoney Fastify API. Cookies carry the session. */
/** Direct API origin (used for WebSockets and docs). */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
/** HTTP calls go through the Next.js same-origin proxy (/sm-api -> API). */
export const API_BASE = typeof window === 'undefined' ? API_URL : '/sm-api';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

function csrf(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  return document.cookie.split('; ').find((c) => c.startsWith('sm_csrf='))?.split('=')[1];
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; idempotent?: boolean; headers?: Record<string, string> } = {}): Promise<T> {
  const method = opts.method ?? (opts.body ? 'POST' : 'GET');
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') { const t = csrf(); if (t) headers['x-csrf-token'] = t; }
  if (opts.idempotent) headers['idempotency-key'] = crypto.randomUUID();
  // Bearer fallback for cross-site deployments where third-party cookies are blocked
  if (typeof window !== 'undefined') { const tok = localStorage.getItem('sm_access'); if (tok) headers['authorization'] = `Bearer ${tok}`; }
  const res = await fetch(`${API_BASE}${path}`, { method, headers, credentials: 'include', body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? res.statusText);
  return data as T;
}

export function wsUrl(path = '/v1/ws'): string {
  const tok = typeof window !== 'undefined' ? localStorage.getItem('sm_access') : null;
  return `${API_URL.replace(/^http/, 'ws')}${path}${tok ? `?token=${encodeURIComponent(tok)}` : ''}`;
}
