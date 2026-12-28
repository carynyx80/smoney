import { createPublicKey, verify as edVerify } from 'node:crypto';
import type { TokenId } from '@okxmoney/shared';
import type { ChainWatcher, ObservedDeposit } from '../types';
import { base58Decode, envStr, requireEnv, scaleDecimals, type EnvBag } from '../util';
import { associatedTokenAddress, splTransfersIn, type ParsedTx } from './solanaTx';
import { JsonRpc } from './evm';

export const SOLANA_MINTS: Record<TokenId, string> = {
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
};

/**
 * Solana SPL deposit watcher (direct mode: everyone sends to the company wallet).
 *   poll: getSignaturesForAddress(<company token account per mint>, { until: cursor }) at `finalized`,
 *         then getTransaction(jsonParsed) and keep SPL transfers into that token account.
 *   The sender (`from`) is the transfer authority: the wallet that signed, which users link.
 * `finalized` replaces confirmation counting, so detected deposits report 32 confirmations.
 * Per-user (HD) Solana deposit addresses and sweeps are not supported.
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
  private tokens(): { token: TokenId; mint: string }[] {
    return (['USDC', 'USDT'] as TokenId[]).map((token) => ({ token, mint: this.mint(token) }));
  }

  /** Deposits into `addresses[0]`'s token accounts (the company wallet). Cursor: JSON { [token]: lastSignature }. */
  async poll(addresses: string[], cursor: string | null): Promise<{ deposits: ObservedDeposit[]; cursor: string }> {
    const owner = addresses[0];
    let state: Record<string, string> = {};
    try { state = cursor ? JSON.parse(cursor) as Record<string, string> : {}; } catch { state = {}; }
    if (!owner) return { deposits: [], cursor: JSON.stringify(state) };
    const rpc = this.rpc();
    const out: ObservedDeposit[] = [];
    for (const { token, mint } of this.tokens()) {
      const ata = associatedTokenAddress(owner, mint);
      const until = state[token];
      // Newest first. First run: only the latest 100 (nothing older can belong to a linked wallet).
      const sigs: { signature: string; err: unknown }[] = [];
      let before: string | undefined;
      for (let page = 0; page < 10; page++) {
        const batch = await rpc.call<{ signature: string; err: unknown }[]>('getSignaturesForAddress', [ata, { limit: until ? 1000 : 100, commitment: 'finalized', ...(until ? { until } : {}), ...(before ? { before } : {}) }]);
        sigs.push(...batch);
        if (!until || batch.length < 1000) break;
        before = batch[batch.length - 1]!.signature;
      }
      if (sigs.length) state[token] = sigs[0]!.signature;
      for (const s of sigs.reverse()) {
        if (s.err) continue;
        out.push(...await this.transfersTo(rpc, s.signature, owner, 'finalized'));
      }
    }
    return { deposits: out.filter((d) => this.tokens().some((t) => t.token === d.token)), cursor: JSON.stringify(state) };
  }

  /** Supported-token transfers into `to`'s token accounts in one transaction. */
  private async transfersTo(rpc: JsonRpc, signature: string, to: string, commitment: 'finalized' | 'confirmed'): Promise<ObservedDeposit[]> {
    const tx = await rpc.call<(ParsedTx & { slot: number }) | null>('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment }]);
    if (!tx) return [];
    const byAta = new Map(this.tokens().map((t) => [associatedTokenAddress(to, t.mint), t]));
    const out: ObservedDeposit[] = [];
    for (const t of splTransfersIn(tx)) {
      const hit = byAta.get(t.destination);
      if (!hit || (t.mint && t.mint !== hit.mint)) continue;
      out.push({
        network: 'solana', token: hit.token, address: to, txHash: signature,
        amount: t.decimals != null ? scaleDecimals(t.amount, t.decimals, 6) : t.amount,
        confirmations: commitment === 'finalized' ? 32 : 1, blockNumber: tx.slot, from: t.authority, logIndex: t.index,
      });
    }
    return out;
  }

  /** For "paste your transaction" claims. Finalized transfers report 32 confirmations; confirmed ones 1. */
  async transfersInTx(txHash: string, to: string): Promise<ObservedDeposit[]> {
    const rpc = this.rpc();
    const fin = await this.transfersTo(rpc, txHash, to, 'finalized');
    return fin.length ? fin : this.transfersTo(rpc, txHash, to, 'confirmed');
  }

  async getConfirmations(txHash: string): Promise<number> {
    const res = await this.rpc().call<{ value: ({ confirmations: number | null; confirmationStatus: string; err: unknown } | null)[] }>('getSignatureStatuses', [[txHash], { searchTransactionHistory: true }]);
    const s = res.value[0];
    if (!s || s.err) return 0;
    return s.confirmationStatus === 'finalized' ? 32 : s.confirmations ?? 0;
  }

  async sweep(): Promise<{ txHash: string }> {
    throw new Error('Solana deposits go straight to the company wallet (direct mode); there is nothing to sweep.');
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
