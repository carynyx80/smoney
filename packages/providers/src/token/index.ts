import { BURN_ADDRESS } from '@okxmoney/shared';
import type { BuybackProvider, TokenGateway } from '../types';
import { erc20BalanceOf, erc20Decimals, erc20TotalSupply, JsonRpc } from '../chains/evm';
import { mockTxHash } from '../chains/mock';
import { requireEnv, type EnvBag } from '../util';

/** Token amounts at this layer are WHOLE tokens (bigint), matching StakePosition/BurnRecord. */
export const OKXMONEY_TOTAL_SUPPLY = 1_000_000_000n;

/**
 * Paper buy-back: deterministic price that drifts slightly up with each buy; fake X Layer tx hashes.
 * Tracks total burned for the mock gateway.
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
    return { tokensBought, price, txHash: mockTxHash(`buyback:${usdc}:${this.buys}`) };
  }

  async burn(tokens: bigint): Promise<{ txHash: string }> {
    if (tokens <= 0n) throw new Error('tokens must be positive');
    this.burned += tokens;
    return { txHash: mockTxHash(`burn:${tokens}:${this.burned}`) };
  }
}

/**
 * Mainnet buy-back on X Layer: swap USDC for $Okxmoney on a DEX and burn it by sending it to BURN_ADDRESS (0x…dEaD).
 *
 * Not automated yet: the swap needs the $Okxmoney pool and a DEX router, which exist only once the token has launched.
 * Until then, run the buy-back by hand from the treasury wallet and keep BUYBACK_ENABLED=false.
 * Config it will use: RPC_XLAYER, OKXMONEY_TOKEN_ADDRESS (the $Okxmoney ERC-20), XLAYER_BUYBACK_PRIVATE_KEY
 * (never commit; set it in the host's secret store).
 */
export class XLayerBuyback implements BuybackProvider {
  readonly name = 'xlayer-buyback';
  readonly mode = 'live' as const;
  constructor(private readonly env: EnvBag) {}

  private notYet(): never {
    requireEnv(this.env, 'X Layer buy-back', ['RPC_XLAYER', 'OKXMONEY_TOKEN_ADDRESS']);
    throw new Error('Automatic $Okxmoney buy-back on X Layer is not implemented yet. Buy back and burn from the treasury wallet by hand.');
  }
  async buy(_usdc: bigint): Promise<{ tokensBought: bigint; price: number; txHash: string }> { return this.notYet(); }
  async burn(_tokens: bigint): Promise<{ txHash: string }> { return this.notYet(); }
}

/** Paper token gateway. Address comes from OKXMONEY_TOKEN_ADDRESS (null = "Not live yet"). */
export class MockTokenGateway implements TokenGateway {
  readonly name = 'mock-token';
  readonly mode = 'mock' as const;
  readonly address: string | null;
  constructor(readonly chain: string = 'xlayer', address?: string | null, private readonly burned: () => bigint = () => 0n) {
    this.address = address ?? null;
  }
  async balanceOf(_address: string): Promise<bigint> { return 0n; }
  async circulatingSupply(): Promise<bigint> { return OKXMONEY_TOTAL_SUPPLY - this.burned(); }
}

/** Mainnet before $Okxmoney launches: no balances, full fixed supply, address null ("coming soon"). */
export class PrelaunchTokenGateway extends MockTokenGateway {
  override readonly name = 'token-prelaunch' as 'mock-token';
}

/**
 * Read-only $Okxmoney reads on X Layer (ERC-20). Burned tokens sit at BURN_ADDRESS, so circulating supply is
 * totalSupply minus that balance. Decimals come from the contract. Whole tokens.
 */
export class XLayerTokenGateway implements TokenGateway {
  readonly name = 'xlayer-token';
  readonly mode = 'live' as const;
  readonly chain = 'xlayer';
  readonly address: string;
  constructor(private readonly env: EnvBag) {
    this.address = requireEnv(env, 'X Layer token gateway', ['OKXMONEY_TOKEN_ADDRESS']).OKXMONEY_TOKEN_ADDRESS;
  }
  private rpc() { return new JsonRpc(requireEnv(this.env, 'X Layer token gateway', ['RPC_XLAYER']).RPC_XLAYER, 'X Layer'); }
  async balanceOf(owner: string): Promise<bigint> {
    const rpc = this.rpc();
    const [raw, dec] = await Promise.all([erc20BalanceOf(rpc, this.address, owner), erc20Decimals(rpc, this.address)]);
    return raw / 10n ** BigInt(dec);
  }
  async circulatingSupply(): Promise<bigint> {
    const rpc = this.rpc();
    const [total, burned, dec] = await Promise.all([erc20TotalSupply(rpc, this.address), erc20BalanceOf(rpc, this.address, BURN_ADDRESS), erc20Decimals(rpc, this.address)]);
    return (total - burned) / 10n ** BigInt(dec);
  }
}
