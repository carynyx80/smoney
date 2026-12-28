import { describe, it, expect } from 'vitest';
import { toMicro } from '@okxmoney/shared';
import {
  checkQuoteUsable, quoteExpiry, requiredKycForCashout, kycSatisfies, isBlockedCountry,
  decideAuthorization, defaultCardLimits, limitsFromJson, limitsToJson, generate3dsCode,
  shouldRunBuyback, tierIdForStake, nextTier, computeRewardShares, last4Of, dailySeries, DAILY_MS,
} from './logic';

const now = new Date('2026-12-09T12:00:00Z');

describe('cash-out quote checks', () => {
  const base = { userId: 'u1', expiresAt: new Date(now.getTime() + 30_000), usedAt: null };
  it('accepts a fresh quote for its owner', () => {
    expect(checkQuoteUsable(base, 'u1', now)).toEqual({ ok: true });
  });
  it('refuses missing or foreign quotes', () => {
    expect(checkQuoteUsable(null, 'u1', now)).toMatchObject({ ok: false, code: 'quote_not_found', status: 404 });
    expect(checkQuoteUsable(base, 'u2', now)).toMatchObject({ ok: false, code: 'quote_not_found' });
  });
  it('refuses used quotes', () => {
    expect(checkQuoteUsable({ ...base, usedAt: now }, 'u1', now)).toMatchObject({ ok: false, code: 'quote_used', status: 409 });
  });
  it('refuses expired quotes (boundary inclusive)', () => {
    expect(checkQuoteUsable({ ...base, expiresAt: now }, 'u1', now)).toMatchObject({ ok: false, code: 'quote_expired', status: 410 });
    expect(checkQuoteUsable({ ...base, expiresAt: new Date(now.getTime() - 1) }, 'u1', now)).toMatchObject({ code: 'quote_expired' });
  });
  it('quotes expire after ~60s', () => {
    expect(quoteExpiry(now).getTime() - now.getTime()).toBe(60_000);
  });
});

describe('KYC + country gates', () => {
  it('needs BASIC for any cash-out and FULL above $1,000', () => {
    expect(requiredKycForCashout(toMicro('10'))).toBe('BASIC');
    expect(requiredKycForCashout(toMicro('1000'))).toBe('BASIC');
    expect(requiredKycForCashout(toMicro('1000.01'))).toBe('FULL');
    expect(kycSatisfies('NONE', 'BASIC')).toBe(false);
    expect(kycSatisfies('BASIC', 'BASIC')).toBe(true);
    expect(kycSatisfies('BASIC', 'FULL')).toBe(false);
    expect(kycSatisfies('FULL', 'FULL')).toBe(true);
  });
  it('blocks sanctioned countries', () => {
    expect(isBlockedCountry('KP')).toBe(true);
    expect(isBlockedCountry('ir')).toBe(true);
    expect(isBlockedCountry('NG')).toBe(false);
    expect(isBlockedCountry(null)).toBe(false);
  });
});

describe('card authorization decision', () => {
  const limits = defaultCardLimits('FREE'); // monthly 2000, daily 1000, per tx 500
  const base = { cardStatus: 'ACTIVE', balance: toMicro('100'), amount: toMicro('40'), currency: 'USD', limits, spentToday: 0n, spentThisMonth: 0n };
  it('default limits follow the tier card limit', () => {
    expect(limits.monthly).toBe(toMicro('2000'));
    expect(limits.daily).toBe(toMicro('1000'));
    expect(limits.perTransaction).toBe(toMicro('500'));
    expect(defaultCardLimits('GOLD').monthly).toBe(toMicro('50000'));
  });
  it('limits round-trip through JSON', () => {
    expect(limitsFromJson(limitsToJson(limits))).toEqual(limits);
    expect(limitsFromJson(null, 'SILVER')).toEqual(defaultCardLimits('SILVER'));
  });
  it('approves when balance covers the amount', () => {
    expect(decideAuthorization(base)).toEqual({ approved: true, reason: null, fxFee: 0n, total: toMicro('40') });
  });
  it('approves exactly-equal balance', () => {
    expect(decideAuthorization({ ...base, balance: toMicro('40') }).approved).toBe(true);
  });
  it('adds the FX spread for non-USD and declines if it no longer fits', () => {
    const d = decideAuthorization({ ...base, currency: 'EUR' });
    expect(d.fxFee).toBe(toMicro('0.2')); // 0.5% of 40
    expect(d.total).toBe(toMicro('40.2'));
    expect(decideAuthorization({ ...base, currency: 'EUR', balance: toMicro('40') })).toMatchObject({ approved: false, reason: 'insufficient_funds' });
  });
  it('declines frozen / inactive cards and frozen accounts', () => {
    expect(decideAuthorization({ ...base, cardStatus: 'FROZEN' }).reason).toBe('card_frozen');
    expect(decideAuthorization({ ...base, cardStatus: 'CANCELLED' }).reason).toBe('card_inactive');
    expect(decideAuthorization({ ...base, userStatus: 'FROZEN' }).reason).toBe('account_frozen');
  });
  it('enforces limits', () => {
    expect(decideAuthorization({ ...base, balance: toMicro('5000'), amount: toMicro('600') }).reason).toBe('over_transaction_limit');
    expect(decideAuthorization({ ...base, spentToday: toMicro('980') }).reason).toBe('over_daily_limit');
    expect(decideAuthorization({ ...base, spentThisMonth: toMicro('1980') }).reason).toBe('over_monthly_limit');
    expect(decideAuthorization({ ...base, channel: 'online', limits: { ...limits, online: false } }).reason).toBe('channel_disabled');
  });
  it('declines insufficient funds and bad amounts', () => {
    expect(decideAuthorization({ ...base, balance: toMicro('39.99') }).reason).toBe('insufficient_funds');
    expect(decideAuthorization({ ...base, amount: 0n }).reason).toBe('invalid_amount');
  });
  it('3DS codes are 6 digits', () => {
    expect(generate3dsCode(() => 0)).toBe('000000');
    expect(generate3dsCode(() => 0.123456789)).toBe('123456');
    expect(generate3dsCode()).toMatch(/^\d{6}$/);
  });
});

describe('buyback threshold', () => {
  const threshold = toMicro('100');
  it('runs at or above threshold', () => {
    expect(shouldRunBuyback({ reserve: toMicro('100'), threshold, lastBurnAt: now, now })).toEqual({ run: true, reason: 'threshold' });
  });
  it('waits below threshold if burned recently', () => {
    expect(shouldRunBuyback({ reserve: toMicro('99.99'), threshold, lastBurnAt: new Date(now.getTime() - 1000), now })).toEqual({ run: false, reason: 'below_threshold' });
  });
  it('runs daily even below threshold', () => {
    expect(shouldRunBuyback({ reserve: toMicro('5'), threshold, lastBurnAt: new Date(now.getTime() - DAILY_MS), now }).reason).toBe('daily');
    expect(shouldRunBuyback({ reserve: toMicro('5'), threshold, lastBurnAt: null, now }).reason).toBe('daily');
  });
  it('force runs, but never with an empty reserve', () => {
    expect(shouldRunBuyback({ reserve: 1n, threshold, lastBurnAt: now, now, force: true }).reason).toBe('force');
    expect(shouldRunBuyback({ reserve: 0n, threshold, lastBurnAt: null, now, force: true })).toEqual({ run: false, reason: 'empty' });
  });
});

describe('tiers + rewards', () => {
  it('maps stakes to tiers', () => {
    expect(tierIdForStake(0n)).toBe('FREE');
    expect(tierIdForStake(999n)).toBe('FREE');
    expect(tierIdForStake(1000n)).toBe('BRONZE');
    expect(tierIdForStake(10_000n)).toBe('SILVER');
    expect(tierIdForStake(250_000n)).toBe('GOLD');
    expect(nextTier(1500n)).toEqual({ id: 'SILVER', minStake: 10000, remaining: 8500 });
    expect(nextTier(100_000n)).toBeNull();
  });
  it('splits rewards pro-rata by stake × tier weight and never over-allocates', () => {
    const shares = computeRewardShares(toMicro('100'), [
      { id: 'a', amount: 1000n, tier: 'BRONZE' },  // w = 1000*100
      { id: 'b', amount: 10000n, tier: 'SILVER' }, // w = 10000*125
      { id: 'c', amount: 500n, tier: 'FREE' },     // weight 0
    ]);
    const total = [...shares.values()].reduce((s, v) => s + v, 0n);
    expect(total <= toMicro('100')).toBe(true);
    expect(shares.has('c')).toBe(false);
    expect(shares.get('b')! / shares.get('a')!).toBe(12n); // 12.5x floored
    expect(computeRewardShares(0n, [{ id: 'a', amount: 1n, tier: 'GOLD' }]).size).toBe(0);
  });
});

describe('helpers', () => {
  it('last4', () => {
    expect(last4Of({ accountNumber: '0123456789' })).toBe('6789');
    expect(last4Of({ iban: 'GB29 NWBK 6016 1331 9268 19' })).toBe('6819');
  });
  it('daily series buckets by UTC day', () => {
    const rows = [
      { createdAt: new Date('2026-12-09T01:00:00Z'), b: 5n },
      { createdAt: new Date('2026-12-09T23:00:00Z'), b: 7n },
      { createdAt: new Date('2026-12-03T10:00:00Z'), b: 1n },
      { createdAt: new Date('2026-11-01T10:00:00Z'), b: 99n },
    ];
    const s = dailySeries(rows, 7, (r) => ({ burned: r.b, usd: r.b * 2n }), now);
    expect(s).toHaveLength(7);
    expect(s[0]).toEqual({ date: '2026-12-03', burned: 1n, usd: 2n });
    expect(s[6]).toEqual({ date: '2026-12-09', burned: 12n, usd: 24n });
  });
});
