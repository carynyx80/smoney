/**
 * DB-backed tests (need Postgres with the Prisma schema applied):
 *   DATABASE_URL=postgresql://… npx prisma db push --schema prisma/schema.prisma && npx vitest run apps/api
 * Skipped automatically when DATABASE_URL is not set.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Platform } from '@okxmoney/shared';
import { toMicro } from '@okxmoney/shared';

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)('DB integration', () => {
  // Imported lazily so the file loads without a database.
  let db: typeof import('@okxmoney/db');
  let ledger: typeof import('../services/ledger');
  let users: typeof import('../services/users');
  let payments: typeof import('../services/payments');
  let escrow: typeof import('../services/escrow');
  let otp: typeof import('../services/otp');
  let crypto: typeof import('../lib/crypto');
  let idem: typeof import('../lib/idempotency');

  const run = randomUUID().slice(0, 8);
  const h = (name: string) => `${name}${run}`.toLowerCase().slice(0, 15);

  beforeAll(async () => {
    db = await import('@okxmoney/db');
    ledger = await import('../services/ledger');
    users = await import('../services/users');
    payments = await import('../services/payments');
    escrow = await import('../services/escrow');
    otp = await import('../services/otp');
    crypto = await import('../lib/crypto');
    idem = await import('../lib/idempotency');
    idem.setIdempotencyStore(idem.prismaIdempotencyStore);
  });
  afterAll(async () => {
    await db?.prisma.$disconnect();
  });

  async function makeUser(platform: Platform, handle: string, fund = '100') {
    const user = await db.prisma.$transaction(async (tx) => {
      const u = await users.createUserWithIdentity(tx, { platform, platformUserId: `${platform}_${handle}`, handle, displayName: handle, avatarUrl: null });
      if (fund !== '0') await ledger.creditUserFrom(tx, { userId: u.id, amount: toMicro(fund), source: 'ONRAMP_CLEARING', type: 'TEST_FUND', idempotencyKey: `test-fund:${u.id}` });
      return u;
    });
    return { ...user, kycLevel: 'NONE', tier: 'FREE', status: 'ACTIVE', country: null };
  }
  const bal = (id: string) => ledger.getUserBalance(id);

  describe('ledger', () => {
    it('concurrent debits cannot overdraw', async () => {
      const a = await makeUser('x', h('conc'), '100');
      const b = await makeUser('x', h('concb'), '0');
      const attempts = Array.from({ length: 8 }, () =>
        db.prisma.$transaction(async (tx) => {
          const from = await ledger.userAccount(tx, a.id);
          const to = await ledger.userAccount(tx, b.id);
          return ledger.transfer(tx, { fromAccountId: from.id, toAccountId: to.id, amount: toMicro('30'), type: 'TEST' });
        }),
      );
      const results = await Promise.allSettled(attempts);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
      expect(await bal(a.id)).toBe(toMicro('10'));
      expect(await bal(b.id)).toBe(toMicro('90'));
    });

    it('idempotent replay returns the same transaction', async () => {
      const a = await makeUser('x', h('idem'), '50');
      const b = await makeUser('x', h('idemb'), '0');
      const key = `t-${randomUUID()}`;
      const go = () => db.prisma.$transaction(async (tx) => ledger.transfer(tx, { fromAccountId: (await ledger.userAccount(tx, a.id)).id, toAccountId: (await ledger.userAccount(tx, b.id)).id, amount: toMicro('5'), type: 'TEST', idempotencyKey: key }));
      const [x, y] = await Promise.all([go(), go()]);
      expect(x.id).toBe(y.id);
      expect(await bal(b.id)).toBe(toMicro('5'));
    });

    it('reconciliation passes on clean books and catches injected and real drift', async () => {
      const clean = await ledger.reconcile({ record: false });
      expect(clean.details).toHaveProperty('debits');
      expect((clean.details as { debits: string; credits: string }).debits).toBe((clean.details as { credits: string }).credits);
      const injected = await ledger.reconcile({ injectDrift: 123n });
      expect(injected.ok).toBe(false);
      expect(injected.drift).toBeGreaterThanOrEqual(123n);
      const u = await makeUser('x', h('drift'), '10');
      await db.prisma.ledgerAccount.updateMany({ where: { userId: u.id, type: 'USER' }, data: { balance: { increment: 7n } } });
      const real = await ledger.reconcile({ record: false });
      expect(real.ok).toBe(false);
      expect(real.drift).toBeGreaterThanOrEqual(7n);
      await db.prisma.ledgerAccount.updateMany({ where: { userId: u.id, type: 'USER' }, data: { balance: { decrement: 7n } } });
    });
  });

  describe('escrow', () => {
    async function sendToStranger(sender: Awaited<ReturnType<typeof makeUser>>, platform: Platform, handle: string, amount = '25.00') {
      const p = await payments.createPayment(sender, { to: { platform, handle }, amount });
      const token = p.claim_url!.split('/claim/')[1]!;
      return { p, token };
    }

    it('creating an escrow debits sender (amount + fee) and holds funds', async () => {
      const s = await makeUser('x', h('esc1'), '100');
      const { p } = await sendToStranger(s, 'tiktok', h('stranger1'));
      expect(p.status).toBe('pending_claim');
      expect(p.fee).toBe('0.25');
      expect(p.claim_url).toMatch(/\/claim\/[A-Za-z0-9_-]{43}$/);
      expect(await bal(s.id)).toBe(toMicro('74.75'));
      const e = await db.prisma.escrow.findFirstOrThrow({ where: { payment: { id: p.id } } });
      expect(e.claimTokenHash).toBe(crypto.sha256(p.claim_url!.split('/claim/')[1]!));
    });

    it('correct identity claims; wrong identity refused; double claim returns the same result', async () => {
      const s = await makeUser('x', h('esc2'), '100');
      const target = h('rcpt2');
      const { token } = await sendToStranger(s, 'instagram', target);
      const wrong = await makeUser('tiktok', target, '0'); // same handle, different platform
      await expect(escrow.claimEscrow(token, wrong.id)).rejects.toMatchObject({ status: 403, code: 'identity_mismatch' });
      const right = await makeUser('instagram', target, '0');
      const r1 = await escrow.claimEscrow(token, right.id);
      expect(r1).toMatchObject({ status: 'claimed', amount: '25.00' });
      const r2 = await escrow.claimEscrow(token, right.id);
      expect(r2.amount).toBe('25.00');
      expect(await bal(right.id)).toBe(toMicro('25'));
      const claims = await db.prisma.claim.findMany({ where: { userId: wrong.id } });
      expect(claims.some((c) => !c.success)).toBe(true);
    });

    it('phone claim: right OTP, wrong OTP and attempt limit', async () => {
      const s = await makeUser('x', h('esc3'), '100');
      const phone = `+23480${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;
      const { token } = await sendToStranger(s, 'whatsapp', phone, '10.00');
      const e = await escrow.escrowIdForToken(token);
      const started = await otp.startOtp(phone, 'claim', { escrowId: e.id });
      expect(started.devCode).toMatch(/^\d{6}$/);
      const wrongCode = started.devCode === '000000' ? '111111' : '000000';
      await expect(otp.verifyOtp({ escrowId: e.id, purpose: 'claim' }, wrongCode)).rejects.toMatchObject({ code: 'otp_invalid' });
      const ok = await otp.verifyOtp({ escrowId: e.id, purpose: 'claim' }, started.devCode!);
      expect(ok.phoneHash).toBe(crypto.hashPhone(phone));
      // attempt limit on a fresh challenge
      const again = await otp.startOtp(phone, 'claim', { escrowId: e.id });
      const bad = again.devCode === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) await expect(otp.verifyOtp({ escrowId: e.id, purpose: 'claim' }, bad)).rejects.toBeTruthy();
      await expect(otp.verifyOtp({ escrowId: e.id, purpose: 'claim' }, again.devCode!)).rejects.toMatchObject({ code: 'otp_locked' });
      // third send in the hour is allowed, fourth is not
      await otp.startOtp(phone, 'claim', { escrowId: e.id });
      await expect(otp.startOtp(phone, 'claim', { escrowId: e.id })).rejects.toMatchObject({ code: 'otp_rate_limited' });
    });

    it('expiry after 30 days refunds exactly once including the fee', async () => {
      const s = await makeUser('x', h('esc4'), '100');
      const { p } = await sendToStranger(s, 'x', h('ghost4'));
      expect(await bal(s.id)).toBe(toMicro('74.75'));
      const e = await db.prisma.escrow.findFirstOrThrow({ where: { payment: { id: p.id } } });
      const later = new Date(e.expiresAt.getTime() + 1000);
      const [r1, r2] = await Promise.all([escrow.refundEscrow(e.id, 'expired', { now: later }), escrow.refundEscrow(e.id, 'expired', { now: later })]);
      expect([r1.refunded, r2.refunded].filter(Boolean)).toHaveLength(1);
      await escrow.refundExpiredEscrows(later);
      expect(await bal(s.id)).toBe(toMicro('100'));
      const fresh = await db.prisma.escrow.findUniqueOrThrow({ where: { id: e.id } });
      expect(fresh.status).toBe('REFUNDED');
      expect((await escrow.refundEscrow(e.id, 'expired', { now: later })).refunded).toBe(false);
    });

    it('not refunded before expiry', async () => {
      const s = await makeUser('x', h('esc5'), '100');
      const { p } = await sendToStranger(s, 'x', h('ghost5'));
      const e = await db.prisma.escrow.findFirstOrThrow({ where: { payment: { id: p.id } } });
      expect((await escrow.refundEscrow(e.id, 'expired')).refunded).toBe(false);
    });

    it('claim racing refund produces exactly one outcome', async () => {
      const s = await makeUser('x', h('esc6'), '100');
      const target = h('race6');
      const { p, token } = await sendToStranger(s, 'github', target);
      const claimer = await makeUser('github', target, '0');
      const e = await db.prisma.escrow.findFirstOrThrow({ where: { payment: { id: p.id } } });
      const results = await Promise.allSettled([escrow.claimEscrow(token, claimer.id), escrow.refundEscrow(e.id, 'cancelled')]);
      const claimed = results[0].status === 'fulfilled';
      const refunded = results[1].status === 'fulfilled' && results[1].value.refunded;
      expect(Number(claimed) + Number(refunded)).toBe(1);
      const total = (await bal(s.id)) + (await bal(claimer.id));
      expect(total === toMicro('100') || total === toMicro('99.75')).toBe(true);
    });

    it('cancel refunds in full (amount + fee)', async () => {
      const s = await makeUser('x', h('esc7'), '100');
      const { p } = await sendToStranger(s, 'youtube', h('chan7'), '40.00');
      expect(await bal(s.id)).toBe(toMicro('59.60'));
      const c = await escrow.cancelPayment(s.id, p.id, 'LIVE');
      expect(c.status).toBe('cancelled');
      expect(await bal(s.id)).toBe(toMicro('100'));
      await expect(escrow.cancelPayment(s.id, p.id, 'LIVE')).resolves.toMatchObject({ status: 'cancelled' });
    });

    it('internal transfer to an Okxmoney user completes instantly and free', async () => {
      const s = await makeUser('x', h('int8'), '100');
      const r = await makeUser('tiktok', h('intr8'), '0');
      const p = await payments.createPayment(s, { to: { platform: 'tiktok', handle: r.primaryHandle } , amount: '12.34' });
      expect(p).toMatchObject({ status: 'completed', fee: '0.00', claim_url: null });
      expect(await bal(r.id)).toBe(toMicro('12.34'));
      await expect(payments.createPayment(s, { to: { platform: 'x', handle: s.primaryHandle }, amount: '1' })).rejects.toMatchObject({ code: 'self_payment' });
      await expect(payments.createPayment(s, { to: { platform: 'x', handle: h('nobody') }, amount: '1000.01' })).rejects.toMatchObject({ code: 'amount_too_large' });
    });
  });
});
