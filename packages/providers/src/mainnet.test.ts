import { describe, expect, it } from 'vitest';
import { computeFeatures } from './index';
import { depositAccount, hotWallet, looksLikeMnemonic, toRawUnits } from './chains/wallet';
import { msgpackEncode } from './token/msgpack';
import { hlNumber, hlPrice, l1ActionHash } from './token/index';

// The well-known public development mnemonic (never holds real funds).
const DEV = 'test test test test test test test test test test test junk';
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('HD wallet', () => {
  it('derives standard deposit addresses from a mnemonic', () => {
    const env = { HD_MASTER_SEED: DEV };
    expect(looksLikeMnemonic(DEV)).toBe(true);
    expect(depositAccount(env, 0).address).toBe('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
    expect(depositAccount(env, 1).address).toBe('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
  });

  it('keeps the hot wallet apart from every deposit address', () => {
    const env = { HD_MASTER_SEED: DEV };
    const hot = hotWallet(env).address;
    for (let i = 0; i < 20; i++) expect(depositAccount(env, i).address).not.toBe(hot);
  });

  it('rejects bad derivation indexes', () => {
    expect(() => depositAccount({ HD_MASTER_SEED: DEV }, -1)).toThrow();
    expect(() => depositAccount({ HD_MASTER_SEED: DEV }, 1.5)).toThrow();
  });

  it('converts 6-decimal micro amounts to token units', () => {
    expect(toRawUnits(1_500_000n, 6)).toBe(1_500_000n);
    expect(toRawUnits(1_500_000n, 18)).toBe(1_500_000_000_000_000_000n);
  });
});

describe('msgpack (Hyperliquid action encoding)', () => {
  it('matches the reference encoding', () => {
    expect(hex(msgpackEncode({ a: 1 }))).toBe('81a16101');
    expect(hex(msgpackEncode([true, false, null]))).toBe('93c3c2c0');
    expect(hex(msgpackEncode(-1))).toBe('ff');
    expect(hex(msgpackEncode(200))).toBe('ccc8');
    expect(hex(msgpackEncode(70000))).toBe('ce00011170');
    expect(hex(msgpackEncode('x'.repeat(40)))).toBe(`d928${'78'.repeat(40)}`);
  });

  it('keeps key order (the signature depends on it)', () => {
    expect(hex(msgpackEncode({ b: 1, a: 2 }))).toBe('82a16201a16102');
  });

  it('hashes an action with its nonce deterministically', () => {
    const action = { type: 'order', orders: [{ a: 10000, b: true, p: '1', s: '1', r: false, t: { limit: { tif: 'Ioc' } } }], grouping: 'na' };
    expect(l1ActionHash(action, 1)).toBe(l1ActionHash(action, 1));
    expect(l1ActionHash(action, 1)).not.toBe(l1ActionHash(action, 2));
  });
});

describe('Hyperliquid number formatting', () => {
  it('strips trailing zeros', () => {
    expect(hlNumber(1.1)).toBe('1.1');
    expect(hlNumber(2)).toBe('2');
    expect(hlNumber(0)).toBe('0');
    expect(hlNumber(0.0000123)).toBe('0.0000123');
  });

  it('limits price to 5 significant figures and 8 - szDecimals places', () => {
    expect(hlPrice(1234.5678, 0)).toBe('1234.6');
    expect(hlPrice(0.0123456789, 2)).toBe('0.012346');
  });
});

describe('mainnet features', () => {
  it('paper mode switches everything on', () => {
    const f = computeFeatures({}, true);
    expect(f.betaLogin).toBe(true);
    expect(f.demoLogin).toBe(false);
    expect(computeFeatures({ ALLOW_DEMO_LOGIN: 'true' }, true).demoLogin).toBe(true);
    expect(f.networks.length).toBeGreaterThan(0);
  });

  it('turns features on only when their keys are set', () => {
    const f = computeFeatures({ X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'secret', STRIPE_SECRET_KEY: 'sk' }, false);
    expect(f.signIn).toEqual(['x']);
    expect(f.onramp).toBe(true);
    expect(f.deposits).toBe(false);
    expect(f.demoLogin).toBe(false);
    expect(f.buyback).toBe(false);
  });

  it('direct mode: company wallet + RPC + token, no seed needed', () => {
    const base = { RPC_ELYSIUM: 'https://rpc.example', TOKEN_ADDRESS_ELYSIUM_USDC: '0x0000000000000000000000000000000000000001' };
    expect(computeFeatures(base, false).deposits).toBe(false);
    const f = computeFeatures({ ...base, COMPANY_WALLET_ELYSIUM: '0x71f3b571ae92f76086c09051626ec5dc9db9e6dc' }, false);
    expect(f.depositMode).toBe('direct');
    expect(f.networks).toEqual(['elysium']);
    expect(f.deposits).toBe(true);
    expect(f.withdrawals).toBe(false);
    expect(computeFeatures({ ...base, COMPANY_WALLET_ELYSIUM: '0x71f3b571ae92f76086c09051626ec5dc9db9e6dc', HOT_WALLET_PRIVATE_KEY: '0x' + '11'.repeat(32) }, false).withdrawals).toBe(true);
  });

  it('needs RPC and token contracts before a network goes live', () => {
    expect(computeFeatures({ HD_MASTER_SEED: DEV }, false).networks).toEqual([]);
    const f = computeFeatures({ HD_MASTER_SEED: DEV, RPC_ELYSIUM: 'https://rpc.example', TOKEN_ADDRESS_ELYSIUM_USDC: '0x0000000000000000000000000000000000000001' }, false);
    expect(f.networks).toEqual(['elysium']);
    expect(f.depositMode).toBe('hd');
    expect(f.tokens.elysium).toEqual(['USDC']);
    expect(f.deposits).toBe(true);
    expect(f.withdrawals).toBe(true);
  });
});

describe('mock watcher direct deposits', () => {
  it('finds transfers to the company wallet in one transaction, with the sender', async () => {
    const { MockChainWatcher } = await import('./chains/mock');
    const w = new MockChainWatcher('elysium');
    const d = w.injectDeposit({ address: '0xCompany', amount: 5_000_000n, from: '0xSender' });
    const found = await w.transfersInTx(d.txHash, '0xcompany');
    expect(found).toHaveLength(1);
    expect(found[0]!.from).toBe('0xSender');
    expect(await w.transfersInTx(d.txHash, '0xother')).toHaveLength(0);
  });
});
