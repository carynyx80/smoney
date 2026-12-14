import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  associatedTokenAddress, blockhashOf, buildSplTransfer, compactU16, isOnCurve, keypairFromSecret, parseSolanaSignature, signTransaction, splTransfersIn,
  verifySolanaSignature, computeFeatures, type ParsedTx,
} from './index';
import { base58Decode, base58Encode } from './util';

// Real mainnet USDC token accounts (account, owner, mint) taken from finalized transactions.
const REAL_ATAS = [
  [
    "4iWr1Pc2cjnPxTUwbfSUZRGX9ffMAZwqpWyorfca2faN",
    "BNrYNyQZhdGRs8Rvi98WGTjhxab2wFTdGtVjW72RGyh4",
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
  ],
  [
    "EvECKFSt8hGkPGcAsNtw1aMASNETwAL1p5faUVXZ2rA1",
    "6qg6zQcVSPKHwiJ8WdYqvqtHoi7wVfNKfeffWbVdb6kD",
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
  ],
  [
    "6UchqYSKNuBPwGfEuciGneAo35QsRDnYNXhzq6SLj8CM",
    "FCQaymDTLtNQzjTuoDgWsSKPP99jCAnxZj9UpCcSkcZ8",
    "6MYABnkKB3eoWfmFmG5yHJG43Wa6jF6N7abNzM8RXfyh"
  ],
  [
    "Eheygusi29iLSQq3Z1kxQrG49WbCYteDUuR3f6MUZ6QG",
    "FCQaymDTLtNQzjTuoDgWsSKPP99jCAnxZj9UpCcSkcZ8",
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
  ],
  [
    "7FUSVRGpRKPLyNm9PhenDuzGxm5jGB8winxUrREpkzqv",
    "6qRKSej5HTH5PLBi2cEwz8q6kSJu725RKiFnPWaQ4Vha",
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
  ],
  [
    "Ed58mNWyzAR2kjxmd3GK2xkpHMfxZCxGADWZv7WE4PjV",
    "6qngPcrVHe1eFRzumzGK3GKpUFu4jADf6BKHQYsWRwPU",
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
  ]
];

// A real finalized mainnet USDC transfer (getTransaction, jsonParsed), trimmed to what the parser reads.
const REAL_TX = {"slot": 481540941, "meta": {"err": null, "innerInstructions": []}, "transaction": {"signatures": ["2kZTrKynHwxRpJKhfU8AXiHnzkqVhQWsDd6ZM2A2W7R11QaJpwHVC1ghxchPZYeVHNPwWojdVEJscL7B79mw6zZN"], "message": {"instructions": [{"accounts": [], "data": "GZk52X", "programId": "ComputeBudget111111111111111111111111111111", "stackHeight": 1}, {"accounts": [], "data": "3GAG5eogvTjV", "programId": "ComputeBudget111111111111111111111111111111", "stackHeight": 1}, {"parsed": {"info": {"account": "EvECKFSt8hGkPGcAsNtw1aMASNETwAL1p5faUVXZ2rA1", "mint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "source": "BNrYNyQZhdGRs8Rvi98WGTjhxab2wFTdGtVjW72RGyh4", "systemProgram": "11111111111111111111111111111111", "tokenProgram": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "wallet": "6qg6zQcVSPKHwiJ8WdYqvqtHoi7wVfNKfeffWbVdb6kD"}, "type": "createIdempotent"}, "program": "spl-associated-token-account", "programId": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "stackHeight": 1}, {"parsed": {"info": {"authority": "BNrYNyQZhdGRs8Rvi98WGTjhxab2wFTdGtVjW72RGyh4", "destination": "EvECKFSt8hGkPGcAsNtw1aMASNETwAL1p5faUVXZ2rA1", "mint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "source": "4iWr1Pc2cjnPxTUwbfSUZRGX9ffMAZwqpWyorfca2faN", "tokenAmount": {"amount": "31591334", "decimals": 6, "uiAmount": 31.591334, "uiAmountString": "31.591334"}}, "type": "transferChecked"}, "program": "spl-token", "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "stackHeight": 1}]}}} as unknown as ParsedTx;

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function freshKeypair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = (privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer).subarray(16);
  const pub = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(12);
  return { seed, pub };
}

describe('solana: addresses', () => {
  it('derives associated token accounts that match mainnet', () => {
    for (const [account, owner, mint] of REAL_ATAS) expect(associatedTokenAddress(owner!, mint!)).toBe(account);
  });
  it('wallet keys are on the curve, token accounts (PDAs) are not', () => {
    for (const [account, owner] of REAL_ATAS) {
      expect(isOnCurve(base58Decode(owner!))).toBe(true);
      expect(isOnCurve(base58Decode(account!))).toBe(false);
    }
  });
});

describe('solana: keypairs and transactions', () => {
  it('reads base58 and JSON-array secrets and signs verifiably', () => {
    const { seed, pub } = freshKeypair();
    const a = keypairFromSecret(base58Encode(Buffer.concat([seed, pub])));
    const b = keypairFromSecret(JSON.stringify([...seed, ...pub]));
    expect(a.address).toBe(base58Encode(pub));
    expect(b.address).toBe(a.address);
    const sig = a.sign(Buffer.from('hello', 'utf8'));
    expect(verifySolanaSignature(a.address, 'hello', base58Encode(sig))).toBe(true);
  });
  it('rejects a secret whose public half does not match', () => {
    const x = freshKeypair(), y = freshKeypair();
    expect(() => keypairFromSecret(base58Encode(Buffer.concat([x.seed, y.pub])))).toThrow(/does not match/);
  });
  it('encodes compact-u16 lengths', () => {
    expect([...compactU16(0)]).toEqual([0]);
    expect([...compactU16(127)]).toEqual([0x7f]);
    expect([...compactU16(128)]).toEqual([0x80, 0x01]);
    expect([...compactU16(16384)]).toEqual([0x80, 0x80, 0x01]);
  });
  it('compiles a USDC transfer: payer first, one signer, programs read-only', () => {
    const { seed, pub } = freshKeypair();
    const kp = keypairFromSecret(base58Encode(Buffer.concat([seed, pub])));
    const to = REAL_ATAS[0]![1]!;
    const blockhash = base58Encode(Buffer.alloc(32, 7));
    const { message, accounts, numSigners } = buildSplTransfer({ from: kp.address, to, mint: USDC, amount: 1_500_000n, decimals: 6, recentBlockhash: blockhash });
    expect(accounts[0]).toBe(kp.address);
    expect(numSigners).toBe(1);
    expect([...message.subarray(0, 3)]).toEqual([1, 0, 6]); // 1 signer; owner, mint, system, token, ATA and compute-budget programs read-only
    expect(accounts).toContain(associatedTokenAddress(kp.address, USDC));
    expect(accounts).toContain(associatedTokenAddress(to, USDC));
    const { signature, serialized } = signTransaction(message, kp);
    expect(base58Decode(signature)).toHaveLength(64);
    expect(blockhashOf(serialized)).toBe(blockhash);
  });
});

describe('solana: deposits', () => {
  it('finds the USDC transfer, its sender and amount in a real transaction', () => {
    const t = splTransfersIn(REAL_TX);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ mint: USDC, decimals: 6, index: 0 });
    expect(t[0]).toMatchObject({ source: '4iWr1Pc2cjnPxTUwbfSUZRGX9ffMAZwqpWyorfca2faN', destination: 'EvECKFSt8hGkPGcAsNtw1aMASNETwAL1p5faUVXZ2rA1', authority: 'BNrYNyQZhdGRs8Rvi98WGTjhxab2wFTdGtVjW72RGyh4' });
    expect(t[0]!.amount).toBe(31_591_334n);
    // The sender's wallet is the authority; the source is that wallet's USDC account.
    expect(associatedTokenAddress(t[0]!.authority, USDC)).toBe(t[0]!.source);
  });
  it('ignores failed transactions', () => {
    expect(splTransfersIn({ ...REAL_TX, meta: { ...REAL_TX.meta!, err: { InstructionError: [0, 'Custom'] } } })).toEqual([]);
  });
  it('pulls a signature out of a Solscan link and rejects 0x hashes', () => {
    const sig = REAL_TX.transaction.signatures[0]!;
    expect(parseSolanaSignature(`https://solscan.io/tx/${sig}?cluster=mainnet`)).toBe(sig);
    expect(parseSolanaSignature('0x' + 'ab'.repeat(32))).toBeNull();
  });
});

describe('solana: mainnet features', () => {
  const base = { RPC_SOLANA: 'https://rpc.example', COMPANY_WALLET_SOLANA: REAL_ATAS[0]![1]! };
  it('offers Solana deposits with a company wallet, withdrawals only with the Solana hot key', () => {
    const f = computeFeatures(base, false);
    expect(f.networks).toContain('solana');
    expect(f.depositMode).toBe('direct');
    expect(f.withdrawNetworks).not.toContain('solana');
    const { seed, pub } = freshKeypair();
    const g = computeFeatures({ ...base, SOLANA_HOT_WALLET_SECRET_KEY: base58Encode(Buffer.concat([seed, pub])) }, false);
    expect(g.withdrawNetworks).toContain('solana');
    expect(g.withdrawals).toBe(true);
  });
  it('does not offer Solana in HD (per-user address) mode', () => {
    expect(computeFeatures({ ...base, HD_MASTER_SEED: 'x'.repeat(64) }, false).networks).not.toContain('solana');
  });
  it('ignores a 0x address as the Solana company wallet', () => {
    expect(computeFeatures({ ...base, COMPANY_WALLET_SOLANA: '0x71f3b571ae92f76086c09051626ec5dc9db9e6dc' }, false).networks).not.toContain('solana');
  });
});
