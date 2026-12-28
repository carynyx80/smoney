import { describe, expect, it } from 'vitest';
import { computeFeatures } from './index';
import { depositAccount, hotWallet, looksLikeMnemonic, toRawUnits } from './chains/wallet';
import { decodeSolanaSignature, isSolanaAddress, verifySolanaSignature } from './chains/solana';
import { base58Decode, base58Encode } from './util';
import { generateKeyPairSync, sign } from 'node:crypto';

// The well-known public development mnemonic (never holds real funds).
const DEV = 'test test test test test test test test test test test junk';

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

describe('Solana wallets', () => {
  const kp = generateKeyPairSync('ed25519');
  const raw = kp.publicKey.export({ format: 'der', type: 'spki' }).subarray(12);
  const address = base58Encode(raw);

  it('round-trips base58', () => {
    expect(base58Encode(base58Decode('11111111111111111111111111111111'))).toBe('11111111111111111111111111111111');
    expect(base58Decode(address).equals(Buffer.from(raw))).toBe(true);
  });

  it('recognises addresses', () => {
    expect(isSolanaAddress(address)).toBe(true);
    expect(isSolanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBe(true);
    expect(isSolanaAddress('0x71f3b571ae92f76086c09051626ec5dc9db9e6dc')).toBe(false);
    expect(isSolanaAddress('not-an-address')).toBe(false);
  });

  it('verifies a signMessage signature in base58, base64 or hex', () => {
    const msg = 'Okxmoney: link this wallet to my account\nNonce: abc';
    const sig = sign(null, Buffer.from(msg, 'utf8'), kp.privateKey);
    expect(verifySolanaSignature(address, msg, base58Encode(sig))).toBe(true);
    expect(verifySolanaSignature(address, msg, sig.toString('base64'))).toBe(true);
    expect(verifySolanaSignature(address, msg, sig.toString('hex'))).toBe(true);
    expect(verifySolanaSignature(address, msg + 'x', base58Encode(sig))).toBe(false);
    expect(decodeSolanaSignature('nope')).toBeNull();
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
    const base = { RPC_ETHEREUM: 'https://rpc.example', TOKEN_ADDRESS_ETHEREUM_USDC: '0x0000000000000000000000000000000000000001' };
    expect(computeFeatures(base, false).deposits).toBe(false);
    const f = computeFeatures({ ...base, COMPANY_WALLET_ETHEREUM: '0x71f3b571ae92f76086c09051626ec5dc9db9e6dc' }, false);
    expect(f.depositMode).toBe('direct');
    expect(f.networks).toEqual(['ethereum']);
    expect(f.deposits).toBe(true);
    expect(f.withdrawals).toBe(false);
    expect(computeFeatures({ ...base, COMPANY_WALLET_ETHEREUM: '0x71f3b571ae92f76086c09051626ec5dc9db9e6dc', HOT_WALLET_PRIVATE_KEY: '0x' + '11'.repeat(32) }, false).withdrawals).toBe(true);
  });

  it('needs RPC and token contracts before a network goes live', () => {
    expect(computeFeatures({ HD_MASTER_SEED: DEV }, false).networks).toEqual([]);
    const f = computeFeatures({ HD_MASTER_SEED: DEV, RPC_ETHEREUM: 'https://rpc.example', TOKEN_ADDRESS_ETHEREUM_USDC: '0x0000000000000000000000000000000000000001' }, false);
    expect(f.networks).toEqual(['ethereum']);
    expect(f.depositMode).toBe('hd');
    expect(f.tokens.ethereum).toContain('USDC');
    expect(f.deposits).toBe(true);
    expect(f.withdrawals).toBe(true);
  });
});

describe('mock watcher direct deposits', () => {
  it('finds transfers to the company wallet in one transaction, with the sender', async () => {
    const { MockChainWatcher } = await import('./chains/mock');
    const w = new MockChainWatcher('base');
    const d = w.injectDeposit({ address: '0xCompany', amount: 5_000_000n, from: '0xSender' });
    const found = await w.transfersInTx(d.txHash, '0xcompany');
    expect(found).toHaveLength(1);
    expect(found[0]!.from).toBe('0xSender');
    expect(await w.transfersInTx(d.txHash, '0xother')).toHaveLength(0);
  });
});
