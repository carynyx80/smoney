import { BURN_ADDRESS } from '@smoney/shared';
import type { BuybackProvider, TokenGateway } from '../types';
import { JsonRpc, erc20BalanceOf, erc20TotalSupply } from '../chains/evm';
import { mockTxHash } from '../chains/mock';
import { envStr, httpJson, requireEnv, type EnvBag } from '../util';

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
 * Buys $SMONEY with USDC on Hyperliquid spot, then burns on Elysium by transferring to BURN_ADDRESS.
 *   Price:  POST {HYPERLIQUID_API_URL}/info { type: 'spotMetaAndAssetCtxs' } -> midPx for HYPERLIQUID_SMONEY_PAIR (e.g. "SMONEY/USDC")
 *   Order:  POST {HYPERLIQUID_API_URL}/exchange { action: { type:'order', orders:[{ a: 10000+spotIndex, b:true, p, s, r:false, t:{ limit:{ tif:'Ioc' } } }], grouping:'na' }, nonce, signature }
 *   The action must be EIP-712 signed ("phantom agent") with HYPERLIQUID_BUYBACK_PRIVATE_KEY.
 *   Burn:   ERC-20 transfer(BURN_ADDRESS, amount) of SMONEY_TOKEN_ADDRESS on Elysium (RPC_ELYSIUM), signed by the treasury key.
 * Signing is not bundled in this build (needs an secp256k1/EIP-712 library), so buy/burn throw after
 * checking configuration. The key is never logged.
 */
export class HyperliquidBuyback implements BuybackProvider {
  readonly name = 'hyperliquid-buyback';
  readonly mode = 'live' as const;
  constructor(private readonly env: EnvBag) {}

  async midPrice(): Promise<number> {
    const api = envStr(this.env, 'HYPERLIQUID_API_URL') ?? 'https://api.hyperliquid.xyz';
    const pair = envStr(this.env, 'HYPERLIQUID_SMONEY_PAIR') ?? 'SMONEY/USDC';
    const [meta, ctxs] = await httpJson<[{ universe: { name: string; index: number }[] }, { midPx: string | null }[]]>('Hyperliquid', `${api}/info`, { body: { type: 'spotMetaAndAssetCtxs' } });
    const m = meta.universe.find((u) => u.name === pair);
    const px = m ? ctxs[m.index]?.midPx : null;
    if (!px) throw new Error(`No Hyperliquid spot market for ${pair}`);
    return Number(px);
  }

  async buy(_usdc: bigint): Promise<{ tokensBought: bigint; price: number; txHash: string }> {
    requireEnv(this.env, 'Hyperliquid buy-back', ['HYPERLIQUID_API_URL', 'HYPERLIQUID_BUYBACK_PRIVATE_KEY']);
    await this.midPrice();
    throw new Error('Hyperliquid order signing (EIP-712) is not wired in this build. Keep PAPER_MODE=true or add a signer in token/index.ts.');
  }

  async burn(_tokens: bigint): Promise<{ txHash: string }> {
    requireEnv(this.env, 'Elysium burn', ['RPC_ELYSIUM', 'SMONEY_TOKEN_ADDRESS', 'HYPERLIQUID_BUYBACK_PRIVATE_KEY']);
    throw new Error(`Elysium burn (transfer to ${BURN_ADDRESS}) needs a transaction signer; not wired in this build.`);
  }
}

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
