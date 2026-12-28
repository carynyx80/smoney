/**
 * Pure rails logic (no DB, no env, no providers) so it can be unit-tested in isolation.
 * Money is bigint micro-USDC everywhere.
 */
import { BLOCKED_COUNTRIES, FEE_CONFIG, TIERS, bpsOf, getTier, tierForStake, toMicro, type TierId } from '@okxmoney/shared';

// ---------------------------------------------------------------- quotes

export const CASHOUT_QUOTE_TTL_SECONDS = 60;

export type QuoteCheck = { ok: true } | { ok: false; status: number; code: 'quote_not_found' | 'quote_used' | 'quote_expired'; message: string };

/** Is a server-side locked quote still usable for `userId` at `now`? */
export function checkQuoteUsable(
  quote: { userId: string; expiresAt: Date; usedAt: Date | null } | null | undefined,
  userId: string,
  now: Date = new Date(),
): QuoteCheck {
  if (!quote || quote.userId !== userId) return { ok: false, status: 404, code: 'quote_not_found', message: 'That quote does not exist.' };
  if (quote.usedAt) return { ok: false, status: 409, code: 'quote_used', message: 'That quote was already used. Get a new quote.' };
  if (quote.expiresAt.getTime() <= now.getTime()) return { ok: false, status: 410, code: 'quote_expired', message: 'That quote expired. Refresh the quote to continue.' };
  return { ok: true };
}

export function quoteExpiry(now: Date = new Date(), ttlSeconds = CASHOUT_QUOTE_TTL_SECONDS): Date {
  return new Date(now.getTime() + ttlSeconds * 1000);
}

// ---------------------------------------------------------------- KYC gates

const KYC_RANK = { NONE: 0, BASIC: 1, FULL: 2 } as const;
export type KycLevelId = keyof typeof KYC_RANK;
export const CASHOUT_FULL_KYC_ABOVE = toMicro('1000');

/** Every cash-out needs at least BASIC; amounts above $1,000 need FULL. */
export function requiredKycForCashout(amount: bigint): KycLevelId {
  return amount > CASHOUT_FULL_KYC_ABOVE ? 'FULL' : 'BASIC';
}
export function kycSatisfies(have: string, need: KycLevelId): boolean {
  return (KYC_RANK[have as KycLevelId] ?? 0) >= KYC_RANK[need];
}

export function isBlockedCountry(country: string | null | undefined, list: readonly string[] = BLOCKED_COUNTRIES): boolean {
  if (!country) return false;
  return list.includes(country.toUpperCase());
}

// ---------------------------------------------------------------- card

export interface CardLimitsValue { perTransaction: bigint; daily: bigint; monthly: bigint; online: boolean; inStore: boolean }
export interface CardLimitsJson { perTransaction: string; daily: string; monthly: string; online: boolean; inStore: boolean }

/** Default card limits by staking tier: monthly = tier card limit, daily = 1/2, per transaction = 1/4. */
export function defaultCardLimits(tier: string): CardLimitsValue {
  const monthly = getTier((tier as TierId) ?? 'FREE').monthlyCardLimit;
  return { perTransaction: monthly / 4n, daily: monthly / 2n, monthly, online: true, inStore: true };
}
export function limitsToJson(l: CardLimitsValue): CardLimitsJson {
  return { perTransaction: l.perTransaction.toString(), daily: l.daily.toString(), monthly: l.monthly.toString(), online: l.online, inStore: l.inStore };
}
export function limitsFromJson(j: unknown, tier = 'FREE'): CardLimitsValue {
  const d = defaultCardLimits(tier);
  if (!j || typeof j !== 'object') return d;
  const o = j as Partial<CardLimitsJson>;
  const big = (v: unknown, fb: bigint) => { try { return v === undefined || v === null ? fb : BigInt(v as string); } catch { return fb; } };
  return {
    perTransaction: big(o.perTransaction, d.perTransaction),
    daily: big(o.daily, d.daily),
    monthly: big(o.monthly, d.monthly),
    online: typeof o.online === 'boolean' ? o.online : d.online,
    inStore: typeof o.inStore === 'boolean' ? o.inStore : d.inStore,
  };
}

/** Card interchange share credited to the fee accounts (bps of the purchase amount). */
export const CARD_INTERCHANGE_SHARE_BPS = 50;

export interface AuthorizationInput {
  cardStatus: string;
  userStatus?: string;
  balance: bigint;
  amount: bigint;
  currency: string;
  limits: CardLimitsValue;
  spentToday: bigint;
  spentThisMonth: bigint;
  channel?: 'online' | 'in_store';
}
export type DeclineReason = 'card_frozen' | 'card_inactive' | 'account_frozen' | 'invalid_amount' | 'insufficient_funds' | 'over_transaction_limit' | 'over_daily_limit' | 'over_monthly_limit' | 'channel_disabled';
export interface AuthorizationDecision { approved: boolean; reason: DeclineReason | null; fxFee: bigint; total: bigint }

/**
 * Real-time authorisation: approve iff the card is ACTIVE, within limits, and the USDC balance
 * covers the amount plus the FX spread when the purchase currency is not USD.
 */
export function decideAuthorization(i: AuthorizationInput): AuthorizationDecision {
  const fxFee = i.currency.toUpperCase() === 'USD' ? 0n : bpsOf(i.amount, FEE_CONFIG.cardFxSpreadBps);
  const total = i.amount + fxFee;
  const decline = (reason: DeclineReason): AuthorizationDecision => ({ approved: false, reason, fxFee, total });
  if (i.amount <= 0n) return decline('invalid_amount');
  if (i.userStatus === 'FROZEN' || i.userStatus === 'DELETED') return decline('account_frozen');
  if (i.cardStatus === 'FROZEN') return decline('card_frozen');
  if (i.cardStatus !== 'ACTIVE') return decline('card_inactive');
  if (i.channel === 'online' && !i.limits.online) return decline('channel_disabled');
  if (i.channel === 'in_store' && !i.limits.inStore) return decline('channel_disabled');
  if (total > i.limits.perTransaction) return decline('over_transaction_limit');
  if (i.spentToday + total > i.limits.daily) return decline('over_daily_limit');
  if (i.spentThisMonth + total > i.limits.monthly) return decline('over_monthly_limit');
  if (i.balance < total) return decline('insufficient_funds');
  return { approved: true, reason: null, fxFee, total };
}

export function generate3dsCode(rand: () => number = Math.random): string {
  return String(Math.floor(rand() * 1_000_000)).padStart(6, '0');
}

// ---------------------------------------------------------------- token

export interface BuybackCheck { reserve: bigint; threshold: bigint; lastBurnAt: Date | null; now?: Date; force?: boolean }
export const DAILY_MS = 24 * 60 * 60 * 1000;

/** Run the buy-back when the burn reserve passes the threshold, or once per day when there is anything to burn, or when forced. */
export function shouldRunBuyback(c: BuybackCheck): { run: boolean; reason: 'force' | 'threshold' | 'daily' | 'empty' | 'below_threshold' } {
  const now = c.now ?? new Date();
  if (c.reserve <= 0n) return { run: false, reason: 'empty' };
  if (c.force) return { run: true, reason: 'force' };
  if (c.reserve >= c.threshold) return { run: true, reason: 'threshold' };
  if (!c.lastBurnAt || now.getTime() - c.lastBurnAt.getTime() >= DAILY_MS) return { run: true, reason: 'daily' };
  return { run: false, reason: 'below_threshold' };
}

/** Tier for a whole-token stake (bigint-safe). */
export function tierIdForStake(tokens: bigint): TierId {
  const n = tokens > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(tokens);
  return tierForStake(n).id;
}

export function nextTier(tokens: bigint): { id: TierId; minStake: number; remaining: number } | null {
  const n = Number(tokens);
  const nxt = TIERS.find((t) => t.minStake > n);
  return nxt ? { id: nxt.id, minStake: nxt.minStake, remaining: nxt.minStake - n } : null;
}

/**
 * Pro-rata holder rewards by stake × tier weight. Floors each share; the remainder stays
 * in HOLDER_REWARDS for the next round. sum(shares) <= available always.
 */
export function computeRewardShares(available: bigint, positions: { id: string; amount: bigint; tier: string }[]): Map<string, bigint> {
  const out = new Map<string, bigint>();
  if (available <= 0n) return out;
  // weight scaled by 100 to keep tier weights (1.25, 1.5) integral
  const weights = positions.map((p) => ({ id: p.id, w: p.amount > 0n ? p.amount * BigInt(Math.round(getTier(p.tier as TierId).rewardWeight * 100)) : 0n }));
  const total = weights.reduce((s, x) => s + x.w, 0n);
  if (total === 0n) return out;
  for (const { id, w } of weights) {
    if (w === 0n) continue;
    const share = (available * w) / total;
    if (share > 0n) out.set(id, share);
  }
  return out;
}

// ---------------------------------------------------------------- misc

const CURRENCY_BY_COUNTRY: Record<string, string> = {
  US: 'USD', GB: 'GBP', NG: 'NGN', GH: 'GHS', KE: 'KES', ZA: 'ZAR', UG: 'UGX', TZ: 'TZS', RW: 'RWF', CM: 'XAF', SN: 'XOF', CI: 'XOF',
  CA: 'CAD', AU: 'AUD', MX: 'MXN', BR: 'BRL', IN: 'INR', PH: 'PHP', JP: 'JPY', CH: 'CHF',
  DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', IE: 'EUR', PT: 'EUR', BE: 'EUR', AT: 'EUR', FI: 'EUR',
};
export function currencyForCountry(country: string): string {
  return CURRENCY_BY_COUNTRY[country.toUpperCase()] ?? 'USD';
}

/** last 4 digits/characters of the most account-like field value. */
export function last4Of(fields: Record<string, string>): string {
  const vals = Object.values(fields).map((v) => v.replace(/[\s-]/g, ''));
  const best = vals.find((v) => /\d{4,}/.test(v)) ?? vals.sort((a, b) => b.length - a.length)[0] ?? '';
  return best.slice(-4).padStart(4, '•');
}

export function startOfUtcDay(d: Date): Date { return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); }
export function startOfUtcMonth(d: Date): Date { return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); }

/** Bucket rows into a per-day series covering the last `days` days (oldest first). */
export function dailySeries<T extends { createdAt: Date }>(rows: T[], days: number, pick: (r: T) => { burned: bigint; usd: bigint }, now: Date = new Date()) {
  const start = startOfUtcDay(new Date(now.getTime() - (days - 1) * DAILY_MS));
  const buckets = new Map<string, { burned: bigint; usd: bigint }>();
  for (let i = 0; i < days; i++) buckets.set(new Date(start.getTime() + i * DAILY_MS).toISOString().slice(0, 10), { burned: 0n, usd: 0n });
  for (const r of rows) {
    const k = r.createdAt.toISOString().slice(0, 10);
    const b = buckets.get(k);
    if (!b) continue;
    const v = pick(r);
    b.burned += v.burned;
    b.usd += v.usd;
  }
  return [...buckets.entries()].map(([date, v]) => ({ date, burned: v.burned, usd: v.usd }));
}
