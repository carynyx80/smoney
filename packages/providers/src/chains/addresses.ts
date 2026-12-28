import { getChain, type NetworkId } from '@okxmoney/shared';
import type { DepositAddressProvider } from '../types';
import { base58CheckEncode, base58Encode, envStr, requireEnv, sha256Bytes, type EnvBag } from '../util';
import { depositAccount } from './wallet';

/**
 * Paper-mode deposit addresses: deterministic per (userIndex, network), derived with sha256.
 * EVM: `0x` + 40 hex. Solana: base58 of 32 bytes (43-44 chars). Tron: base58check of 0x41||20 bytes (34 chars, starts with T).
 * These addresses are NOT controlled by anyone. Never send real funds to them.
 */
export class MockDepositAddressProvider implements DepositAddressProvider {
  readonly name = 'mock-deposit-addresses';
  readonly mode = 'mock' as const;

  async getAddress(userIndex: number, network: NetworkId): Promise<string> {
    return MockDepositAddressProvider.derive(userIndex, network);
  }

  static derive(userIndex: number, network: NetworkId): string {
    if (!Number.isInteger(userIndex) || userIndex < 0) throw new Error('userIndex must be a non-negative integer');
    const chain = getChain(network);
    if (!chain) throw new Error(`Unknown network ${network}`);
    const digest = sha256Bytes(`smoney-mock-deposit:${userIndex}:${network}`);
    if (chain.kind === 'solana') return base58Encode(digest);
    if (chain.kind === 'tron') return base58CheckEncode(Buffer.concat([Buffer.from([0x41]), digest.subarray(0, 20)]));
    return `0x${digest.subarray(0, 20).toString('hex')}`;
  }
}

/**
 * Production deposit addresses from HD_MASTER_SEED (BIP-32/44), EVM networks only.
 *   EVM (xlayer, ethereum, base, bnb, hyperliquid): m/44'/60'/0'/0/{userIndex} -> same address on every EVM chain
 * Only the public address is returned and stored (DepositAddress table). Solana and Tron are not
 * offered on mainnet in this build (see liveNetworks()).
 */
export class HdDepositAddressProvider implements DepositAddressProvider {
  readonly name = 'hd-deposit-addresses';
  readonly mode = 'live' as const;
  constructor(private readonly env: EnvBag) {}

  static path(userIndex: number, network: NetworkId): string {
    const kind = getChain(network)?.kind;
    if (kind === 'solana') return `m/44'/501'/${userIndex}'/0'`;
    if (kind === 'tron') return `m/44'/195'/0'/0/${userIndex}`;
    return `m/44'/60'/0'/0/${userIndex}`;
  }

  async getAddress(userIndex: number, network: NetworkId): Promise<string> {
    const chain = getChain(network);
    if (!chain) throw new Error(`Unknown network ${network}`);
    if (chain.kind !== 'evm') throw new Error(`${chain.name} deposits are not available on mainnet yet.`);
    if (!envStr(this.env, 'HD_MASTER_SEED')) requireEnv(this.env, 'HD deposit addresses', ['HD_MASTER_SEED']);
    return depositAccount(this.env, userIndex).address;
  }
}
