import type { BuybackProvider, TokenGateway } from '../types';
import { JsonRpc } from '../chains/evm';
import { mockTxHash } from '../chains/mock';
import { envStr, requireEnv, type EnvBag } from '../util';

/** Token amounts at this layer are WHOLE tokens (bigint), matching StakePosition/BurnRecord. */
export const SMONEY_TOTAL_SUPPLY = 1_000_000_000n;

/**
 * Paper buy-back: deterministic price that drifts slightly up with each buy; fake Solana tx signatures.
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
    return { tokensBought, price, txHash: mockTxHash('solana', `buyback:${usdc}:${this.buys}`) };
  }

  async burn(tokens: bigint): Promise<{ txHash: string }> {
    if (tokens <= 0n) throw new Error('tokens must be positive');
    this.burned += tokens;
    return { txHash: mockTxHash('solana', `burn:${tokens}:${this.burned}`) };
  }
}

/**
 * Mainnet buy-back on Solana: swap USDC for $SMY (Jupiter) and burn it with the SPL Token `Burn`
 * instruction, which removes it from the supply for good.
 *
 * Not automated yet: both steps need a Solana transaction signer, which this package does not ship.
 * Until one is added, run the buy-back by hand from the treasury wallet and keep BUYBACK_ENABLED=false.
 * Config it will use: RPC_SOLANA, SMONEY_TOKEN_ADDRESS (the $SMY mint), SOLANA_BUYBACK_SECRET_KEY
 * (never commit; set it in the host's secret store).
 */
export class SolanaBuyback implements BuybackProvider {
  readonly name = 'solana-buyback';
  readonly mode = 'live' as const;
  constructor(private readonly env: EnvBag) {}

  private notYet(): never {
    requireEnv(this.env, 'Solana buy-back', ['RPC_SOLANA', 'SMONEY_TOKEN_ADDRESS']);
    throw new Error('Automatic $SMY buy-back on Solana is not implemented yet. Buy back and burn from the treasury wallet by hand.');
  }
  async buy(_usdc: bigint): Promise<{ tokensBought: bigint; price: number; txHash: string }> { return this.notYet(); }
  async burn(_tokens: bigint): Promise<{ txHash: string }> { return this.notYet(); }
}

/** Paper token gateway. Address comes from SMONEY_TOKEN_ADDRESS (null = "Not live yet"). */
export class MockTokenGateway implements TokenGateway {
  readonly name = 'mock-token';
  readonly mode = 'mock' as const;
  readonly address: string | null;
  constructor(readonly chain: string = 'solana', address?: string | null, private readonly burned: () => bigint = () => 0n) {
    this.address = address ?? null;
  }
  async balanceOf(_address: string): Promise<bigint> { return 0n; }
  async circulatingSupply(): Promise<bigint> { return SMONEY_TOTAL_SUPPLY - this.burned(); }
}

/** Mainnet before $SMY launches: no balances, full fixed supply, address null ("coming soon"). */
export class PrelaunchTokenGateway extends MockTokenGateway {
  override readonly name = 'token-prelaunch' as 'mock-token';
}

/**
 * Read-only $SMY reads on Solana via JSON-RPC. Burns use the SPL `Burn` instruction, so the mint's
 * supply already excludes burned tokens. Whole tokens.
 */
export class SolanaTokenGateway implements TokenGateway {
  readonly name = 'solana-token';
  readonly mode = 'live' as const;
  readonly chain = 'solana';
  readonly address: string;
  constructor(private readonly env: EnvBag) {
    this.address = requireEnv(env, 'Solana token gateway', ['SMONEY_TOKEN_ADDRESS']).SMONEY_TOKEN_ADDRESS;
  }
  private rpc() { return new JsonRpc(requireEnv(this.env, 'Solana token gateway', ['RPC_SOLANA']).RPC_SOLANA, 'Solana'); }
  async balanceOf(owner: string): Promise<bigint> {
    const res = await this.rpc().call<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string; decimals: number } } } } } }[] }>(
      'getTokenAccountsByOwner', [owner, { mint: this.address }, { encoding: 'jsonParsed' }],
    );
    let total = 0n, dec = 6;
    for (const a of res.value ?? []) { const t = a.account.data.parsed.info.tokenAmount; total += BigInt(t.amount); dec = t.decimals; }
    return total / 10n ** BigInt(dec);
  }
  async circulatingSupply(): Promise<bigint> {
    const res = await this.rpc().call<{ value: { amount: string; decimals: number } }>('getTokenSupply', [this.address]);
    return BigInt(res.value.amount) / 10n ** BigInt(res.value.decimals);
  }
}

/** Decimals of the $SMY mint (pump.fun-style mints use 6). */
export function tokenDecimals(env: EnvBag): number { return Number(envStr(env, 'SMONEY_TOKEN_DECIMALS') ?? '6'); }
