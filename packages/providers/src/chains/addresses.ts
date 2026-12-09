import { getChain, type NetworkId } from '@smoney/shared';
import type { DepositAddressProvider } from '../types';
import { base58CheckEncode, base58Encode, envStr, requireEnv, sha256Bytes, type EnvBag } from '../util';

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
 * Production deposit addresses from an HD master seed (BIP-32/44) or a KMS-held key.
 *
 * Derivation paths (one address per user per network, userIndex = User.depositIndex):
 *   EVM (elysium, hyperliquid, ethereum, base, bnb): m/44'/60'/0'/0/{userIndex}   -> same address on every EVM chain
 *   Tron:                                            m/44'/195'/0'/0/{userIndex}  -> base58check(0x41 || keccak(pubkey)[12:])
 *   Solana:                                          m/44'/501'/{userIndex}'/0'   (SLIP-0010 ed25519)
 *
 * Rules: HD_MASTER_SEED (hex/BIP-39 seed) lives only in the environment or, preferably, KMS_KEY_REF
 * points at a KMS/HSM that derives and signs remotely. The seed and private keys are never logged,
 * never returned from any API and never stored in the database; only the public address is stored
 * (DepositAddress table). Derivation needs a secp256k1/ed25519 library (e.g. @scure/bip32 +
 * @noble/curves + @noble/hashes), which is not bundled in this build, so `getAddress` throws a
 * clear error instead of producing an address it cannot spend from.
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
    if (!envStr(this.env, 'HD_MASTER_SEED') && !envStr(this.env, 'KMS_KEY_REF')) {
      requireEnv(this.env, 'HD deposit addresses', ['HD_MASTER_SEED or KMS_KEY_REF']);
    }
    throw new Error(
      `HD derivation for ${network} (${HdDepositAddressProvider.path(userIndex, network)}) needs a key-derivation library or KMS adapter; none is wired in this build.`,
    );
  }
}
