'use client';
import { api } from '@/lib/api';
import { mutate } from '@/lib/hooks';
import { resetRealtimeToken } from '@/lib/realtime';

/** Paper-mode demo login. Stores the access token for Bearer + WebSocket use. */
export async function demoLogin(handle?: string): Promise<{ user: any; accessToken?: string }> {
  const r = await api<{ user: any; accessToken?: string }>('/v1/auth/demo', { method: 'POST', body: handle ? { handle: handle.replace(/^@/, '').trim().toLowerCase() } : {} });
  if (r?.accessToken) localStorage.setItem('sm_access', r.accessToken);
  resetRealtimeToken();
  mutate(() => true);
  return r;
}

/** Beta: create an account or log in with username + passcode. */
export async function betaAuth(mode: 'join' | 'login', handle: string, passcode: string): Promise<{ user: any; accessToken?: string }> {
  const r = await api<{ user: any; accessToken?: string }>('/v1/auth/beta', { method: 'POST', body: { mode, handle: handle.replace(/^@/, '').trim().toLowerCase(), passcode } });
  if (r?.accessToken) localStorage.setItem('sm_access', r.accessToken);
  resetRealtimeToken();
  mutate(() => true);
  return r;
}

/** Only allow same-site relative redirects. */
export function safeNext(raw: string | null | undefined, fallback = '/app'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  return raw;
}
