import { getChain, type NetworkId } from '@okxmoney/shared';
import type { DepositAddressProvider } from '../types';
import { envStr, requireEnv, sha256Bytes, type EnvBag } from '../util';
import { depositAccount } from './wallet';

/**
 * Paper-mode deposit addresses: deterministic per (userIndex, network), derived with sha256.
 * Format: `0x` + 40 hex.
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
    if (!getChain(network)) throw new Error(`Unknown network ${network}`);
    const digest = sha256Bytes(`smoney-mock-deposit:${userIndex}:${network}`);
    return `0x${digest.subarray(0, 20).toString('hex')}`;
  }
}

/**
 * Production deposit addresses from HD_MASTER_SEED (BIP-32/44): m/44'/60'/0'/0/{userIndex}.
 * Only the public address is returned and stored (DepositAddress table).
 */
export class HdDepositAddressProvider implements DepositAddressProvider {
  readonly name = 'hd-deposit-addresses';
  readonly mode = 'live' as const;
  constructor(private readonly env: EnvBag) {}

  async getAddress(userIndex: number, network: NetworkId): Promise<string> {
    if (!getChain(network)) throw new Error(`Unknown network ${network}`);
    if (!envStr(this.env, 'HD_MASTER_SEED')) requireEnv(this.env, 'HD deposit addresses', ['HD_MASTER_SEED']);
    return depositAccount(this.env, userIndex).address;
  }
}
