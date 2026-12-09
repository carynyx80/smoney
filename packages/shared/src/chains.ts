/**
 * Supported deposit networks. Adding a network = add an entry here + a ChainWatcher adapter.
 * Elysium (chainId 99901) is Smoney's MAINNET home chain: the company wallet, the $SMONEY token
 * and settlement live there. Hyperliquid (HyperEVM, chainId 999) is supported for deposits and is
 * the venue for $SMONEY buy-back (see DECISIONS.md).
 */
export type NetworkId = 'elysium' | 'hyperliquid' | 'solana' | 'ethereum' | 'base' | 'bnb' | 'tron';
export type TokenId = 'USDC' | 'USDT';

export interface ChainConfig {
  id: NetworkId;
  name: string;
  kind: 'evm' | 'solana' | 'tron';
  chainId?: number;
  tokens: TokenId[];
  confirmations: number;
  explorerTx: string; // with {hash}
  explorerAddress: string; // with {address}
  rpcEnv: string;
  isHome?: boolean;
}

export const CHAINS: ChainConfig[] = [
  { id: 'elysium', name: 'Elysium', kind: 'evm', chainId: 99901, tokens: ['USDC', 'USDT'], confirmations: 3, explorerTx: 'https://explorer.elysiumchain.tech/tx/{hash}', explorerAddress: 'https://explorer.elysiumchain.tech/address/{address}', rpcEnv: 'RPC_ELYSIUM', isHome: true },
  { id: 'hyperliquid', name: 'Hyperliquid', kind: 'evm', chainId: 999, tokens: ['USDC', 'USDT'], confirmations: 3, explorerTx: 'https://hyperevmscan.io/tx/{hash}', explorerAddress: 'https://hyperevmscan.io/address/{address}', rpcEnv: 'RPC_HYPERLIQUID' },
  { id: 'solana', name: 'Solana', kind: 'solana', tokens: ['USDC', 'USDT'], confirmations: 32, explorerTx: 'https://solscan.io/tx/{hash}', explorerAddress: 'https://solscan.io/account/{address}', rpcEnv: 'RPC_SOLANA' },
  { id: 'ethereum', name: 'Ethereum', kind: 'evm', chainId: 1, tokens: ['USDC', 'USDT'], confirmations: 12, explorerTx: 'https://etherscan.io/tx/{hash}', explorerAddress: 'https://etherscan.io/address/{address}', rpcEnv: 'RPC_ETHEREUM' },
  { id: 'base', name: 'Base', kind: 'evm', chainId: 8453, tokens: ['USDC'], confirmations: 10, explorerTx: 'https://basescan.org/tx/{hash}', explorerAddress: 'https://basescan.org/address/{address}', rpcEnv: 'RPC_BASE' },
  { id: 'bnb', name: 'BNB Chain', kind: 'evm', chainId: 56, tokens: ['USDC', 'USDT'], confirmations: 15, explorerTx: 'https://bscscan.com/tx/{hash}', explorerAddress: 'https://bscscan.com/address/{address}', rpcEnv: 'RPC_BNB' },
  { id: 'tron', name: 'Tron', kind: 'tron', tokens: ['USDC', 'USDT'], confirmations: 20, explorerTx: 'https://tronscan.org/#/transaction/{hash}', explorerAddress: 'https://tronscan.org/#/address/{address}', rpcEnv: 'RPC_TRON' },
];

export const NETWORK_IDS = CHAINS.map((c) => c.id) as [NetworkId, ...NetworkId[]];
export const HOME_CHAIN = CHAINS.find((c) => c.isHome)!;
export function getChain(id: string): ChainConfig | undefined { return CHAINS.find((c) => c.id === id); }
export function txUrl(network: NetworkId, hash: string) { return getChain(network)!.explorerTx.replace('{hash}', hash); }
