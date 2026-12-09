import { BURN_ADDRESS } from '@smoney/shared';
import type { BuybackProvider, TokenGateway } from '../types';
import { JsonRpc, erc20BalanceOf, erc20TotalSupply } from '../chains/evm';
import { mockTxHash } from '../chains/mock';
import { envStr, httpJson, requireEnv, type EnvBag } from '../util';
import { keccak256, parseSignature, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hotWallet, sendErc20, type LocalAccount } from '../chains/wallet';
import { msgpackEncode, type Packable } from './msgpack';

export * from './msgpack';

/** Token amounts at this layer are WHOLE tokens (bigint), matching StakePosition/BurnRecord. */
export const SMONEY_TOTAL_SUPPLY = 1_000_000_000n;

/**
 * Paper buy-back: deterministic price that drifts slightly up with each buy; fake tx hashes
 * (buy on Hyperliquid format, burn on Elysium format). Tracks total burned for the mock gateway.
 */
export class MockBuyback implements BuybackProvider {
  readonly name = 'mock-buyback';
  readonly mode = 'mock' as const;
  private buys = 0;
  burned = 0n;
  constructor(private readonly basePrice = 0.0125) {}

  price(): number {
    return Number((this.basePrice * (1 + this.buys * 0.002)).toFixed(6));
  }

  async buy(usdc: bigint): Promise<{ tokensBought: bigint; price: number; txHash: string }> {
    if (usdc <= 0n) throw new Error('usdc must be positive');
    const price = this.price();
    this.buys += 1;
    const tokensBought = BigInt(Math.floor(Number(usdc) / 1e6 / price));
    return { tokensBought, price, txHash: mockTxHash('hyperliquid', `buyback:${usdc}:${this.buys}`) };
  }

  async burn(tokens: bigint): Promise<{ txHash: string }> {
    if (tokens <= 0n) throw new Error('tokens must be positive');
    this.burned += tokens;
    return { txHash: mockTxHash('elysium', `burn:${BURN_ADDRESS}:${tokens}:${this.burned}`) };
  }
}

/**
 * Buys $SMONEY with USDC on Hyperliquid spot (IOC limit order, signed L1 action), then burns on
 * Elysium by transferring the tokens to BURN_ADDRESS from the hot wallet.
 *   HYPERLIQUID_SMONEY_PAIR    spot pair name as listed by Hyperliquid (e.g. "SMONEY/USDC" or "@142")
 *   HYPERLIQUID_BUYBACK_PRIVATE_KEY  signer for Hyperliquid (defaults to the hot wallet key); it must hold
 *                              USDC in its Hyperliquid spot balance
 *   SMONEY_TOKEN_ADDRESS / SMONEY_TOKEN_DECIMALS / RPC_ELYSIUM  for the burn; the hot wallet must hold
 *                              the $SMONEY to burn (bought tokens are bridged from Hyperliquid by ops)
 * The key is never logged.
 */
export class HyperliquidBuyback implements BuybackProvider {
  readonly name = 'hyperliquid-buyback';
  readonly mode = 'live' as const;
  constructor(private readonly env: EnvBag) {}

  private api() { return (envStr(this.env, 'HYPERLIQUID_API_URL') ?? 'https://api.hyperliquid.xyz').replace(/\/$/, ''); }
  private signer(): LocalAccount {
    const pk = envStr(this.env, 'HYPERLIQUID_BUYBACK_PRIVATE_KEY');
    return pk ? privateKeyToAccount((pk.startsWith('0x') ? pk : `0x${pk}`) as Hex) : hotWallet(this.env);
  }

  /** Spot market for the configured pair: asset id, mid price and size decimals. */
  async market(): Promise<{ asset: number; mid: number; szDecimals: number }> {
    const pair = envStr(this.env, 'HYPERLIQUID_SMONEY_PAIR') ?? 'SMONEY/USDC';
    const [meta, ctxs] = await httpJson<[{ universe: { name: string; index: number; tokens: number[] }[]; tokens: { index: number; szDecimals: number }[] }, { midPx: string | null }[]]>(
      'Hyperliquid', `${this.api()}/info`, { body: { type: 'spotMetaAndAssetCtxs' } },
    );
    const m = meta.universe.find((u) => u.name === pair);
    if (!m) throw new Error(`No Hyperliquid spot market named ${pair}`);
    const px = ctxs[m.index]?.midPx;
    if (!px) throw new Error(`No mid price for ${pair}`);
    const base = meta.tokens.find((t) => t.index === m.tokens[0]);
    return { asset: 10000 + m.index, mid: Number(px), szDecimals: base?.szDecimals ?? 0 };
  }

  async midPrice(): Promise<number> { return (await this.market()).mid; }

  async buy(usdc: bigint): Promise<{ tokensBought: bigint; price: number; txHash: string }> {
    if (usdc <= 0n) throw new Error('usdc must be positive');
    const { asset, mid, szDecimals } = await this.market();
    const slippage = Number(envStr(this.env, 'BUYBACK_MAX_SLIPPAGE') ?? '0.01');
    const limit = hlPrice(mid * (1 + slippage), szDecimals);
    const size = floorTo(Number(usdc) / 1e6 / Number(limit), szDecimals);
    if (size <= 0) throw new Error('buy-back amount too small for one lot');
    const action = { type: 'order', orders: [{ a: asset, b: true, p: limit, s: hlNumber(size), r: false, t: { limit: { tif: 'Ioc' } } }], grouping: 'na' };
    const res = await this.exchange(action);
    const status = res?.response?.data?.statuses?.[0];
    if (!status || status.error || !status.filled) throw new Error(`Hyperliquid buy-back not filled: ${status?.error ?? JSON.stringify(res).slice(0, 200)}`);
    const filled = Number(status.filled.totalSz);
    return { tokensBought: BigInt(Math.floor(filled)), price: Number(status.filled.avgPx), txHash: `hl-oid:${status.filled.oid}` };
  }

  async burn(tokens: bigint): Promise<{ txHash: string }> {
    if (tokens <= 0n) throw new Error('tokens must be positive');
    const { SMONEY_TOKEN_ADDRESS } = requireEnv(this.env, 'Elysium burn', ['RPC_ELYSIUM', 'SMONEY_TOKEN_ADDRESS']);
    const decimals = Number(envStr(this.env, 'SMONEY_TOKEN_DECIMALS') ?? '18');
    const raw = tokens * 10n ** BigInt(decimals);
    return sendErc20(this.env, 'elysium', hotWallet(this.env), { address: SMONEY_TOKEN_ADDRESS, decimals }, BURN_ADDRESS, raw);
  }

  /** Sign and POST an L1 action to /exchange (mainnet "phantom agent" scheme). */
  private async exchange(action: Packable): Promise<{ status?: string; response?: { data?: { statuses?: { filled?: { totalSz: string; avgPx: string; oid: number }; error?: string }[] } } }> {
    const nonce = Date.now();
    const signature = await signL1Action(this.signer(), action, nonce, !/testnet/i.test(this.api()));
    const res = await httpJson<{ status?: string; response?: unknown }>('Hyperliquid', `${this.api()}/exchange`, { body: { action, nonce, signature, vaultAddress: null } });
    if (res.status !== 'ok') throw new Error(`Hyperliquid exchange error: ${JSON.stringify(res).slice(0, 200)}`);
    return res as never;
  }
}

/** keccak(msgpack(action) || nonce u64 BE || 0x00) signed as EIP-712 Agent{source, connectionId}. */
export async function signL1Action(account: LocalAccount, action: Packable, nonce: number, mainnet: boolean): Promise<{ r: Hex; s: Hex; v: number }> {
  const connectionId = l1ActionHash(action, nonce);
  const sig = await account.signTypedData({
    domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: '0x0000000000000000000000000000000000000000' },
    types: { Agent: [{ name: 'source', type: 'string' }, { name: 'connectionId', type: 'bytes32' }] },
    primaryType: 'Agent',
    message: { source: mainnet ? 'a' : 'b', connectionId },
  });
  const { r, s, v, yParity } = parseSignature(sig);
  return { r, s, v: Number(v ?? BigInt(27 + (yParity ?? 0))) };
}

export function l1ActionHash(action: Packable, nonce: number): Hex {
  const body = msgpackEncode(action);
  const buf = new Uint8Array(body.length + 9);
  buf.set(body, 0);
  new DataView(buf.buffer).setBigUint64(body.length, BigInt(nonce));
  buf[body.length + 8] = 0;
  return keccak256(buf);
}

/** Hyperliquid number wire format: up to 8 decimals, no trailing zeros. */
export function hlNumber(x: number): string {
  let s = x.toFixed(8).replace(/\.?0+$/, '');
  if (s === '-0') s = '0';
  return s;
}
/** Spot price: at most 5 significant figures and 8 - szDecimals decimals. */
export function hlPrice(px: number, szDecimals: number): string {
  const sig = Number(px.toPrecision(5));
  const maxDp = Math.max(0, 8 - szDecimals);
  return hlNumber(Number(sig.toFixed(maxDp)));
}
function floorTo(x: number, dp: number): number { const f = 10 ** dp; return Math.floor(x * f) / f; }

/** Paper token gateway. Address comes from SMONEY_TOKEN_ADDRESS (null = "Not live yet"). */
export class MockTokenGateway implements TokenGateway {
  readonly name = 'mock-token';
  readonly mode = 'mock' as const;
  readonly address: string | null;
  constructor(readonly chain: string = 'elysium', address?: string | null, private readonly burned: () => bigint = () => 0n) {
    this.address = address ?? null;
  }
  async balanceOf(_address: string): Promise<bigint> { return 0n; }
  async circulatingSupply(): Promise<bigint> { return SMONEY_TOTAL_SUPPLY - this.burned(); }
}

/** Mainnet before $SMONEY launches: no balances, full fixed supply, address null ("coming soon"). */
export class PrelaunchTokenGateway extends MockTokenGateway {
  override readonly name = 'token-prelaunch' as 'mock-token';
}

/** ERC-20 reads on Elysium via eth_call: balanceOf / totalSupply minus the dead-address balance. Whole tokens. */
export class ElysiumTokenGateway implements TokenGateway {
  readonly name = 'elysium-token';
  readonly mode = 'live' as const;
  readonly chain = 'elysium';
  readonly address: string;
  private readonly decimals: bigint;
  constructor(private readonly env: EnvBag) {
    this.address = requireEnv(env, 'Elysium token gateway', ['SMONEY_TOKEN_ADDRESS']).SMONEY_TOKEN_ADDRESS;
    this.decimals = BigInt(envStr(env, 'SMONEY_TOKEN_DECIMALS') ?? '18');
  }
  private rpc() { return new JsonRpc(requireEnv(this.env, 'Elysium token gateway', ['RPC_ELYSIUM']).RPC_ELYSIUM, 'Elysium'); }
  private whole(v: bigint) { return v / 10n ** this.decimals; }
  async balanceOf(address: string): Promise<bigint> { return this.whole(await erc20BalanceOf(this.rpc(), this.address, address)); }
  async circulatingSupply(): Promise<bigint> {
    const rpc = this.rpc();
    const [total, dead] = await Promise.all([erc20TotalSupply(rpc, this.address), erc20BalanceOf(rpc, this.address, BURN_ADDRESS)]);
    return this.whole(total - dead);
  }
}
