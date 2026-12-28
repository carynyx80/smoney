import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** Env bag passed to adapters. Values are read lazily so missing keys only fail when used. */
export type EnvBag = Record<string, unknown>;

export function envStr(env: EnvBag, key: string): string | undefined {
  const v = env[key] ?? (typeof process !== 'undefined' ? process.env[key] : undefined);
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s === '' ? undefined : s;
}

export class ProviderNotConfiguredError extends Error {
  readonly code = 'provider_not_configured';
  constructor(provider: string, keys: string[]) {
    super(`${provider} is not configured: set ${keys.join(', ')} (or run with PAPER_MODE=true to use the mock).`);
    this.name = 'ProviderNotConfiguredError';
  }
}

export class ProviderDisabledError extends Error {
  readonly code = 'provider_disabled';
  constructor(provider: string) {
    super(`${provider} is disabled by an admin.`);
    this.name = 'ProviderDisabledError';
  }
}

export class NoProviderAvailableError extends Error {
  readonly code = 'no_provider_available';
  constructor(what: string, readonly causes: unknown[] = []) {
    super(`No ${what} provider available${causes.length ? `: ${causes.map((c) => (c instanceof Error ? c.message : String(c))).join(' | ')}` : ''}`);
    this.name = 'NoProviderAvailableError';
  }
}

/** Returns all required keys or throws ProviderNotConfiguredError listing the missing ones. */
export function requireEnv<K extends string>(env: EnvBag, provider: string, keys: K[]): Record<K, string> {
  const out = {} as Record<K, string>;
  const missing: string[] = [];
  for (const k of keys) {
    const v = envStr(env, k);
    if (v === undefined) missing.push(k);
    else out[k] = v;
  }
  if (missing.length) throw new ProviderNotConfiguredError(provider, missing);
  return out;
}

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}
export function sha256Bytes(input: string | Buffer): Buffer {
  return createHash('sha256').update(input).digest();
}
export function hmacHex(secret: string | Buffer, data: string): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}
export function hmacBase64(secret: string | Buffer, data: string): string {
  return createHmac('sha256', secret).update(data).digest('base64');
}
export function safeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Deterministic unsigned int from a string seed. */
export function hashInt(seed: string): number {
  return parseInt(sha256Hex(seed).slice(0, 8), 16);
}

export function abortError(): Error {
  const e = new Error('The operation was aborted');
  e.name = 'AbortError';
  return e;
}

/** Sleep that rejects with AbortError when the signal fires. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58Encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b === 0) out = '1' + out;
    else break;
  }
  return out;
}
/** Base58 (Bitcoin/Solana alphabet) to bytes. Throws on characters outside the alphabet. */
export function base58Decode(s: string): Buffer {
  let n = 0n;
  for (const ch of s) {
    const v = B58.indexOf(ch);
    if (v < 0) throw new Error('invalid base58');
    n = n * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const ch of s) { if (ch === '1') bytes.unshift(0); else break; }
  return Buffer.from(bytes);
}

export function base58CheckEncode(payload: Uint8Array): string {
  const checksum = sha256Bytes(sha256Bytes(Buffer.from(payload))).subarray(0, 4);
  return base58Encode(Buffer.concat([Buffer.from(payload), checksum]));
}

/** Luhn check digit for a numeric string (without the check digit). */
export function luhnCheckDigit(partial: string): string {
  let sum = 0;
  let double = true;
  for (let i = partial.length - 1; i >= 0; i--) {
    let d = Number(partial[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return String((10 - (sum % 10)) % 10);
}
export function luhnValid(num: string): boolean {
  return luhnCheckDigit(num.slice(0, -1)) === num.slice(-1);
}

export function maskPhone(phone: string): string {
  return phone.length > 4 ? `${'*'.repeat(Math.max(0, phone.length - 4))}${phone.slice(-4)}` : '****';
}

export interface HttpOptions { method?: string; headers?: Record<string, string>; body?: unknown; form?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number }
export class HttpError extends Error {
  constructor(readonly status: number, readonly body: string, provider: string) {
    super(`${provider} HTTP ${status}: ${body.slice(0, 300)}`);
    this.name = 'HttpError';
  }
}

/** Small fetch wrapper: JSON in/out, form bodies, timeout, typed errors. */
export async function httpJson<T = any>(provider: string, url: string, opts: HttpOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', ...(opts.headers ?? {}) };
  let body: string | undefined;
  if (opts.form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(opts.form).toString();
  } else if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10_000);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new HttpError(res.status, text, provider);
    return (text ? JSON.parse(text) : {}) as T;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

/** Parse "t=123,v1=abc" style signature headers. */
export function parseSigHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** Verify a `t=<unix>,<key>=<hex hmac of "t.body">` header (Stripe / Okxmoney style). */
export function verifyTimestampedHmac(secret: string, header: string | undefined, rawBody: string, key = 'v1', toleranceSec = 300, now = Date.now()): boolean {
  const parts = parseSigHeader(header);
  const t = Number(parts.t);
  const sig = parts[key];
  if (!t || !sig) return false;
  if (Math.abs(now / 1000 - t) > toleranceSec) return false;
  return safeEqualStr(hmacHex(secret, `${t}.${rawBody}`), sig);
}

export function headerValue(headers: Record<string, string | undefined>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === lower) return v;
  return undefined;
}

let idCounter = 0;
/** Unique-ish id with a prefix, e.g. `mock_q_lzx1_3`. */
export function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** micro-USDC (6dp) <-> token base units with `decimals`. */
export function scaleDecimals(amount: bigint, from: number, to: number): bigint {
  if (from === to) return amount;
  return from > to ? amount / 10n ** BigInt(from - to) : amount * 10n ** BigInt(to - from);
}

/** A feature whose provider is not configured on mainnet. The API maps it to 503 "not available yet". */
export class FeatureUnavailableError extends Error {
  readonly code = 'feature_unavailable';
  constructor(readonly feature: string) {
    super(`${feature} is not available yet.`);
    this.name = 'FeatureUnavailableError';
  }
}
