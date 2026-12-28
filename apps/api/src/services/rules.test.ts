import { describe, expect, it } from 'vitest';
import { computeFee, quoteSend, toMicro } from '@okxmoney/shared';
import { decideClaim, dueReminders, identityMatchesEscrow } from './escrow';
import { decideOtp, generateOtpCode, hashOtp } from './otp';
import { limitViolation } from './payments';
import { splitEvenly } from './requests';
import { MAX_ATTEMPTS, nextAttemptDelaySec, RETRY_SCHEDULE_SEC } from './webhooks';
import { generateApiKey } from './apikeys';
import { sha256 } from '../lib/crypto';

const DAY = 86_400_000;

describe('escrow claim rules', () => {
  const base = { status: 'PENDING', expiresAt: new Date(Date.now() + 10 * DAY), claimedByUserId: null, senderId: 'sender' };
  const xById = { ...base, platform: 'x', platformUserId: 'x_123', handleNormalised: 'jordanlee', phoneHash: null };
  const xByHandle = { ...base, platform: 'tiktok', platformUserId: null, handleNormalised: 'maria.lopez', phoneHash: null };
  const wa = { ...base, platform: 'whatsapp', platformUserId: null, handleNormalised: 'ph', phoneHash: 'ph' };

  it('matches on (platform, platformUserId) when known, never on handle text alone', () => {
    expect(identityMatchesEscrow(xById, [{ platform: 'x', platformUserId: 'x_123', handleNormalised: 'renamed', phoneHash: null }])).toBe(true);
    // same handle, different account (handle changed hands) → refused
    expect(identityMatchesEscrow(xById, [{ platform: 'x', platformUserId: 'x_999', handleNormalised: 'jordanlee', phoneHash: null }])).toBe(false);
    // same handle on another platform → different person
    expect(identityMatchesEscrow(xByHandle, [{ platform: 'instagram', platformUserId: 'i_1', handleNormalised: 'maria.lopez', phoneHash: null }])).toBe(false);
    expect(identityMatchesEscrow(xByHandle, [{ platform: 'tiktok', platformUserId: 't_1', handleNormalised: 'maria.lopez', phoneHash: null }])).toBe(true);
    expect(identityMatchesEscrow(wa, [{ platform: 'whatsapp', platformUserId: 'ph', handleNormalised: 'ph', phoneHash: 'ph' }])).toBe(true);
    expect(identityMatchesEscrow(wa, [{ platform: 'whatsapp', platformUserId: 'other', handleNormalised: 'other', phoneHash: 'other' }])).toBe(false);
  });

  it('decides claim outcomes: ok, mismatch, expired, unavailable, already yours (double claim)', () => {
    const mine = [{ platform: 'x', platformUserId: 'x_123', handleNormalised: 'jordanlee', phoneHash: null }];
    expect(decideClaim(xById, 'u1', mine)).toBe('ok');
    expect(decideClaim(xById, 'u1', [])).toBe('mismatch');
    expect(decideClaim({ ...xById, expiresAt: new Date(Date.now() - 1) }, 'u1', mine)).toBe('expired');
    expect(decideClaim({ ...xById, status: 'REFUNDED' }, 'u1', mine)).toBe('unavailable');
    expect(decideClaim({ ...xById, status: 'CANCELLED' }, 'u1', mine)).toBe('unavailable');
    expect(decideClaim({ ...xById, status: 'CLAIMED', claimedByUserId: 'u1' }, 'u1', mine)).toBe('already_yours');
    expect(decideClaim({ ...xById, status: 'CLAIMED', claimedByUserId: 'u2' }, 'u1', mine)).toBe('unavailable');
  });

  it('reminders on day 7, 21 and 28, each once', () => {
    const created = new Date('2026-01-01T00:00:00Z');
    expect(dueReminders(created, new Date(created.getTime() + 6 * DAY), [])).toEqual([]);
    expect(dueReminders(created, new Date(created.getTime() + 7 * DAY), [])).toEqual([7]);
    expect(dueReminders(created, new Date(created.getTime() + 22 * DAY), [7])).toEqual([21]);
    expect(dueReminders(created, new Date(created.getTime() + 29 * DAY), [7, 21, 28])).toEqual([]);
  });
});

describe('phone OTP rules', () => {
  const phoneHash = 'phash';
  const ch = (over: Partial<{ attempts: number; expiresAt: Date; consumedAt: Date | null }> = {}) => ({ phoneHash, codeHash: hashOtp(phoneHash, '123456'), attempts: 0, expiresAt: new Date(Date.now() + 600_000), consumedAt: null, ...over });
  it('right code ok, wrong code refused', () => {
    expect(decideOtp(ch(), '123456')).toBe('ok');
    expect(decideOtp(ch(), '654321')).toBe('wrong');
  });
  it('attempt limit (5), expiry (10 min) and single use', () => {
    expect(decideOtp(ch({ attempts: 4 }), '123456')).toBe('ok');
    expect(decideOtp(ch({ attempts: 5 }), '123456')).toBe('locked');
    expect(decideOtp(ch({ expiresAt: new Date(Date.now() - 1) }), '123456')).toBe('expired');
    expect(decideOtp(ch({ consumedAt: new Date() }), '123456')).toBe('consumed');
  });
  it('codes are 6 digits and hashed per phone', () => {
    for (let i = 0; i < 50; i++) expect(generateOtpCode()).toMatch(/^\d{6}$/);
    expect(hashOtp('a', '123456')).not.toBe(hashOtp('b', '123456'));
    expect(hashOtp('a', '123456')).not.toContain('123456');
  });
});

describe('payment limits and fees', () => {
  const ok = { kycLevel: 'NONE', tier: 'FREE', status: 'ACTIVE', sentToday: 0n, sentThisMonth: 0n, mode: 'LIVE' as const };
  it('min $1, max $1,000 unverified, $10,000 with full KYC', () => {
    expect(limitViolation({ ...ok, amount: toMicro('0.99') })?.code).toBe('amount_too_small');
    expect(limitViolation({ ...ok, amount: toMicro('1') })).toBeNull();
    expect(limitViolation({ ...ok, amount: toMicro('1000') })).toBeNull();
    expect(limitViolation({ ...ok, amount: toMicro('1000.01') })?.code).toBe('amount_too_large');
    expect(limitViolation({ ...ok, kycLevel: 'FULL', tier: 'SILVER', amount: toMicro('10000') })).toBeNull(); // Free tier's $5,000 monthly cap would block this
    expect(limitViolation({ ...ok, kycLevel: 'FULL', tier: 'SILVER', amount: toMicro('10000.01') })?.code).toBe('amount_too_large');
  });
  it('frozen accounts, daily and monthly tier caps', () => {
    expect(limitViolation({ ...ok, status: 'FROZEN', amount: toMicro('5') })?.code).toBe('account_frozen');
    expect(limitViolation({ ...ok, status: 'LIMITED', amount: toMicro('150') })?.code).toBe('amount_too_large');
    expect(limitViolation({ ...ok, sentToday: toMicro('2000'), amount: toMicro('600') })?.code).toBe('daily_limit');
    expect(limitViolation({ ...ok, sentThisMonth: toMicro('4500'), amount: toMicro('600') })?.code).toBe('monthly_limit');
    expect(limitViolation({ ...ok, tier: 'GOLD', sentThisMonth: toMicro('4500'), amount: toMicro('600') })).toBeNull();
    expect(limitViolation({ ...ok, mode: 'SANDBOX', sentThisMonth: toMicro('99999'), amount: toMicro('600') })).toBeNull();
  });
  it('internal sends are free; escrow sends pay ~1% (min $0.10) on top', () => {
    expect(quoteSend(toMicro('25'), true)).toMatchObject({ fee: 0n, total: toMicro('25') });
    expect(quoteSend(toMicro('25'), false)).toMatchObject({ fee: toMicro('0.25'), total: toMicro('25.25'), recipientGets: toMicro('25') });
    expect(computeFee(toMicro('2'), 'ESCROW')).toBe(toMicro('0.10'));
  });
  it('split bill: even split sums exactly to the total', () => {
    const parts = splitEvenly(toMicro('100'), 3);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(toMicro('100'));
    expect(parts[0]! - parts[2]!).toBeLessThanOrEqual(1n);
  });
});

describe('webhook retry schedule', () => {
  it('exponential backoff for about a day, then gives up', () => {
    const total = RETRY_SCHEDULE_SEC.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(20 * 3600);
    expect(total).toBeLessThan(26 * 3600);
    for (let i = 1; i < RETRY_SCHEDULE_SEC.length; i++) expect(RETRY_SCHEDULE_SEC[i]!).toBeGreaterThan(RETRY_SCHEDULE_SEC[i - 1]!);
    expect(nextAttemptDelaySec(1)).toBe(60);
    expect(nextAttemptDelaySec(MAX_ATTEMPTS)).toBeNull();
  });
});

describe('API keys', () => {
  it('test keys are sm_test_, live keys sm_live_; only the sha256 is stored', () => {
    const t = generateApiKey('SANDBOX');
    const l = generateApiKey('LIVE');
    expect(t.key).toMatch(/^sm_test_[A-Za-z0-9_-]{32}$/);
    expect(l.key).toMatch(/^sm_live_/);
    expect(t.keyHash).toBe(sha256(t.key));
    expect(t.prefix).toBe(t.key.slice(0, 12));
    expect(t.keyHash).not.toContain(t.key.slice(8));
  });
});
