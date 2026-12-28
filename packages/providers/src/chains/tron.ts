import type { TokenId } from '@okxmoney/shared';
import type { ChainWatcher, ObservedDeposit } from '../types';
import { envStr, httpJson, requireEnv, type EnvBag } from '../util';

export const TRON_CONTRACTS: Record<TokenId, string> = {
  USDT: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
  USDC: 'TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8',
};

/**
 * Tron TRC-20 deposit watcher over TronGrid (`RPC_TRON`, e.g. https://api.trongrid.io; set
 * TRONGRID_API_KEY for the `TRON-PRO-API-KEY` header).
 *   GET /v1/accounts/{address}/transactions/trc20?only_to=true&contract_address=..&min_timestamp=..
 * Cursor = last seen block timestamp (ms). Confirmations: TronGrid only returns confirmed txs
 * (19+ blocks), so they are reported as the configured requirement. Sweeps need a secp256k1 signer.
 */
export class TronChainWatcher implements ChainWatcher {
  readonly mode = 'live' as const;
  readonly name = 'chain-tron';
  readonly network = 'tron' as const;
  constructor(private readonly env: EnvBag) {}

  private base() { return requireEnv(this.env, 'Tron watcher', ['RPC_TRON']).RPC_TRON.replace(/\/$/, ''); }
  private headers(): Record<string, string> {
    const k = envStr(this.env, 'TRONGRID_API_KEY');
    return k ? { 'TRON-PRO-API-KEY': k } : {};
  }

  async poll(addresses: string[], cursor: string | null): Promise<{ deposits: ObservedDeposit[]; cursor: string }> {
    const base = this.base();
    const since = cursor ? Number(cursor) + 1 : Date.now() - 60 * 60_000;
    let maxTs = since - 1;
    const out: ObservedDeposit[] = [];
    for (const address of addresses) {
      for (const token of ['USDT', 'USDC'] as TokenId[]) {
        const q = new URLSearchParams({ only_to: 'true', only_confirmed: 'true', contract_address: TRON_CONTRACTS[token], min_timestamp: String(since), limit: '200', order_by: 'block_timestamp,asc' });
        const res = await httpJson<{ data: { transaction_id: string; block_timestamp: number; to: string; value: string; token_info: { decimals: number } }[] }>(
          'TronGrid', `${base}/v1/accounts/${address}/transactions/trc20?${q}`, { headers: this.headers() },
        );
        for (const t of res.data ?? []) {
          if (t.to !== address) continue;
          maxTs = Math.max(maxTs, t.block_timestamp);
          out.push({ network: 'tron', token, address, txHash: t.transaction_id, amount: BigInt(t.value), confirmations: 20, blockNumber: Math.floor(t.block_timestamp / 3000) });
        }
      }
    }
    return { deposits: out, cursor: String(maxTs) };
  }

  /** POST /wallet/gettransactioninfobyid + /wallet/getnowblock */
  async getConfirmations(txHash: string): Promise<number> {
    const base = this.base();
    const [info, now] = await Promise.all([
      httpJson<{ blockNumber?: number }>('TronGrid', `${base}/wallet/gettransactioninfobyid`, { body: { value: txHash }, headers: this.headers() }),
      httpJson<{ block_header: { raw_data: { number: number } } }>('TronGrid', `${base}/wallet/getnowblock`, { body: {}, headers: this.headers() }),
    ]);
    if (!info.blockNumber) return 0;
    return now.block_header.raw_data.number - info.blockNumber + 1;
  }

  async sweep(): Promise<{ txHash: string }> {
    throw new Error('Tron sweep needs a secp256k1 signer derived from HD_MASTER_SEED/KMS (plus TRX for energy). Not wired in this build.');
  }

  /** GET /v1/accounts/{COMPANY_WALLET_TRON} -> trc20 balances */
  async getCompanyBalance(token: TokenId): Promise<bigint> {
    const { COMPANY_WALLET_TRON } = requireEnv(this.env, 'Tron company balance', ['COMPANY_WALLET_TRON']);
    const res = await httpJson<{ data: { trc20?: Record<string, string>[] }[] }>('TronGrid', `${this.base()}/v1/accounts/${COMPANY_WALLET_TRON}`, { headers: this.headers() });
    const entry = res.data?.[0]?.trc20?.find((e) => e[TRON_CONTRACTS[token]] !== undefined);
    return entry ? BigInt(entry[TRON_CONTRACTS[token]]!) : 0n;
  }
}
