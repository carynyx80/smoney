import { describe, expect, it } from 'vitest';
import { FEE_SPLIT_BPS, splitFee, toMicro } from '@okxmoney/shared';
import { FakeLedgerDb } from '../test/fakeLedgerDb';
import { collectFee, computeDeltas, computeDrift, creditUserFrom, getOrCreateAccount, postTransaction, transfer, userAccount, validateEntries } from './ledger';

describe('ledger: pure rules', () => {
  it('rejects unbalanced, empty, zero and negative entries', () => {
    expect(() => validateEntries([])).toThrow();
    expect(() => validateEntries([{ accountId: 'a', amount: 5n, direction: 'DEBIT' }, { accountId: 'b', amount: 4n, direction: 'CREDIT' }])).toThrow(/Unbalanced/);
    expect(() => validateEntries([{ accountId: 'a', amount: 0n, direction: 'DEBIT' }, { accountId: 'b', amount: 0n, direction: 'CREDIT' }])).toThrow();
    expect(() => validateEntries([{ accountId: 'a', amount: -1n, direction: 'DEBIT' }, { accountId: 'b', amount: -1n, direction: 'CREDIT' }])).toThrow();
    expect(validateEntries([{ accountId: 'a', amount: 7n, direction: 'DEBIT' }, { accountId: 'b', amount: 3n, direction: 'CREDIT' }, { accountId: 'c', amount: 4n, direction: 'CREDIT' }])).toBe(7n);
  });

  it('computes credit-normal deltas', () => {
    const d = computeDeltas([{ accountId: 'u', amount: 10n, direction: 'DEBIT' }, { accountId: 'e', amount: 10n, direction: 'CREDIT' }]);
    expect(d.get('u')).toBe(-10n);
    expect(d.get('e')).toBe(10n);
  });

  it('fee split sums to the fee in bps (10000) with rounding to OPS', () => {
    expect(FEE_SPLIT_BPS.BURN + FEE_SPLIT_BPS.HOLDER_REWARDS + FEE_SPLIT_BPS.OPS).toBe(10_000);
    for (const fee of [1n, 3n, 7n, 99n, 100_001n, toMicro('0.10'), toMicro('12.34')]) {
      const s = splitFee(fee);
      expect(s.burn + s.holderRewards + s.ops).toBe(fee);
      expect(s.ops).toBeGreaterThanOrEqual(s.holderRewards);
    }
    expect(splitFee(100n)).toEqual({ burn: 10n, holderRewards: 0n, ops: 90n });
    expect(splitFee(7n)).toEqual({ burn: 0n, holderRewards: 0n, ops: 7n });
  });

  it('drift is the sum of absolute discrepancies', () => {
    expect(computeDrift({ debits: 10n, credits: 10n, cacheMismatch: 0n, assetShortfall: 0n, injected: 0n })).toBe(0n);
    expect(computeDrift({ debits: 10n, credits: 10n, cacheMismatch: 0n, assetShortfall: 0n, injected: 5n })).toBe(5n);
    expect(computeDrift({ debits: 12n, credits: 10n, cacheMismatch: 3n, assetShortfall: -9n, injected: -1n })).toBe(6n);
  });
});

describe('ledger: postTransaction on an in-memory book', () => {
  async function setup() {
    const db = new FakeLedgerDb();
    const tx = db.tx;
    await creditUserFrom(tx, { userId: 'alice', amount: toMicro('100'), source: 'ONRAMP_CLEARING', type: 'ONRAMP', idempotencyKey: 'fund-alice' });
    return { db, tx };
  }

  it('every transaction balances to zero and cached balances match entries', async () => {
    const { db, tx } = await setup();
    const alice = await userAccount(tx, 'alice');
    const bob = await userAccount(tx, 'bob');
    await transfer(tx, { fromAccountId: alice.id, toAccountId: bob.id, amount: toMicro('30'), type: 'PAYMENT' });
    expect(db.imbalance()).toBe(0n);
    for (const a of db.accounts) expect(a.balance).toBe(db.derived(a.id));
    expect(db.accounts.find((a) => a.id === alice.id)!.balance).toBe(toMicro('70'));
    expect(db.accounts.find((a) => a.id === bob.id)!.balance).toBe(toMicro('30'));
    const clearing = db.accounts.find((a) => a.type === 'ONRAMP_CLEARING')!;
    expect(clearing.balance).toBe(-toMicro('100'));
    expect(clearing.allowNegative).toBe(true);
  });

  it('never lets a USER balance go negative (402 insufficient_funds) and writes nothing', async () => {
    const { db, tx } = await setup();
    const alice = await userAccount(tx, 'alice');
    const bob = await userAccount(tx, 'bob');
    const before = db.entries.length;
    await expect(transfer(tx, { fromAccountId: alice.id, toAccountId: bob.id, amount: toMicro('100.000001'), type: 'PAYMENT' })).rejects.toMatchObject({ status: 402, code: 'insufficient_funds' });
    expect(db.entries.length).toBe(before);
    expect(db.accounts.find((a) => a.id === alice.id)!.balance).toBe(toMicro('100'));
  });

  it('idempotent replay returns the same transaction and moves money once', async () => {
    const { db, tx } = await setup();
    const alice = await userAccount(tx, 'alice');
    const bob = await userAccount(tx, 'bob');
    const a = await transfer(tx, { fromAccountId: alice.id, toAccountId: bob.id, amount: toMicro('10'), type: 'PAYMENT', idempotencyKey: 'pay-1' });
    const b = await transfer(tx, { fromAccountId: alice.id, toAccountId: bob.id, amount: toMicro('10'), type: 'PAYMENT', idempotencyKey: 'pay-1' });
    expect(b.id).toBe(a.id);
    expect(db.accounts.find((x) => x.id === bob.id)!.balance).toBe(toMicro('10'));
    expect(db.txs.filter((t) => t.idempotencyKey === 'pay-1')).toHaveLength(1);
  });

  it('collectFee splits 10/90 into burn and treasury and records a FeeDistribution', async () => {
    const { db, tx } = await setup();
    const alice = await userAccount(tx, 'alice');
    const fee = toMicro('1.01');
    await collectFee(tx, { fromAccountId: alice.id, fee, source: 'escrow', idempotencyKey: 'fee-1' });
    await collectFee(tx, { fromAccountId: alice.id, fee, source: 'escrow', idempotencyKey: 'fee-1' }); // replay
    const s = splitFee(fee);
    const bal = (t: string) => db.accounts.find((a) => a.type === t)!.balance;
    const balOr0 = (t: string) => db.accounts.find((a) => a.type === t)?.balance ?? 0n;
    expect(bal('BURN_RESERVE')).toBe(s.burn);
    expect(balOr0('HOLDER_REWARDS')).toBe(0n);
    expect(bal('OPS')).toBe(s.ops);
    expect(bal('BURN_RESERVE') + balOr0('HOLDER_REWARDS') + bal('OPS')).toBe(fee);
    expect(db.fees).toHaveLength(1);
    expect(db.imbalance()).toBe(0n);
  });

  it('rejects mixing ledger modes in one transaction', async () => {
    const { tx } = await setup();
    const live = await userAccount(tx, 'alice', 'LIVE');
    const sandbox = await getOrCreateAccount(tx, 'USER', { userId: 'alice', mode: 'SANDBOX' });
    await expect(transfer(tx, { fromAccountId: live.id, toAccountId: sandbox.id, amount: 1n, type: 'X' })).rejects.toThrow(/mode/);
  });

  it('multi-leg transaction (escrow refund shape) balances', async () => {
    const { db, tx } = await setup();
    const alice = await userAccount(tx, 'alice');
    const escrow = await getOrCreateAccount(tx, 'ESCROW');
    await transfer(tx, { fromAccountId: alice.id, toAccountId: escrow.id, amount: toMicro('25'), type: 'ESCROW_HOLD' });
    await collectFee(tx, { fromAccountId: alice.id, fee: toMicro('0.25'), source: 'escrow' });
    expect(db.accounts.find((a) => a.id === alice.id)!.balance).toBe(toMicro('74.75'));
    const s = splitFee(toMicro('0.25'));
    const id = (t: string) => db.accounts.find((a) => a.type === t)!.id;
    await postTransaction(tx, {
      type: 'ESCROW_REFUND',
      entries: [
        { accountId: escrow.id, amount: toMicro('25'), direction: 'DEBIT' },
        { accountId: id('BURN_RESERVE'), amount: s.burn, direction: 'DEBIT' },
        { accountId: id('OPS'), amount: s.ops, direction: 'DEBIT' },
        { accountId: alice.id, amount: toMicro('25.25'), direction: 'CREDIT' },
      ],
    });
    expect(db.accounts.find((a) => a.id === alice.id)!.balance).toBe(toMicro('100'));
    expect(db.imbalance()).toBe(0n);
  });
});
