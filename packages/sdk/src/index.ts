/**
 * @okxmoney/sdk: official JavaScript/TypeScript client for the Okxmoney API.
 *
 *   import { Okxmoney } from '@okxmoney/sdk';
 *   const okxmoney = new Okxmoney(process.env.OKXMONEY_API_KEY!);
 *   const payment = await okxmoney.payments.create({ to: { platform: 'tiktok', handle: 'maria.lopez' }, amount: '25.00', idempotencyKey: crypto.randomUUID() });
 *
 * Zero dependencies. Works in Node 18+ (uses global fetch). `Okxmoney.webhooks.verify` needs node:crypto.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const DEFAULT_BASE_URL = 'https://www.okxmoney.ink/sm-api/v1';

export type Platform = 'x' | 'instagram' | 'tiktok' | 'facebook' | 'telegram' | 'youtube' | 'github' | 'whatsapp' | 'okxmoney';
export interface Recipient { platform: Platform; handle: string; platformUserId?: string }
export type PaymentStatus = 'completed' | 'pending_claim' | 'claimed' | 'refunded' | 'cancelled' | 'failed';

export interface Payment {
  id: string;
  object: 'payment';
  status: PaymentStatus;
  amount: string;
  fee: string;
  currency: 'USDC';
  to: Recipient;
  note: string | null;
  claim_url: string | null;
  expires_at: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}
export interface CreatePaymentParams {
  to: Recipient;
  /** Decimal string, e.g. "25.00" */
  amount: string;
  currency?: 'USDC';
  note?: string;
  metadata?: Record<string, unknown>;
  /** Sent as the Idempotency-Key header. Required by the API for money-moving calls; generated if omitted. */
  idempotencyKey?: string;
}
export interface ListParams { cursor?: string; limit?: number }
export interface List<T> { data: T[]; next_cursor: string | null; [k: string]: unknown }

export interface ProfileMatch {
  id: string; platform: Platform; platformUserId: string | null; handle: string; displayName: string; avatarUrl: string | null;
  followerCount: number | null; verified: boolean; onOkxmoney: boolean; okxmoneyUserId: string | null;
}
export interface LookupResult { query: string; kind: 'handle' | 'profile' | 'phone' | 'okxmoney' | 'invalid'; matches: ProfileMatch[]; failedProviders: Platform[]; phone: string | null; cached: boolean }

export interface CreatePaymentLinkParams { type: 'FIXED' | 'OPEN' | 'TIP'; amount?: string; suggestedAmounts?: string[]; note?: string; expiresAt?: string }
export interface PaymentLink { id: string; slug: string; url: string; type: 'FIXED' | 'OPEN' | 'TIP'; amount: string | null; [k: string]: unknown }

export interface CreateCheckoutParams { amount: string; currency?: 'USDC'; description: string; successUrl: string; cancelUrl: string; metadata?: Record<string, unknown>; idempotencyKey?: string }
export interface Checkout { id: string; status: string; amount: string; url: string; [k: string]: unknown }

export interface Balance { balance: string; currency: 'USDC' }

export type WebhookEventType = 'payment.created' | 'payment.claimed' | 'payment.refunded' | 'checkout.paid' | 'deposit.credited' | 'cashout.updated' | 'card.transaction';
export interface CreateWebhookParams { url: string; events?: WebhookEventType[] }
export interface WebhookEndpoint { id: string; url: string; events: WebhookEventType[]; secret?: string; [k: string]: unknown }
export interface WebhookEvent<T = Record<string, unknown>> { id: string; type: WebhookEventType; created_at: string; data: T }

export interface OkxmoneyOptions {
  /** Default https://www.okxmoney.ink/sm-api/v1 */
  baseUrl?: string;
  /** Request timeout in ms (default 30000). */
  timeoutMs?: number;
  /** Custom fetch (tests, edge runtimes). */
  fetch?: typeof fetch;
}

/** Every non-2xx response becomes a OkxmoneyError with the API's `{ error: { code, message } }`. */
export class OkxmoneyError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: number;
  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message);
    this.name = 'OkxmoneyError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Thrown by Okxmoney.webhooks.verify when a signature is missing, wrong or too old. */
export class OkxmoneySignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OkxmoneySignatureError';
  }
}

type Method = 'GET' | 'POST' | 'DELETE' | 'PATCH';

function randomKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function qs(params?: Record<string, unknown>): string {
  if (!params) return '';
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null);
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : '';
}

function hmacHex(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

function verifySignature(secret: string, signatureHeader: string | null | undefined, rawBody: string | Uint8Array, toleranceSec = 300, nowMs = Date.now()): true {
  if (!secret) throw new OkxmoneySignatureError('Missing webhook secret');
  if (!signatureHeader) throw new OkxmoneySignatureError('Missing Okxmoney-Signature header');
  const parts: Record<string, string[]> = {};
  for (const p of signatureHeader.split(',')) {
    const i = p.indexOf('=');
    if (i <= 0) continue;
    const k = p.slice(0, i).trim();
    (parts[k] ??= []).push(p.slice(i + 1).trim());
  }
  const t = Number(parts.t?.[0]);
  const sigs = parts.v1 ?? [];
  if (!Number.isFinite(t) || t <= 0 || !sigs.length) throw new OkxmoneySignatureError('Malformed Okxmoney-Signature header');
  if (Math.abs(nowMs / 1000 - t) > toleranceSec) throw new OkxmoneySignatureError('Webhook timestamp outside the tolerance window');
  const body = typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody).toString('utf8');
  const expected = Buffer.from(hmacHex(secret, `${t}.${body}`), 'utf8');
  const ok = sigs.some((s) => {
    const given = Buffer.from(s, 'utf8');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw new OkxmoneySignatureError('Webhook signature mismatch');
  return true;
}

export class Okxmoney {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  /** Static webhook helpers (no API key needed). */
  static readonly webhooks = {
    /**
     * Verify a `Okxmoney-Signature: t=<unix>,v1=<hex>` header. v1 = HMAC-SHA256(secret, `${t}.${rawBody}`).
     * Pass the RAW request body (not re-serialised JSON). Throws OkxmoneySignatureError on failure, returns true on success.
     */
    verify: verifySignature,
    /** Verify and parse in one step. */
    constructEvent<T = Record<string, unknown>>(secret: string, signatureHeader: string | null | undefined, rawBody: string | Uint8Array, toleranceSec = 300): WebhookEvent<T> {
      verifySignature(secret, signatureHeader, rawBody, toleranceSec);
      return JSON.parse(typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody).toString('utf8')) as WebhookEvent<T>;
    },
    /** Build a header value (useful for tests of your own endpoint). */
    sign(secret: string, rawBody: string, timestampSec = Math.floor(Date.now() / 1000)): string {
      return `t=${timestampSec},v1=${hmacHex(secret, `${timestampSec}.${rawBody}`)}`;
    },
  };

  constructor(apiKey: string, options: OkxmoneyOptions = {}) {
    if (!apiKey) throw new Error('Okxmoney: an API key is required (sm_test_... or sm_live_...)');
    this.apiKey = apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 30_000;
    const f = options.fetch ?? (globalThis as { fetch?: typeof fetch }).fetch;
    if (!f) throw new Error('Okxmoney: global fetch is not available; pass options.fetch');
    this.fetchImpl = f;
  }

  /** True for sm_test_ keys (sandbox ledger, fake money). */
  get isSandbox(): boolean {
    return this.apiKey.startsWith('sm_test_');
  }

  async request<T>(method: Method, path: string, opts: { body?: unknown; query?: Record<string, unknown>; idempotencyKey?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.apiKey}`, accept: 'application/json', 'user-agent': 'okxmoney-sdk-js/0.1.0' };
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}${qs(opts.query)}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: ctrl.signal });
    } catch (e) {
      throw new OkxmoneyError(0, (e as Error).name === 'AbortError' ? 'timeout' : 'network_error', (e as Error).message);
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let json: unknown = undefined;
    if (text) {
      try { json = JSON.parse(text); } catch { /* non-JSON body */ }
    }
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string } } | undefined)?.error;
      const ra = res.headers.get('retry-after');
      throw new OkxmoneyError(res.status, err?.code ?? `http_${res.status}`, err?.message ?? (text || res.statusText), ra ? Number(ra) : undefined);
    }
    return json as T;
  }

  readonly payments = {
    create: (params: CreatePaymentParams): Promise<Payment> => {
      const { idempotencyKey, ...body } = params;
      return this.request('POST', '/payments', { body: { currency: 'USDC', ...body }, idempotencyKey: idempotencyKey ?? randomKey() });
    },
    get: (id: string): Promise<Payment> => this.request('GET', `/payments/${encodeURIComponent(id)}`),
    list: (params?: ListParams): Promise<List<Payment>> => this.request('GET', '/payments', { query: params as Record<string, unknown> }),
    cancel: (id: string, opts: { idempotencyKey?: string } = {}): Promise<Payment> =>
      this.request('POST', `/payments/${encodeURIComponent(id)}/cancel`, { body: {}, idempotencyKey: opts.idempotencyKey ?? randomKey() }),
  };

  /** Find who a username, profile link, phone number or okxmoney.ink/@name belongs to. */
  lookup(query: string): Promise<LookupResult> {
    return this.request('POST', '/lookup', { body: { query } });
  }

  readonly paymentLinks = {
    create: (params: CreatePaymentLinkParams): Promise<PaymentLink> => this.request('POST', '/payment-links', { body: params }),
    list: (params?: ListParams): Promise<List<PaymentLink>> => this.request('GET', '/payment-links', { query: params as Record<string, unknown> }),
    delete: (id: string): Promise<{ id: string; deleted: boolean }> => this.request('DELETE', `/payment-links/${encodeURIComponent(id)}`),
  };

  readonly checkouts = {
    create: (params: CreateCheckoutParams): Promise<Checkout> => {
      const { idempotencyKey, ...body } = params;
      return this.request('POST', '/checkouts', { body: { currency: 'USDC', ...body }, idempotencyKey: idempotencyKey ?? randomKey() });
    },
    get: (id: string): Promise<Checkout> => this.request('GET', `/checkouts/${encodeURIComponent(id)}`),
  };

  balance(): Promise<Balance> {
    return this.request('GET', '/balance');
  }

  readonly webhooks = {
    create: (params: CreateWebhookParams): Promise<WebhookEndpoint> => this.request('POST', '/webhooks', { body: params }),
    list: (): Promise<List<WebhookEndpoint>> => this.request('GET', '/webhooks'),
    delete: (id: string): Promise<{ id: string; deleted: boolean }> => this.request('DELETE', `/webhooks/${encodeURIComponent(id)}`),
    test: (id: string): Promise<{ delivered: boolean; [k: string]: unknown }> => this.request('POST', `/webhooks/${encodeURIComponent(id)}/test`, { body: {} }),
  };
}

export default Okxmoney;
