'use client';
import { useEffect, useRef, useState } from 'react';
import type { RealtimeMessage } from '@smoney/shared';
import { api, API_URL } from './api';
import { mutate, patchCache } from './hooks';

/**
 * One shared WebSocket per tab. Subscribers get every RealtimeMessage.
 * Reconnects with exponential backoff (1s → 30s, jittered). Applies cache updates for
 * balance / activity / notifications so every screen stays in sync.
 */
type Listener = (msg: RealtimeMessage) => void;
const subs = new Set<Listener>();
const statusSubs = new Set<(s: RtStatus) => void>();
export type RtStatus = 'idle' | 'connecting' | 'open' | 'closed';
let ws: WebSocket | null = null;
let status: RtStatus = 'idle';
let attempt = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let memToken: string | null = null;
let refCount = 0;

function setStatus(s: RtStatus) {
  status = s;
  statusSubs.forEach((fn) => fn(s));
}

/**
 * WebSocket auth. The API accepts `?token=<access token>` (or the sm_at cookie, which a cross-origin
 * socket never carries). Order:
 *  1. the access token handed out at sign-in (localStorage sm_access), unless the server just rejected it;
 *  2. an in-memory token from this tab;
 *  3. GET /v1/auth/ws-token — a non-rotating token for the current session (if the API exposes it);
 *  4. POST /v1/auth/refresh — rotates the refresh cookie, so only one tab at a time may call it (Web Locks).
 */
let lsRejected = false;
let refreshing: Promise<string | null> | null = null;

async function fetchToken(): Promise<string | null> {
  try {
    const r = await api<{ token?: string; accessToken?: string }>('/v1/auth/ws-token');
    const t = r?.token ?? r?.accessToken ?? null;
    if (t) return t;
  } catch {
    /* endpoint missing or session expired: fall back to refresh */
  }
  const doRefresh = async () => {
    try {
      const r = await api<{ accessToken?: string }>('/v1/auth/refresh', { method: 'POST', body: {} });
      const t = r?.accessToken ?? null;
      // Keep the bearer copy in step: the old one stops matching after rotation-time expiry.
      if (t && localStorage.getItem('sm_access')) localStorage.setItem('sm_access', t);
      return t;
    } catch {
      return null;
    }
  };
  const locks = (navigator as Navigator & { locks?: { request: (name: string, cb: () => Promise<string | null>) => Promise<string | null> } }).locks;
  return locks ? locks.request('sm-refresh', doRefresh) : doRefresh();
}

async function token(): Promise<string | null> {
  const ls = localStorage.getItem('sm_access');
  if (ls && !lsRejected) return ls;
  if (memToken) return memToken;
  refreshing ??= fetchToken().finally(() => { refreshing = null; });
  memToken = await refreshing;
  if (memToken) lsRejected = false;
  return memToken;
}

function applyToCache(msg: RealtimeMessage) {
  if (msg.type === 'balance') {
    patchCache<any>('/v1/me', (prev) => (prev ? { ...prev, balance: msg.balance } : prev));
    patchCache<any>('/v1/balance', (prev) => ({ ...(prev ?? {}), balance: msg.balance, currency: 'USDC' }));
  } else if (msg.type === 'activity') {
    mutate((k) => k.startsWith('/v1/activity') || k.startsWith('/v1/card') || k.startsWith('/v1/requests') || k.startsWith('/v1/approvals'));
  } else if (msg.type === 'notification') {
    const n = msg.notification as { id?: string; type?: string } | null;
    // Ephemeral pushes (e.g. 3-D Secure codes) carry no id and are not stored as notifications.
    if (n?.id) {
      patchCache<any>('/v1/notifications', (prev) => {
        const items: any[] = Array.isArray(prev) ? prev : prev?.items ?? [];
        if (items.some((i) => i?.id === n.id)) return prev;
        const next = [n, ...items];
        return Array.isArray(prev) ? next : { ...(prev ?? {}), items: next, unreadCount: (prev?.unreadCount ?? 0) + 1 };
      });
    }
    mutate((k) => k.startsWith('/v1/card/3ds') || k.startsWith('/v1/approvals') || k.startsWith('/v1/requests'));
  } else if (msg.type === 'checkout') {
    mutate((k) => k.startsWith('/v1/approvals') || k === `/v1/checkouts/${encodeURIComponent(msg.checkoutId)}` || k === `/v1/checkouts/${msg.checkoutId}`);
  }
}

async function connect() {
  if (ws || refCount === 0) return;
  setStatus('connecting');
  const tok = await token();
  if (refCount === 0) return;
  const url = `${API_URL.replace(/^http/, 'ws')}/v1/ws${tok ? `?token=${encodeURIComponent(tok)}` : ''}`;
  let sock: WebSocket;
  try {
    sock = new WebSocket(url);
  } catch {
    schedule();
    return;
  }
  ws = sock;
  sock.onopen = () => {
    attempt = 0;
    setStatus('open');
  };
  sock.onmessage = (ev) => {
    let msg: RealtimeMessage;
    try {
      msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || !('type' in msg)) return;
    applyToCache(msg);
    subs.forEach((fn) => fn(msg));
  };
  sock.onclose = (ev) => {
    ws = null;
    setStatus('closed');
    // API closes with 4401 when the token is missing/expired (access tokens live 15 min) -> get a fresh one.
    if (ev.code === 4401 || ev.code === 4001 || ev.code === 1008) {
      if (memToken) memToken = null;
      else lsRejected = true;
    }
    schedule();
  };
  sock.onerror = () => {
    try { sock.close(); } catch { /* ignore */ }
  };
}

function schedule() {
  if (refCount === 0 || timer) return;
  const base = Math.min(30_000, 1000 * 2 ** attempt);
  attempt++;
  timer = setTimeout(() => {
    timer = null;
    connect();
  }, base / 2 + Math.random() * (base / 2));
}

function retain() {
  refCount++;
  if (refCount === 1) connect();
}
function release() {
  refCount = Math.max(0, refCount - 1);
  if (refCount === 0) {
    if (timer) clearTimeout(timer);
    timer = null;
    ws?.close();
    ws = null;
    setStatus('idle');
  }
}

/** Keep the socket open while mounted; optionally receive messages. */
export function useRealtime(onMessage?: Listener) {
  const ref = useRef(onMessage);
  ref.current = onMessage;
  useEffect(() => {
    const fn: Listener = (m) => ref.current?.(m);
    subs.add(fn);
    retain();
    return () => {
      subs.delete(fn);
      release();
    };
  }, []);
}

export function useRealtimeStatus(): RtStatus {
  const [s, setS] = useState<RtStatus>(status);
  useEffect(() => {
    statusSubs.add(setS);
    return () => { statusSubs.delete(setS); };
  }, []);
  return s;
}

export function resetRealtimeToken() {
  memToken = null;
  lsRejected = false;
}
