import { createPublicKey, verify as edVerify } from 'node:crypto';
import type { TokenId } from '@smoney/shared';
import type { ChainWatcher, ObservedDeposit } from '../types';
import { base58Decode, envStr, requireEnv, type EnvBag } from '../util';
import { JsonRpc } from './evm';

export const SOLANA_MINTS: Record<TokenId, string> = {
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
};

/**
 * Solana SPL deposit watcher (stub). Real shape:
 *   getSignaturesForAddress(<user token account>, { until: cursorSig }) -> signatures
 *   getTransaction(sig, { maxSupportedTransactionVersion: 0 }) -> compare pre/postTokenBalances for the mint
 * Commitment `finalized` replaces confirmation counting (32 slots). Sweeps need an Ed25519 signer.
 * Implemented: confirmations via getSignatureStatuses. Not implemented: poll/sweep (throw).
 */
export class SolanaChainWatcher implements ChainWatcher {
  readonly mode = 'live' as const;
  readonly name = 'chain-solana';
  readonly network = 'solana' as const;
  constructor(private readonly env: EnvBag) {}

  private rpc() {
    return new JsonRpc(requireEnv(this.env, 'Solana watcher', ['RPC_SOLANA']).RPC_SOLANA, 'Solana');
  }
  mint(token: TokenId): string {
    return envStr(this.env, `SOLANA_MINT_${token}`) ?? SOLANA_MINTS[token];
  }

  async poll(_addresses: string[], _cursor: string | null): Promise<{ deposits: ObservedDeposit[]; cursor: string }> {
    this.rpc();
    throw new Error('Solana deposit polling is not implemented yet (see SolanaChainWatcher docs). Use PAPER_MODE=true.');
  }

  async getConfirmations(txHash: string): Promise<number> {
    const res = await this.rpc().call<{ value: ({ confirmations: number | null; confirmationStatus: string } | null)[] }>('getSignatureStatuses', [[txHash], { searchTransactionHistory: true }]);
    const s = res.value[0];
    if (!s) return 0;
    return s.confirmationStatus === 'finalized' ? 32 : s.confirmations ?? 0;
  }

  async sweep(): Promise<{ txHash: string }> {
    throw new Error('Solana sweep needs an Ed25519 signer derived from HD_MASTER_SEED/KMS. Not wired in this build.');
  }

  /** getTokenAccountsByOwner(COMPANY_WALLET_SOLANA, { mint }) summed. */
  async getCompanyBalance(token: TokenId): Promise<bigint> {
    const { COMPANY_WALLET_SOLANA } = requireEnv(this.env, 'Solana company balance', ['COMPANY_WALLET_SOLANA']);
    const res = await this.rpc().call<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] }>(
      'getTokenAccountsByOwner', [COMPANY_WALLET_SOLANA, { mint: this.mint(token) }, { encoding: 'jsonParsed' }],
    );
    return res.value.reduce((s, a) => s + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
  }
}

// ---------------------------------------------------------------- addresses + signatures

/** A Solana address: base58 that decodes to exactly 32 bytes. */
export function isSolanaAddress(s: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  try { return base58Decode(s).length === 32; } catch { return false; }
}

/** Decode a 64-byte ed25519 signature given as base58, base64 or hex (wallets differ). */
export function decodeSolanaSignature(sig: string): Buffer | null {
  const t = sig.trim();
  const tries: (() => Buffer)[] = [
    () => base58Decode(t),
    () => Buffer.from(t.replace(/^0x/, ''), 'hex'),
    () => Buffer.from(t, 'base64'),
  ];
  for (const f of tries) {
    try { const b = f(); if (b.length === 64) return b; } catch { /* next */ }
  }
  return null;
}

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** True when `signature` is the wallet's ed25519 signature of the UTF-8 message (Phantom/Solflare signMessage). */
export function verifySolanaSignature(address: string, message: string, signature: string): boolean {
  if (!isSolanaAddress(address)) return false;
  const sig = decodeSolanaSignature(signature);
  if (!sig) return false;
  try {
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, base58Decode(address)]), format: 'der', type: 'spki' });
    return edVerify(null, Buffer.from(message, 'utf8'), key, sig);
  } catch { return false; }
}

/** Sum of a wallet's balance of one SPL mint, in whole-token decimal string (read-only). */
export async function splBalanceOf(rpcUrl: string, owner: string, mint: string): Promise<{ amount: bigint; decimals: number }> {
  const res = await new JsonRpc(rpcUrl, 'Solana').call<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string; decimals: number } } } } } }[] }>(
    'getTokenAccountsByOwner', [owner, { mint }, { encoding: 'jsonParsed', commitment: 'finalized' }],
  );
  let amount = 0n, decimals = 6;
  for (const a of res.value ?? []) { const ta = a.account.data.parsed.info.tokenAmount; amount += BigInt(ta.amount); decimals = ta.decimals; }
  return { amount, decimals };
}
