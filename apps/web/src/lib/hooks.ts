'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';

/* ------------------------------------------------------------------ */
/* Tiny SWR-like cache (no deps).                                      */
/* ------------------------------------------------------------------ */
type Entry = { data?: unknown; error?: unknown; ts: number; promise?: Promise<unknown> };
const cache = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

function emit(key: string) {
  listeners.get(key)?.forEach((fn) => fn());
}

/* ------------------------------------------------------------------ */
/* Session refresh                                                     */
/* ------------------------------------------------------------------ */
let refreshFlight: Promise<string | null> | null = null;
let lastRefreshFail = 0;

/**
 * Rotate the session (POST /v1/auth/refresh). Access tokens live 15 minutes and the refresh token
 * rotates on every call, so calls are single-flight per tab and serialised across tabs with a Web Lock.
 * Keeps the Bearer copy (localStorage sm_access, set by demo sign-in) in step. Resolves to the new
 * access token, or null when the session is gone.
 */
export function refreshSession(): Promise<string | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (Date.now() - lastRefreshFail < 5_000) return Promise.resolve(null);
  const run = async (): Promise<string | null> => {
    try {
      const r = await api<{ accessToken?: string }>('/v1/auth/refresh', { method: 'POST', body: {} });
      const t = r?.accessToken ?? null;
      if (t && localStorage.getItem('sm_access')) localStorage.setItem('sm_access', t);
      return t;
    } catch {
      lastRefreshFail = Date.now();
      return null;
    }
  };
  const locks = (navigator as Navigator & { locks?: { request: (name: string, cb: () => Promise<string | null>) => Promise<string | null> } }).locks;
  if (!refreshFlight) {
    const p: Promise<string | null> = locks ? Promise.resolve(locks.request('sm-session-refresh', run)) : run();
    refreshFlight = p.finally(() => { refreshFlight = null; });
  }
  return refreshFlight;
}

/** GET with one silent session refresh on 401. */
async function getWithRefresh(key: string): Promise<unknown> {
  try {
    return await api(key);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 401 || key.startsWith('/v1/auth/')) throw err;
    const t = await refreshSession();
    if (!t) throw err;
    return api(key);
  }
}

function fetchKey(key: string): Promise<unknown> {
  const existing = cache.get(key);
  if (existing?.promise) return existing.promise;
  const promise = getWithRefresh(key)
    .then((data) => {
      cache.set(key, { data, ts: Date.now() });
      emit(key);
      return data;
    })
    .catch((error) => {
      cache.set(key, { data: cache.get(key)?.data, error, ts: Date.now() });
      emit(key);
      throw error;
    });
  cache.set(key, { ...(existing ?? { ts: 0 }), promise });
  return promise;
}

/** Revalidate every cached key matching a prefix / predicate. Optionally set data locally. */
export function mutate(match: string | ((key: string) => boolean), data?: unknown) {
  const test = typeof match === 'string' ? (k: string) => k === match || k.startsWith(match) : match;
  for (const key of Array.from(cache.keys())) {
    if (!test(key)) continue;
    if (data !== undefined) {
      cache.set(key, { data, ts: Date.now() });
      emit(key);
    } else if (listeners.get(key)?.size) {
      fetchKey(key).catch(() => {});
    } else {
      cache.delete(key);
    }
  }
}

/** Patch cached data in place with an updater. */
export function patchCache<T>(key: string, fn: (prev: T | undefined) => T) {
  const prev = cache.get(key)?.data as T | undefined;
  cache.set(key, { data: fn(prev), ts: Date.now() });
  emit(key);
}

export interface UseApi<T> {
  data: T | undefined;
  error: ApiError | Error | undefined;
  loading: boolean;
  reload: () => Promise<void>;
}

/** GET a path with caching, dedupe, focus revalidation and optional polling. Pass null to skip. */
export function useApi<T = any>(path: string | null, opts: { refreshInterval?: number; dedupeMs?: number; revalidateOnFocus?: boolean } = {}): UseApi<T> {
  const [, force] = useState(0);
  const dedupe = opts.dedupeMs ?? 2000;

  useEffect(() => {
    if (!path) return;
    const fn = () => force((n) => n + 1);
    let set = listeners.get(path);
    if (!set) listeners.set(path, (set = new Set()));
    set.add(fn);
    const e = cache.get(path);
    if (!e || (!e.promise && Date.now() - e.ts > dedupe)) fetchKey(path).catch(() => {});
    return () => {
      set!.delete(fn);
    };
  }, [path, dedupe]);

  useEffect(() => {
    if (!path) return;
    const onFocus = () => {
      if (opts.revalidateOnFocus === false) return;
      const e = cache.get(path);
      if (!e || Date.now() - e.ts > 5000) fetchKey(path).catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    let t: ReturnType<typeof setInterval> | undefined;
    if (opts.refreshInterval) t = setInterval(() => { if (document.visibilityState === 'visible') fetchKey(path).catch(() => {}); }, opts.refreshInterval);
    return () => {
      window.removeEventListener('focus', onFocus);
      if (t) clearInterval(t);
    };
  }, [path, opts.refreshInterval, opts.revalidateOnFocus]);

  const entry = path ? cache.get(path) : undefined;
  const reload = useCallback(async () => {
    if (!path) return;
    const e = cache.get(path);
    if (e) cache.set(path, { ...e, promise: undefined });
    await fetchKey(path).catch(() => {});
  }, [path]);

  return {
    data: entry?.data as T | undefined,
    error: entry?.data === undefined || entry?.error ? (entry?.error as ApiError | undefined) : undefined,
    loading: !!path && entry?.data === undefined && !entry?.error,
    reload,
  };
}

/* ------------------------------------------------------------------ */
/* Me                                                                  */
/* ------------------------------------------------------------------ */
export interface MeIdentity {
  id: string;
  platform: string;
  handle: string;
  displayName?: string;
  avatarUrl?: string | null;
  followerCount?: number | null;
  verified?: boolean;
  isPrimary?: boolean;
}
export interface MeUser {
  id: string;
  role: 'USER' | 'SUPPORT' | 'ADMIN';
  status?: string;
  primaryHandle: string;
  displayName: string;
  avatarUrl?: string | null;
  email?: string | null;
  country?: string | null;
  kycLevel?: 'NONE' | 'BASIC' | 'FULL';
  tier?: string;
  notificationPrefs?: { push?: boolean; email?: boolean; inApp?: boolean };
  contactsSyncOptIn?: boolean;
}
export interface Me {
  user: MeUser;
  identities: MeIdentity[];
  balance: string;
  kyc?: { level?: string; status?: string | null } | string | null;
  tier?: any;
  paperMode: boolean;
  features?: Features;
  devOtp?: string | null;
}

/** What the API has switched on (paper mode: everything; mainnet: only configured providers). */
export interface Features {
  networks: string[];
  tokens: Record<string, string[]>;
  deposits: boolean;
  depositMode?: 'hd' | 'direct';
  withdrawals: boolean;
  onramp: boolean;
  cashout: boolean;
  card: boolean;
  kyc: boolean;
  phone: boolean;
  buyback: boolean;
  signIn: string[];
  demoLogin: boolean;
  betaLogin?: boolean;
}
export interface AppConfig {
  mode: 'paper' | 'mainnet';
  paperMode: boolean;
  features: Features & { withdrawal?: { available: boolean; fee: string; min: string; dailyLimit: string; fullKycAbove: string; networks: { network: string; name: string; tokens: string[] }[] } };
}
/** Public config (no sign-in needed). */
export function useConfig() {
  return useApi<AppConfig>('/v1/config', { dedupeMs: 60_000, revalidateOnFocus: false });
}

export function useMe() {
  return useApi<Me>('/v1/me');
}

export function primaryIdentity(me: Me | undefined): MeIdentity | undefined {
  if (!me) return undefined;
  return me.identities?.find((i) => i.isPrimary) ?? me.identities?.[0];
}

export function kycLevel(me: Me | undefined): string {
  if (!me) return 'NONE';
  if (typeof me.kyc === 'string') return me.kyc;
  return me.kyc?.level ?? me.user.kycLevel ?? 'NONE';
}

/* ------------------------------------------------------------------ */
/* Misc hooks                                                          */
/* ------------------------------------------------------------------ */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Seconds remaining until an ISO time / epoch ms. */
export function useCountdown(until: string | number | null | undefined): number {
  const target = until ? new Date(until).getTime() : 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!target) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [target]);
  if (!target) return 0;
  return Math.max(0, Math.ceil((target - now) / 1000));
}

export function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(q);
    setM(mq.matches);
    const fn = () => setM(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, [q]);
  return m;
}

export function useIsDesktop() {
  return useMediaQuery('(min-width: 1000px)');
}

/** Runs an async action with busy + error state. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef(fn);
  ref.current = fn;
  const run = useCallback(async (...args: A): Promise<R | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await ref.current(...args);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { run, busy, error, setError };
}

export function useClipboard(timeout = 1500) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback(async (text: string, id = 'default') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(id);
    setTimeout(() => setCopied((c) => (c === id ? null : c)), timeout);
  }, [timeout]);
  return { copy, copied };
}

export const isPaperBuild = () => process.env.NEXT_PUBLIC_PAPER_MODE !== 'false';
