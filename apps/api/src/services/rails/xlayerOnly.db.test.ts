/**
 * Okxmoney is X Layer only: other networks are refused over HTTP, and rows left over from them neither crash nor get lost.
 * DB-backed, paper mode. Skipped unless DATABASE_URL points at a migrated database.
 */
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { toMicro } from '@okxmoney/shared';
import { hotWallet } from '@okxmoney/providers';

const RETIRED = ['solana', 'ethereum', 'base', 'bnb', 'tron', 'hyperliquid'];
const SOL = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

describe.skipIf(!process.env.DATABASE_URL)('X Layer only (db)', () => {
  let prisma: typeof import('@okxmoney/db').prisma;
  let wd: typeof import('./withdrawals');
  let dep: typeof import('./deposits');
  let ledger: typeof import('../ledger');
  let providers: { paperMode: boolean };
  let app: FastifyInstance;
  let token: string;
  let userId: string;
  const handle = `xl${Date.now().toString(36)}`;
  const hash = () => `0x${randomBytes(32).toString('hex')}`;

  const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => {
    const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}`, ...(method === 'POST' ? { 'idempotency-key': randomBytes(8).toString('hex') } : {}) } });
    return { status: r.statusCode, body: r.json() };
  };
  /** A withdrawal as an earlier version stored it: balance already debited. */
  const oldWithdrawal = (data: { network: string; status?: 'PENDING' | 'BROADCAST' | 'SENT'; txHash?: string; signedTx?: string }) => prisma.$transaction(async (tx) => {
    const row = await tx.chainWithdrawal.create({ data: { userId, token: 'USDC', toAddress: SOL, amount: toMicro('10.5'), fee: toMicro('0.5'), ...data } });
    const from = await ledger.getOrCreateAccount(tx, 'USER', { userId });
    const to = await ledger.getOrCreateAccount(tx, 'CHAIN_WITHDRAWALS');
    await ledger.transfer(tx, { fromAccountId: from.id, toAccountId: to.id, amount: row.amount, type: 'WITHDRAWAL', idempotencyKey: `withdrawal:${row.id}` });
    return row;
  });
  const statusOf = async (id: string) => (await prisma.chainWithdrawal.findUniqueOrThrow({ where: { id } })).status;
  const mainnet = () => { Object.defineProperty(providers, 'paperMode', { value: false, configurable: true, writable: true }); };

  beforeAll(async () => {
    ({ prisma } = await import('@okxmoney/db'));
    wd = await import('./withdrawals');
    dep = await import('./deposits');
    ledger = await import('../ledger');
    ({ providers } = await import('../../lib/providers'));
    app = await (await import('../../server')).buildServer({ logger: false });
    const r = await app.inject({ method: 'POST', url: '/v1/auth/beta', payload: { mode: 'join', handle, passcode: 'correct-horse-7' } });
    expect(r.statusCode).toBe(200);
    token = r.json().accessToken;
    userId = r.json().user.id;
    await call('POST', '/v1/deposits/simulate', { network: 'xlayer', token: 'USDC', amount: '500' });
  });
  afterEach(() => { Object.defineProperty(providers, 'paperMode', { value: true, configurable: true, writable: true }); });
  afterAll(async () => { await app?.close(); });

  it('offers X Layer and nothing else', async () => {
    expect((await call('GET', '/v1/deposits/addresses')).body.map((a: { network: string }) => a.network)).toEqual(['xlayer']);
    // Test-money addresses belong to nobody, so they must never be shown.
    expect((await call('GET', '/v1/deposits/addresses')).body.every((a: { address: string | null }) => a.address === null)).toBe(true);
    expect((await call('GET', '/v1/withdrawals/config')).body.networks).toEqual([{ network: 'xlayer', name: 'X Layer', tokens: ['USDC', 'USDT'] }]);
  });

  it('answers 400 to deposits, claims and withdrawals on any other network', async () => {
    const before = await ledger.getUserBalance(userId);
    for (const network of [...RETIRED, 'polygon']) {
      for (const [url, body] of [
        ['/v1/deposits/simulate', { network, amount: '5' }],
        ['/v1/deposits/claim', { network, tx: hash() }],
        ['/v1/withdrawals', { network, address: `0x${'ab'.repeat(20)}`, amount: '5' }],
      ] as const) {
        const r = await call('POST', url, body);
        expect(r.status, `${url} ${network}`).toBe(400);
        expect(r.body.error.message).toMatch(/only supports X Layer/);
      }
      await expect(wd.createWithdrawal(userId, { network, token: 'USDC', address: `0x${'ab'.repeat(20)}`, amount: toMicro('5') })).rejects.toMatchObject({ status: 400, code: 'unsupported_network' });
    }
    expect(await ledger.getUserBalance(userId)).toBe(before);
  });

  it('withdraws on X Layer to a 0x address only', async () => {
    const bad = await call('POST', '/v1/withdrawals', { network: 'xlayer', address: SOL, amount: '5' });
    expect(bad).toMatchObject({ status: 400, body: { error: { code: 'invalid_address' } } });
    const ok = await call('POST', '/v1/withdrawals', { network: 'xlayer', token: 'USDT', address: `0x${'ab'.repeat(20)}`, amount: '5' });
    expect(ok).toMatchObject({ status: 201, body: { status: 'sent', networkName: 'X Layer' } });
  });

  it('links a 0x wallet, refuses a Solana one, and can still unlink an old Solana wallet', async () => {
    expect(await call('POST', '/v1/wallets/challenge', { address: SOL })).toMatchObject({ status: 400, body: { error: { code: 'invalid_address' } } });
    expect(await call('POST', '/v1/wallets', { address: SOL, signature: 'A'.repeat(88) })).toMatchObject({ status: 400, body: { error: { code: 'invalid_address' } } });

    const wallet = hotWallet({ HOT_WALLET_PRIVATE_KEY: hash() });
    const other = hotWallet({ HOT_WALLET_PRIVATE_KEY: hash() });
    const { message } = (await call('POST', '/v1/wallets/challenge', { address: wallet.address })).body;
    expect(await call('POST', '/v1/wallets', { address: wallet.address, signature: await other.signMessage({ message }) })).toMatchObject({ status: 400, body: { error: { code: 'signature_mismatch' } } });
    expect(await call('POST', '/v1/wallets', { address: wallet.address, signature: await wallet.signMessage({ message }) })).toMatchObject({ status: 200, body: { address: wallet.address.toLowerCase() } });

    const address = `${SOL.slice(0, 30)}${handle}`.slice(0, 44);
    const old = await prisma.linkedWallet.create({ data: { userId, address } });
    expect((await call('GET', '/v1/wallets')).body.items.map((w: { address: string }) => w.address)).toContain(address);
    expect((await call('DELETE', `/v1/wallets/${old.id}`)).status).toBe(200);
    expect(await prisma.linkedWallet.findUnique({ where: { id: old.id } })).toBeNull();
  });

  it('lists old deposits and withdrawals of every retired or unknown network', async () => {
    const { overview, deposits } = await import('./admin');
    for (const network of [...RETIRED, 'polygon']) {
      await prisma.deposit.create({ data: { userId, network, token: 'USDC', address: SOL, txHash: hash(), amount: toMicro('1'), creditedUsdc: toMicro('1'), confirmations: 64, status: 'SWEPT', sweepTxHash: 'direct' } });
      await oldWithdrawal({ network, status: 'SENT', txHash: hash() });
    }
    const deps = (await call('GET', '/v1/deposits')).body.items as { network: string; networkName: string; explorerUrl: string | null }[];
    expect(deps.find((d) => d.network === 'solana')).toMatchObject({ networkName: 'Solana', explorerUrl: expect.stringContaining('solscan.io') });
    expect(deps.find((d) => d.network === 'polygon')).toMatchObject({ networkName: 'polygon', explorerUrl: null });
    const wds = (await call('GET', '/v1/withdrawals')).body.items as typeof deps;
    expect(wds.find((d) => d.network === 'bnb')).toMatchObject({ networkName: 'BNB Chain', explorerUrl: expect.stringContaining('bscscan.com') });
    const feed = JSON.stringify((await call('GET', '/v1/activity?limit=50')).body);
    for (const s of ['Deposit from BNB Chain', 'USDC on Hyperliquid', 'Deposit from X Layer', 'Deposit from polygon']) expect(feed).toContain(s);
    expect((await deposits()).length).toBeGreaterThan(0);
    expect(await overview()).toHaveProperty('alerts');
  });

  it('old deposits: credited if already confirmed, otherwise left pending; jobs keep running', async () => {
    const mk = (confirmations: number) => prisma.deposit.create({ data: { userId, network: 'hyperliquid', token: 'USDC', address: SOL, txHash: hash(), amount: toMicro('3'), confirmations, status: 'CONFIRMING' } });
    const [ready, waiting] = [await mk(3), await mk(1)];
    const before = await ledger.getUserBalance(userId);
    await dep.pollDeposits();
    await dep.creditConfirmedDeposits();
    await dep.creditConfirmedDeposits();
    await dep.sweepDeposits();
    expect(await ledger.getUserBalance(userId)).toBe(before + toMicro('3'));
    expect((await prisma.deposit.findUniqueOrThrow({ where: { id: ready.id } })).status).toBe('CREDITED');
    expect((await prisma.deposit.findUniqueOrThrow({ where: { id: waiting.id } })).status).toBe('CONFIRMING');
    expect((await (await import('./admin')).overview()).alerts.join(' ')).toMatch(/deposit\(s\) on a network we no longer use/);
  });

  it('pending withdrawals that were never signed are refunded in full, once', async () => {
    for (const mode of ['paper', 'mainnet']) {
      if (mode === 'mainnet') mainnet();
      const before = await ledger.getUserBalance(userId);
      const w = await oldWithdrawal({ network: 'solana' });
      expect(await ledger.getUserBalance(userId)).toBe(before - toMicro('10.5'));
      await Promise.all([wd.processOne(w.id), wd.processOne(w.id)]);
      await wd.processWithdrawals();
      expect(await statusOf(w.id)).toBe('FAILED');
      expect(await ledger.getUserBalance(userId)).toBe(before);
      const row = (await call('GET', '/v1/withdrawals')).body.items.find((x: { id: string }) => x.id === w.id);
      expect(row.failureReason).toMatch(/only uses X Layer.*Solana/);
    }
  });

  it('signed withdrawals on a retired network are never refunded or resent automatically; an admin settles them', async () => {
    mainnet();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const before = await ledger.getUserBalance(userId);
    const signed = () => oldWithdrawal({ network: 'solana', status: 'BROADCAST', txHash: hash(), signedTx: 'AAAA' });
    const [landed, lost] = [await signed(), await signed()];
    const log = { warn: vi.fn(), error: vi.fn() };
    for (let i = 0; i < 2; i++) await wd.processWithdrawals(log);
    await wd.processOne(landed.id);
    // losing the race to a worker that signed it must not refund
    expect(await wd.failWithdrawal(landed.id, 'race', undefined, { neverSigned: true })).toBe(false);
    expect(await statusOf(landed.id)).toBe('BROADCAST');
    expect(await ledger.getUserBalance(userId)).toBe(before - toMicro('21'));
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledTimes(1);
    expect((await wd.withdrawalsToReview()).map((w) => w.id)).toEqual(expect.arrayContaining([landed.id, lost.id]));
    expect((await (await import('./admin')).overview()).alerts.join(' ')).toMatch(/signed on a network/);

    // only admins can settle
    expect((await call('POST', `/v1/admin/withdrawals/${lost.id}/resolve`, { outcome: 'refund', reason: 'never landed' })).status).toBe(403);
    await prisma.user.update({ where: { id: userId }, data: { role: 'ADMIN' } });
    expect((await call('GET', '/v1/admin/withdrawals/review')).body.items[0].explorerUrl).toContain('solscan.io');
    expect(await call('POST', `/v1/admin/withdrawals/${landed.id}/resolve`, { outcome: 'sent', reason: 'seen on Solscan' })).toMatchObject({ status: 200, body: { status: 'sent' } });
    expect(await call('POST', `/v1/admin/withdrawals/${lost.id}/resolve`, { outcome: 'refund', reason: 'never landed' })).toMatchObject({ status: 200, body: { status: 'failed' } });
    expect((await call('POST', `/v1/admin/withdrawals/${lost.id}/resolve`, { outcome: 'refund', reason: 'again' })).status).toBe(409);
    expect((await call('POST', '/v1/admin/deposits/simulate', { userId, network: 'base', amount: '5', reason: 'test' })).status).toBe(400);
    expect(await ledger.getUserBalance(userId)).toBe(before - toMicro('10.5'));
  });
});
