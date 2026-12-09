import type { TokenId } from '@smoney/shared';
import type { ChainWatcher, ObservedDeposit } from '../types';
import { envStr, requireEnv, type EnvBag } from '../util';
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
