import { getChain, usdtToUsdc, type NetworkId, type TokenId } from '@okxmoney/shared';
import type { ChainWatcher, GasStation, ObservedDeposit, SwapProvider } from '../types';
import { base58Encode, sha256Bytes, sha256Hex } from '../util';

/** Fake tx hash in the network's native format. */
export function mockTxHash(network: NetworkId, seed: string): string {
  const kind = getChain(network)?.kind ?? 'evm';
  if (kind === 'solana') return base58Encode(Buffer.concat([sha256Bytes(`${seed}:a`), sha256Bytes(`${seed}:b`)]));
  if (kind === 'tron') return sha256Hex(seed);
  return `0x${sha256Hex(seed)}`;
}

export interface InjectDepositInput { address: string; token?: TokenId; amount: bigint; txHash?: string; confirmations?: number; from?: string }

/**
 * In-memory chain. `injectDeposit()` adds a deposit (used by "Simulate deposit" and tests);
 * `poll()` returns deposits after the cursor for the watched addresses. Cursor = last index seen.
 * Injected deposits default to the chain's required confirmations, so they credit on the next poll.
 */
export class MockChainWatcher implements ChainWatcher {
  readonly mode = 'mock' as const;
  readonly name: string;
  private deposits: ObservedDeposit[] = [];
  private confirmations = new Map<string, number>();
  private company: Record<TokenId, bigint> = { USDC: 0n, USDT: 0n };
  private block = 1_000_000;
  private seq = 0;

  constructor(readonly network: NetworkId) {
    this.name = `chain-${network}`;
  }

  private normalise(addr: string): string {
    return getChain(this.network)?.kind === 'evm' ? addr.toLowerCase() : addr;
  }

  injectDeposit(input: InjectDepositInput): ObservedDeposit {
    const chain = getChain(this.network)!;
    const token = input.token ?? 'USDC';
    if (!chain.tokens.includes(token)) throw new Error(`${token} is not supported on ${chain.name}`);
    this.seq += 1;
    this.block += 1 + (this.seq % 3);
    const txHash = input.txHash ?? mockTxHash(this.network, `deposit:${this.network}:${input.address}:${input.amount}:${this.seq}`);
    const confirmations = input.confirmations ?? chain.confirmations;
    const d: ObservedDeposit = { network: this.network, token, address: input.address, txHash, amount: input.amount, confirmations, blockNumber: this.block, from: input.from, logIndex: 0 };
    this.deposits.push(d);
    this.confirmations.set(txHash, confirmations);
    return d;
  }

  /** Test helper: bump confirmations for a pending deposit. */
  setConfirmations(txHash: string, confirmations: number): void {
    this.confirmations.set(txHash, confirmations);
  }

  async poll(addresses: string[], cursor: string | null): Promise<{ deposits: ObservedDeposit[]; cursor: string }> {
    const from = cursor ? Number(cursor) : 0;
    const watch = new Set(addresses.map((a) => this.normalise(a)));
    const deposits = this.deposits
      .slice(from)
      .filter((d) => watch.has(this.normalise(d.address)))
      .map((d) => ({ ...d, confirmations: this.confirmations.get(d.txHash) ?? d.confirmations }));
    return { deposits, cursor: String(this.deposits.length) };
  }

  async transfersInTx(txHash: string, to: string): Promise<ObservedDeposit[]> {
    return this.deposits.filter((d) => d.txHash === txHash && this.normalise(d.address) === this.normalise(to)).map((d) => ({ ...d, confirmations: this.confirmations.get(d.txHash) ?? d.confirmations }));
  }

  async getConfirmations(txHash: string): Promise<number> {
    return this.confirmations.get(txHash) ?? 0;
  }

  async sweep(fromAddress: string, token: TokenId, amount: bigint): Promise<{ txHash: string }> {
    this.seq += 1;
    this.company[token] += amount;
    return { txHash: mockTxHash(this.network, `sweep:${fromAddress}:${token}:${amount}:${this.seq}`) };
  }

  async getCompanyBalance(token: TokenId): Promise<bigint> {
    return this.company[token];
  }
}

/** USDT -> USDC at 1:1 minus the 0.1% spread from fees.ts. */
export class MockSwapProvider implements SwapProvider {
  readonly name = 'mock-swap';
  readonly mode = 'mock' as const;
  private seq = 0;
  async swapUsdtToUsdc(amount: bigint, network: NetworkId): Promise<{ usdcOut: bigint; txHash: string }> {
    this.seq += 1;
    return { usdcOut: usdtToUsdc(amount), txHash: mockTxHash(network, `swap:${amount}:${this.seq}`) };
  }
}

/** Pretends to send native gas to a deposit address before a sweep. */
export class MockGasStation implements GasStation {
  readonly name = 'mock-gas';
  readonly mode = 'mock' as const;
  private seq = 0;
  async topUp(network: NetworkId, address: string): Promise<{ txHash: string | null }> {
    this.seq += 1;
    return { txHash: mockTxHash(network, `gas:${address}:${this.seq}`) };
  }
}
