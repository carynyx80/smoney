import { CHAINS, getChain, usdtToUsdc, type NetworkId, type TokenId } from '@okxmoney/shared';
import type { ChainWatcher, GasStation, ObservedDeposit, SwapProvider } from '../types';
import { base58Decode, envStr, httpJson, requireEnv, scaleDecimals, type EnvBag } from '../util';
import {
  depositAccount, erc20Balance, erc20TransferGasCost, hasMasterSeed, hotWallet, publicClient, sendErc20, sendNative, sweepDestination, toRawUnits,
} from './wallet';

/** keccak256("Transfer(address,address,uint256)") */
export const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

interface TokenContract { address: string; decimals: number }

/**
 * Known stablecoin contracts. Hyperliquid (HyperEVM) addresses must be supplied via env
 * (`TOKEN_ADDRESS_HYPERLIQUID_USDC`, `TOKEN_ADDRESS_HYPERLIQUID_USDT`, ...) and optional
 * `TOKEN_DECIMALS_<NETWORK>_<TOKEN>` (default 6). Env always overrides this table.
 */
export const KNOWN_TOKENS: Partial<Record<NetworkId, Partial<Record<TokenId, TokenContract>>>> = {
  // Native Circle USDC (not the bridged USDC.e 0xA8CE… or legacy 0x74b7…) and USDT0, the only USDT OKX still supports there.
  xlayer: { USDC: { address: '0xB6CEceAB302E2E4948951eE7843FC24E92933061', decimals: 6 }, USDT: { address: '0x779Ded0c9e1022225f8E0630b35a9b54bE713736', decimals: 6 } },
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

/**
 * eth_getLogs limits: blocks per request, and requests per token in one poll. X Layer makes a block about every second and
 * its public RPC only accepts small ranges, so it reads several small windows per poll. LOG_RANGE_<NETWORK> overrides the size.
 */
const LOG_WINDOWS: Partial<Record<NetworkId, { range: number; perPoll: number }>> = { xlayer: { range: 100, perPoll: 10 } };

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
 * Shared by xlayer, ethereum, base, bnb and hyperliquid (HyperEVM). Cursor = last scanned block.
 * Amounts are normalised to 6-decimal micro units. Sweeps are signed with the deposit address key
 * derived from HD_MASTER_SEED (see wallet.ts).
 */
export class EvmChainWatcher implements ChainWatcher {
  readonly mode = 'live' as const;
  readonly name: string;
  private readonly maxRange: number;
  private readonly windows: number;
  constructor(readonly network: NetworkId, private readonly env: EnvBag, opts: { maxRange?: number } = {}) {
    this.name = `chain-${network}`;
    const envRange = Number(envStr(env, `LOG_RANGE_${network.toUpperCase()}`));
    this.maxRange = opts.maxRange ?? (Number.isInteger(envRange) && envRange > 0 ? envRange : LOG_WINDOWS[network]?.range ?? 2000);
    this.windows = LOG_WINDOWS[network]?.perPoll ?? 1;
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
    const end = Math.min(head, start + this.maxRange * this.windows - 1);
    const out: ObservedDeposit[] = [];
    for (const { token, c } of this.tokens()) {
      for (let i = 0; i < addresses.length; i += 100) {
        const chunk = addresses.slice(i, i + 100).map(pad32);
        const logs: { transactionHash: string; blockNumber: string; logIndex: string; data: string; topics: string[] }[] = [];
        for (let from = start; from <= end; from += this.maxRange) {
          const to = Math.min(end, from + this.maxRange - 1);
          logs.push(...await rpc.call<typeof logs>('eth_getLogs', [{
            fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, address: c.address, topics: [ERC20_TRANSFER_TOPIC, null, chunk],
          }]));
        }
        for (const l of logs) {
          const block = Number(BigInt(l.blockNumber));
          out.push({
            network: this.network, token, address: topicToAddr(l.topics[2]!), txHash: l.transactionHash,
            amount: scaleDecimals(BigInt(l.data), c.decimals, 6), confirmations: head - block + 1, blockNumber: block,
            from: topicToAddr(l.topics[1]!), logIndex: Number(BigInt(l.logIndex)),
          });
        }
      }
    }
    return { deposits: out, cursor: String(end) };
  }

  async transfersInTx(txHash: string, to: string): Promise<ObservedDeposit[]> {
    const rpc = this.rpc();
    const [receipt, head] = await Promise.all([
      rpc.call<{ blockNumber: string; status: string; logs: { address: string; data: string; topics: string[]; logIndex: string }[] } | null>('eth_getTransactionReceipt', [txHash]),
      rpc.call<string>('eth_blockNumber', []),
    ]);
    if (!receipt || receipt.status !== '0x1') return [];
    const block = Number(BigInt(receipt.blockNumber));
    const want = to.toLowerCase();
    const out: ObservedDeposit[] = [];
    for (const l of receipt.logs) {
      if (l.topics[0] !== ERC20_TRANSFER_TOPIC || l.topics.length < 3) continue;
      const match = this.tokens().find((t) => t.c.address.toLowerCase() === l.address.toLowerCase());
      if (!match || topicToAddr(l.topics[2]!).toLowerCase() !== want) continue;
      out.push({
        network: this.network, token: match.token, address: topicToAddr(l.topics[2]!), txHash,
        amount: scaleDecimals(BigInt(l.data), match.c.decimals, 6), confirmations: Number(BigInt(head)) - block + 1, blockNumber: block,
        from: topicToAddr(l.topics[1]!), logIndex: Number(BigInt(l.logIndex)),
      });
    }
    return out;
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

  /**
   * Move `amount` (micro units) of `token` from a user deposit address to the sweep destination.
   * The deposit key is re-derived from its index and checked against the stored address first.
   * If the address already holds less (an earlier attempt went through), whatever is left is sent;
   * if it holds nothing the sweep is reported done.
   */
  async sweep(fromAddress: string, token: TokenId, amount: bigint, opts: { derivationIndex?: number } = {}): Promise<{ txHash: string }> {
    const c = tokenContract(this.env, this.network, token);
    if (!c) throw new Error(`${token} is not configured on ${this.network}`);
    if (opts.derivationIndex == null) throw new Error('sweep needs the deposit address derivation index');
    const acct = depositAccount(this.env, opts.derivationIndex);
    if (acct.address.toLowerCase() !== fromAddress.toLowerCase()) throw new Error(`deposit address ${fromAddress} does not match derivation index ${opts.derivationIndex}`);
    const dest = sweepDestination(this.env, this.network);
    const want = toRawUnits(amount, c.decimals);
    const have = await erc20Balance(this.env, this.network, c, acct.address);
    const send = have < want ? have : want;
    if (send === 0n) return { txHash: 'empty' };
    return sendErc20(this.env, this.network, acct, c, dest, send);
  }

  /** Company stablecoin holdings on this network: hot wallet + COMPANY_WALLET_<NETWORK> (if different). Micro units. */
  async getCompanyBalance(token: TokenId): Promise<bigint> {
    const c = tokenContract(this.env, this.network, token);
    if (!c) return 0n;
    const owners = new Set<string>();
    if (hasMasterSeed(this.env) || envStr(this.env, 'HOT_WALLET_PRIVATE_KEY')) owners.add(hotWallet(this.env).address.toLowerCase());
    const cold = envStr(this.env, `COMPANY_WALLET_${this.network.toUpperCase()}`);
    if (cold) owners.add(cold.toLowerCase());
    if (!owners.size) requireEnv(this.env, `${this.network} company balance`, ['HD_MASTER_SEED or COMPANY_WALLET_' + this.network.toUpperCase()]);
    let sum = 0n;
    for (const o of owners) sum += await erc20Balance(this.env, this.network, c, o);
    return scaleDecimals(sum, c.decimals, 6);
  }
}

/** Live gas station: tops a deposit address up with native coin from the hot wallet before a sweep. */
export class EvmGasStation implements GasStation {
  readonly name = 'evm-gas';
  readonly mode = 'live' as const;
  constructor(private readonly env: EnvBag) {}
  async topUp(network: NetworkId, address: string, token: TokenId = 'USDC', amount = 1n): Promise<{ txHash: string | null }> {
    const c = tokenContract(this.env, network, token);
    if (!c) throw new Error(`${token} is not configured on ${network}`);
    const need = await erc20TransferGasCost(this.env, network, c, address, sweepDestination(this.env, network), toRawUnits(amount, c.decimals));
    const pc = await publicClient(this.env, network);
    const have = await pc.getBalance({ address: address as `0x${string}` });
    if (have >= need) return { txHash: null };
    return sendNative(this.env, network, hotWallet(this.env), address, need * 2n - have);
  }
}

/**
 * Live USDT handling: USDT is kept as USDT in the treasury and the user is credited USDC 1:1 minus the
 * 0.1% spread (fees.ts). No on-chain swap happens, so there is no tx hash.
 */
export class TreasurySwapProvider implements SwapProvider {
  readonly name = 'treasury-swap';
  readonly mode = 'live' as const;
  async swapUsdtToUsdc(amount: bigint, _network: NetworkId): Promise<{ usdcOut: bigint; txHash: string }> {
    return { usdcOut: usdtToUsdc(amount), txHash: 'treasury' };
  }
}

/** Tokens with a configured contract on `network` (mainnet). */
export function liveTokens(env: EnvBag, network: NetworkId): TokenId[] {
  const chain = getChain(network);
  if (!chain) return [];
  // Solana: the SPL mints are built in (SOLANA_MINTS, overridable with SOLANA_MINT_<TOKEN>).
  if (chain.kind === 'solana') return chain.tokens;
  return chain.tokens.filter((t) => tokenContract(env, network, t));
}

/**
 * Networks offered on mainnet: EVM networks and Solana (direct deposits only) with an RPC URL and at least one stablecoin contract.
 * LIVE_NETWORKS (comma list, e.g. "ethereum,base") narrows it further.
 */
/** Company wallet for a network (where direct deposits are sent), or null. */
export function companyWallet(env: EnvBag, network: NetworkId): string | null {
  const v = envStr(env, `COMPANY_WALLET_${network.toUpperCase()}`);
  if (!v) return null;
  if (getChain(network)?.kind === 'solana') {
    try { return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v) && base58Decode(v).length === 32 ? v : null; } catch { return null; }
  }
  return /^0x[0-9a-fA-F]{40}$/.test(v) ? v : null;
}

export function liveNetworks(env: EnvBag): NetworkId[] {
  const only = envStr(env, 'LIVE_NETWORKS')?.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return CHAINS.filter((c) => (c.kind === 'evm' || c.kind === 'solana') && envStr(env, c.rpcEnv) && liveTokens(env, c.id).length > 0 && (!only || only.includes(c.id))).map((c) => c.id);
}

/** balanceOf(address) selector 0x70a08231 */
export async function erc20BalanceOf(rpc: JsonRpc, token: string, owner: string): Promise<bigint> {
  const data = `0x70a08231${owner.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
  const res = await rpc.call<string>('eth_call', [{ to: token, data }, 'latest']);
  return res && res !== '0x' ? BigInt(res) : 0n;
}
/** decimals() selector 0x313ce567 */
export async function erc20Decimals(rpc: JsonRpc, token: string): Promise<number> {
  const res = await rpc.call<string>('eth_call', [{ to: token, data: '0x313ce567' }, 'latest']);
  if (!res || res === '0x') throw new Error(`${token} is not an ERC-20 token`);
  return Number(BigInt(res));
}
/** totalSupply() selector 0x18160ddd */
export async function erc20TotalSupply(rpc: JsonRpc, token: string): Promise<bigint> {
  const res = await rpc.call<string>('eth_call', [{ to: token, data: '0x18160ddd' }, 'latest']);
  return res && res !== '0x' ? BigInt(res) : 0n;
}
