/** Small shared helpers for the rails services and routes. */
import type { ZodTypeAny, z } from 'zod';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { BETA_TOPUP_MAX_USD, fromMicro, toMicro } from '@okxmoney/shared';
import type { LedgerMode } from '@okxmoney/db';
import { env } from '../../env';
import { AppError } from '../../lib/errors';
import { pushRealtime } from '../../lib/events';
import { getUserBalance } from '../ledger';
import { isBlockedCountry } from './logic';

/** Validate with Zod, throwing a 400 AppError with a readable message. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path?.length ? `${first.path.join('.')}: ` : '';
    throw new AppError(400, 'validation_error', `${where}${first?.message ?? 'Invalid request'}`);
  }
  return r.data;
}

export function userOf(req: FastifyRequest): { id: string; role: string; primaryHandle: string; kycLevel: string; tier: string } {
  const u = (req as FastifyRequest & { user?: { id: string; role: string; primaryHandle: string; kycLevel: string; tier: string } }).user;
  if (!u) throw new AppError(401, 'unauthorized', 'Sign in to continue.');
  return u;
}

export function modeOf(req: FastifyRequest): LedgerMode {
  return ((req as FastifyRequest & { ledgerMode?: LedgerMode }).ledgerMode ?? 'LIVE') as LedgerMode;
}

export function isPaper(): boolean {
  return Boolean((env as { PAPER_MODE?: boolean }).PAPER_MODE);
}

export function requirePaper(): void {
  if (!isPaper()) throw new AppError(403, 'paper_mode_only', 'This action is only available in paper mode.');
}

/** Beta: one top-up adds at most BETA_TOPUP_MAX_USD of test money, so balances stay believable. */
export function capBetaTopup(amount: bigint): void {
  if (isPaper() && amount > toMicro(String(BETA_TOPUP_MAX_USD))) {
    throw new AppError(400, 'beta_topup_limit', `In the beta you can add up to $${BETA_TOPUP_MAX_USD.toLocaleString('en-US')} at a time.`);
  }
}

export function amountToMicro(s: string): bigint {
  try { return toMicro(s); } catch { throw new AppError(400, 'invalid_amount', 'Enter an amount like 25.00'); }
}

export const usd = (m: bigint | null | undefined, dp = 2) => fromMicro(m ?? 0n, dp);

/** Run side effects (notifications, webhooks, realtime) without failing the request. */
export async function sideEffects(log: { warn: (o: object, m: string) => void } | undefined, ...fns: (() => unknown)[]): Promise<void> {
  for (const fn of fns) {
    try { await fn(); } catch (err) { log?.warn({ err }, 'rails side effect failed'); }
  }
}

export async function pushBalance(userId: string, mode: LedgerMode = 'LIVE'): Promise<void> {
  if (mode !== 'LIVE') return;
  try {
    const bal = await getUserBalance(userId, mode);
    await pushRealtime(userId, { type: 'balance', balance: fromMicro(bal) });
  } catch { /* realtime is best-effort */ }
}

export function webUrl(path: string): string {
  const base = String((env as { WEB_URL?: string }).WEB_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  return `${base}${path}`;
}

export function rawBodyOf(req: FastifyRequest): string {
  const r = (req as FastifyRequest & { rawBody?: string | Buffer }).rawBody;
  if (typeof r === 'string') return r;
  if (r && typeof (r as Buffer).toString === 'function') return (r as Buffer).toString('utf8');
  return typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
}

export function headersOf(req: FastifyRequest): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) out[k] = Array.isArray(v) ? v.join(',') : v;
  return out;
}

export function noStore(reply: FastifyReply): void {
  reply.header('Cache-Control', 'no-store');
}

/** JSON-safe: converts bigint to string recursively. */
export function jsonSafe<T>(v: T): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)));
}

/** Sanctions / country block list (env BLOCKED_COUNTRIES overrides the shared default). */
export function blockedCountry(country: string | null | undefined): boolean {
  const raw = (env as { BLOCKED_COUNTRIES?: string }).BLOCKED_COUNTRIES;
  const list = raw ? raw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) : undefined;
  return isBlockedCountry(country, list);
}
