import { CHAINS, usdtToUsdc } from '@smoney/shared';
import { describe, expect, it } from 'vitest';
import { MockProfileResolver, mockPlatformUserId, mockProfile } from './resolvers/mock';
import { MockOAuthProvider } from './oauth/mock';
import { MockDepositAddressProvider } from './chains/addresses';
import { MockChainWatcher, MockSwapProvider } from './chains/mock';
import { MockCardIssuer, StablecoinCardIssuer, mockPan } from './card';
import { MockOffRamp } from './offramp/mock';
import { MockBuyback } from './token';
import { MockOtpSender } from './notify';
import { createProviders } from './index';
import { luhnValid } from './util';

const allResolvers = () => (['x', 'tiktok', 'instagram', 'telegram', 'youtube', 'facebook', 'github'] as const).map((p) => new MockProfileResolver(p, 3000));

describe('MockProfileResolver', () => {
  it('returns jordanlee on exactly X, TikTok and Instagram with fixed follower counts', async () => {
    const results = await Promise.all(allResolvers().map((r) => r.resolve('@JordanLee')));
    const found = results.filter(Boolean);
    expect(found.map((p) => p!.platform).sort()).toEqual(['instagram', 'tiktok', 'x']);
    const by = Object.fromEntries(found.map((p) => [p!.platform, p!]));
    expect(by.x!.followerCount).toBe(12400);
    expect(by.x!.verified).toBe(true);
    expect(by.tiktok!.followerCount).toBe(3100);
    expect(by.instagram!.followerCount).toBe(870);
    expect(by.x!.avatarUrl).toBe('https://api.dicebear.com/9.x/glass/svg?seed=x-jordanlee');
  });

  it('is deterministic for any handle and finds ~3 platforms', async () => {
    const a = await Promise.all(allResolvers().map((r) => r.resolve('zephyr_q')));
    const b = await Promise.all(allResolvers().map((r) => r.resolve('zephyr_q')));
    expect(a).toEqual(b);
    const n = a.filter(Boolean).length;
    expect(n).toBeGreaterThanOrEqual(1);
    expect(n).toBeLessThanOrEqual(3);
  });

  it('has two different people called maria on X and Instagram', async () => {
    const x = mockProfile('x', 'maria');
    const ig = mockProfile('instagram', 'maria');
    expect(x && ig).toBeTruthy();
    expect(x!.displayName).not.toBe(ig!.displayName);
    expect(x!.platformUserId).not.toBe(ig!.platformUserId);
  });

  it('throws for handles ending in .fail', async () => {
    await expect(new MockProfileResolver('x').resolve('bob.fail')).rejects.toThrow();
    await expect(new MockProfileResolver('instagram').resolve('jordanlee.fail')).rejects.toThrow();
  });

  it('sleeps for .slow handles and honours AbortSignal', async () => {
    const r = new MockProfileResolver('instagram', 3000);
    const ctrl = new AbortController();
    const started = Date.now();
    setTimeout(() => ctrl.abort(), 50);
    await expect(r.resolve('jordanlee.slow', ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - started).toBeLessThan(1000);

    const fast = new MockProfileResolver('instagram', 20);
    const p = await fast.resolve('jordanlee.slow');
    expect(p?.followerCount).toBe(870);
  });

  it('mock OAuth identity matches the resolver identity', async () => {
    const o = new MockOAuthProvider('tiktok');
    const url = new URL(o.getAuthorizeUrl({ state: 'st', codeChallenge: 'cc', redirectUri: 'http://localhost:4000/v1/auth/tiktok/callback' }));
    expect(url.searchParams.get('state')).toBe('st');
    const prof = await o.exchangeCode({ code: url.searchParams.get('code')!, codeVerifier: 'v', redirectUri: '' });
    expect(prof.handle).toBe('jordanlee');
    expect(prof.platformUserId).toBe(mockProfile('tiktok', 'jordanlee')!.platformUserId);
    const other = await o.exchangeCode({ code: 'mock_handle:maria.lopez', codeVerifier: 'v', redirectUri: '' });
    expect(other.platformUserId).toBe(mockPlatformUserId('tiktok', 'maria.lopez'));
  });
});

describe('MockDepositAddressProvider', () => {
  const p = new MockDepositAddressProvider();
  it('is deterministic per (userIndex, network) and differs across users', async () => {
    for (const c of CHAINS) {
      expect(await p.getAddress(7, c.id)).toBe(await p.getAddress(7, c.id));
      expect(await p.getAddress(7, c.id)).not.toBe(await p.getAddress(8, c.id));
    }
  });
  it('uses the right format for each chain kind', async () => {
    for (const c of CHAINS) {
      const a = await p.getAddress(3, c.id);
      if (c.kind === 'evm') expect(a).toMatch(/^0x[0-9a-f]{40}$/);
      if (c.kind === 'solana') expect(a).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
      if (c.kind === 'tron') expect(a).toMatch(/^T[1-9A-HJ-NP-Za-km-z]{33}$/);
    }
    expect(await p.getAddress(3, 'ethereum')).not.toBe(await p.getAddress(3, 'base'));
  });
});

describe('MockChainWatcher', () => {
  it('returns injected deposits for watched addresses once, past the cursor', async () => {
    const w = new MockChainWatcher('base');
    const addr = MockDepositAddressProvider.derive(1, 'base');
    w.injectDeposit({ address: addr, amount: 25_000_000n });
    w.injectDeposit({ address: MockDepositAddressProvider.derive(2, 'base'), amount: 1n });
    const first = await w.poll([addr.toUpperCase().replace('0X', '0x')], null);
    expect(first.deposits).toHaveLength(1);
    expect(first.deposits[0]!.confirmations).toBeGreaterThanOrEqual(10);
    expect(first.deposits[0]!.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    const second = await w.poll([addr], first.cursor);
    expect(second.deposits).toHaveLength(0);
    expect(() => w.injectDeposit({ address: addr, token: 'USDT', amount: 1n })).toThrow(/not supported/);
  });
  it('swap converts USDT to USDC minus 0.1%', async () => {
    const r = await new MockSwapProvider().swapUsdtToUsdc(100_000_000n, 'tron');
    expect(r.usdcOut).toBe(usdtToUsdc(100_000_000n));
    expect(r.usdcOut).toBe(99_900_000n);
  });
});

describe('Card issuer', () => {
  it('mock card network is always mastercard with a Luhn-valid 5555 3412 4444 PAN', async () => {
    const c = new MockCardIssuer();
    expect(c.network).toBe('mastercard');
    const { cardholderId } = await c.createCardholder('u1', { firstName: 'A', lastName: 'B', dob: '1990-01-01', country: 'US', addressLine: '1 Main' });
    const card = await c.issueVirtualCard(cardholderId);
    const d = await c.getCardDetails(card.cardId);
    expect(d.pan).toMatch(/^555534124444\d{4}$/);
    expect(luhnValid(d.pan)).toBe(true);
    expect(d.last4).toBe(card.last4);
    expect(d.cvv).toMatch(/^\d{3}$/);
    for (let i = 0; i < 50; i++) expect(luhnValid(mockPan(`seed${i}`))).toBe(true);
  });
  it('real adapter and createProviders card are mastercard too', () => {
    expect(new StablecoinCardIssuer({}).network).toBe('mastercard');
    for (const paper of [true, false]) {
      const p = createProviders({ PAPER_MODE: paper, ONRAMP_PROVIDER: 'mock', OFFRAMP_PROVIDER: 'mock', CARD_ISSUER: 'stablecard', KYC_PROVIDER: 'mock', OTP_PROVIDER: 'mock' });
      expect(p.card.network).toBe('mastercard');
    }
  });
  it('simulated transactions are recorded and declined when frozen', async () => {
    const c = new MockCardIssuer();
    const card = await c.issueVirtualCard('ch');
    await c.simulateTransaction(card.cardId, 'Coffee', 4_500_000n);
    await c.freeze(card.cardId);
    await c.simulateTransaction(card.cardId, 'Books', 12_000_000n);
    const txs = await c.listTransactions(card.cardId);
    expect(txs.map((t) => t.status)).toEqual(['declined', 'authorized']);
  });
});

describe('Other mocks', () => {
  it('off-ramp quote uses fees.ts and expires', async () => {
    const q = await new MockOffRamp().getQuote(100_000_000n, 'GB', 'GBP');
    expect(q.feeUsdc).toBe(1_000_000n);
    expect(q.receiveAmount).toBeGreaterThan(70);
    expect(q.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });
  it('buy-back returns whole tokens and fake hashes', async () => {
    const b = new MockBuyback();
    const r = await b.buy(100_000_000n);
    expect(r.tokensBought).toBe(8000n);
    expect((await b.burn(r.tokensBought)).txHash).toMatch(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/);
  });
  it('OTP mock masks the phone and only reveals the code in paper mode', async () => {
    const lines: string[] = [];
    await new MockOtpSender((l) => lines.push(l), true).send('+2348012345678', '123456');
    await new MockOtpSender((l) => lines.push(l), false).send('+2348012345678', '654321');
    expect(lines[0]).toContain('123456');
    expect(lines[0]).not.toContain('2348012');
    expect(lines[1]).not.toContain('654321');
  });
});
