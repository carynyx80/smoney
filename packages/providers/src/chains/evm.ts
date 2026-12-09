import { getChain, type NetworkId, type TokenId } from '@smoney/shared';
import type { ChainWatcher, ObservedDeposit } from '../types';
import { envStr, httpJson, requireEnv, scaleDecimals, type EnvBag } from '../util';

/** keccak256("Transfer(address,address,uint256)") */
export const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

interface TokenContract { address: string; decimals: number }

/**
 * Known stablecoin contracts. Elysium and Hyperliquid (HyperEVM) addresses must be supplied via env
 * (`TOKEN_ADDRESS_ELYSIUM_USDC`, `TOKEN_ADDRESS_HYPERLIQUID_USDT`, ...) and optional
 * `TOKEN_DECIMALS_<NETWORK>_<TOKEN>` (default 6). Env always overrides this table.
 */
export const KNOWN_TOKENS: Partial<Record<NetworkId, Partial<Record<TokenId, TokenContract>>>> = {
  ethereum: { USDC: { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 }, USDT: { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 } },
  base: { USDC: { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 } },
  bnb: { USDC: { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 }, USDT: { address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 } },
};

export function tokenContract(env: EnvBag, network: NetworkId, token: TokenId): TokenContract | null {
  const key = `${network.toUpperCase()}_${token}`;
  const addr = envStr(env, `TOKEN_ADDRESS_${key}`);
  const dec = envStr(env, `TOKEN_DECIMALS_${key}`);
  const known = KNOWN_TOKENS[network]?.[token];
  if (addr) return { address: addr, decimals: dec ? Number(dec) : known?.decimals ?? 6 };
  return known ?? null;
}

const pad32 = (addr: string) => `0x${addr.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
const topicToAddr = (topic: string) => `0x${topic.slice(-40)}`;

/** Minimal JSON-RPC client. */
export class JsonRpc {
  private id = 0;
  constructor(private readonly url: string, private readonly label: string) {}
  async call<T>(method: string, params: unknown[]): Promise<T> {
    this.id += 1;
    const res = await httpJson<{ result?: T; error?: { code: number; message: string } }>(this.label, this.url, { body: { jsonrpc: '2.0', id: this.id, method, params } });
    if (res.error) throw new Error(`${this.label} RPC ${method}: ${res.error.message}`);
    return res.result as T;
  }
}

/**
 * ERC-20 deposit watcher over JSON-RPC (`eth_getLogs` for Transfer events to watched addresses).
 * Shared by elysium, hyperliquid (HyperEVM), ethereum, base and bnb. Cursor = last scanned block.
 * Amounts are normalised to 6-decimal micro units. Sweeps need a signer (HD/KMS) and are not
 * implemented here: `sweep()` throws until a signer is wired in (see DepositAddressProvider docs).
 */
export class EvmChainWatcher implements ChainWatcher {
  readonly mode = 'live' as const;
  readonly name: string;
  private readonly maxRange: number;
  constructor(readonly network: NetworkId, private readonly env: EnvBag, opts: { maxRange?: number } = {}) {
    this.name = `chain-${network}`;
    this.maxRange = opts.maxRange ?? 2000;
  }

  private rpc(): JsonRpc {
    const chain = getChain(this.network)!;
    const url = requireEnv(this.env, `${chain.name} watcher`, [chain.rpcEnv])[chain.rpcEnv];
    return new JsonRpc(url, chain.name);
  }

  private tokens(): { token: TokenId; c: TokenContract }[] {
    const chain = getChain(this.network)!;
    return chain.tokens.flatMap((token) => {
      const c = tokenContract(this.env, this.network, token);
      return c ? [{ token, c }] : [];
    });
  }

  async poll(addresses: string[], cursor: string | null): Promise<{ deposits: ObservedDeposit[]; cursor: string }> {
    const rpc = this.rpc();
    const head = Number(BigInt(await rpc.call<string>('eth_blockNumber', [])));
    const start = cursor ? Number(cursor) + 1 : Math.max(0, head - 1000);
    if (start > head || !addresses.length) return { deposits: [], cursor: String(Math.max(head, start - 1)) };
    const end = Math.min(head, start + this.maxRange - 1);
    const out: ObservedDeposit[] = [];
    for (const { token, c } of this.tokens()) {
      for (let i = 0; i < addresses.length; i += 100) {
        const chunk = addresses.slice(i, i + 100).map(pad32);
        const logs = await rpc.call<{ transactionHash: string; blockNumber: string; data: string; topics: string[] }[]>('eth_getLogs', [{
          fromBlock: `0x${start.toString(16)}`, toBlock: `0x${end.toString(16)}`, address: c.address, topics: [ERC20_TRANSFER_TOPIC, null, chunk],
        }]);
        for (const l of logs) {
          const block = Number(BigInt(l.blockNumber));
          out.push({
            network: this.network, token, address: topicToAddr(l.topics[2]!), txHash: l.transactionHash,
            amount: scaleDecimals(BigInt(l.data), c.decimals, 6), confirmations: head - block + 1, blockNumber: block,
          });
        }
      }
    }
    return { deposits: out, cursor: String(end) };
  }

  async getConfirmations(txHash: string): Promise<number> {
    const rpc = this.rpc();
    const [receipt, head] = await Promise.all([
      rpc.call<{ blockNumber: string; status: string } | null>('eth_getTransactionReceipt', [txHash]),
      rpc.call<string>('eth_blockNumber', []),
    ]);
    if (!receipt || receipt.status !== '0x1') return 0;
    return Number(BigInt(head)) - Number(BigInt(receipt.blockNumber)) + 1;
  }

  async sweep(_fromAddress: string, _token: TokenId, _amount: bigint): Promise<{ txHash: string }> {
    requireEnv(this.env, `${this.network} sweeper`, [`COMPANY_WALLET_${this.network.toUpperCase()}`]);
    throw new Error(`${this.network} sweep needs a transaction signer (HD_MASTER_SEED/KMS_KEY_REF + an EVM signing library). Not wired in this build.`);
  }

  /** eth_call balanceOf(COMPANY_WALLET_<NETWORK>) on the token contract. */
  async getCompanyBalance(token: TokenId): Promise<bigint> {
    const walletKey = `COMPANY_WALLET_${this.network.toUpperCase()}`;
    const wallet = requireEnv(this.env, `${this.network} company balance`, [walletKey])[walletKey];
    const c = tokenContract(this.env, this.network, token);
    if (!c) return 0n;
    return scaleDecimals(await erc20BalanceOf(this.rpc(), c.address, wallet), c.decimals, 6);
  }
}

/** balanceOf(address) selector 0x70a08231 */
export async function erc20BalanceOf(rpc: JsonRpc, token: string, owner: string): Promise<bigint> {
  const data = `0x70a08231${owner.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
  const res = await rpc.call<string>('eth_call', [{ to: token, data }, 'latest']);
  return res && res !== '0x' ? BigInt(res) : 0n;
}
/** totalSupply() selector 0x18160ddd */
export async function erc20TotalSupply(rpc: JsonRpc, token: string): Promise<bigint> {
  const res = await rpc.call<string>('eth_call', [{ to: token, data: '0x18160ddd' }, 'latest']);
  return res && res !== '0x' ? BigInt(res) : 0n;
}
