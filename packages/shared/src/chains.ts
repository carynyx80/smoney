/**
 * Supported deposit networks. Adding a network = add an entry here + a ChainWatcher adapter.
 * X Layer (OKX's EVM L2, chain 196, gas in OKB) is Okxmoney's MAINNET home chain: the company wallet, the $SMY token, the buy-back and burn,
 * and airdrop payouts (USDC) live there. The other networks are accepted for deposits (see DECISIONS.md).
 */
export type NetworkId = 'xlayer' | 'solana' | 'ethereum' | 'base' | 'bnb' | 'tron' | 'hyperliquid';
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
  { id: 'xlayer', name: 'X Layer', kind: 'evm', chainId: 196, tokens: ['USDC', 'USDT'], confirmations: 20, explorerTx: 'https://www.okx.com/web3/explorer/xlayer/tx/{hash}', explorerAddress: 'https://www.okx.com/web3/explorer/xlayer/address/{address}', rpcEnv: 'RPC_XLAYER', isHome: true },
  { id: 'solana', name: 'Solana', kind: 'solana', tokens: ['USDC', 'USDT'], confirmations: 32, explorerTx: 'https://solscan.io/tx/{hash}', explorerAddress: 'https://solscan.io/account/{address}', rpcEnv: 'RPC_SOLANA' },
  { id: 'ethereum', name: 'Ethereum', kind: 'evm', chainId: 1, tokens: ['USDC', 'USDT'], confirmations: 12, explorerTx: 'https://etherscan.io/tx/{hash}', explorerAddress: 'https://etherscan.io/address/{address}', rpcEnv: 'RPC_ETHEREUM' },
  { id: 'base', name: 'Base', kind: 'evm', chainId: 8453, tokens: ['USDC'], confirmations: 10, explorerTx: 'https://basescan.org/tx/{hash}', explorerAddress: 'https://basescan.org/address/{address}', rpcEnv: 'RPC_BASE' },
  { id: 'bnb', name: 'BNB Chain', kind: 'evm', chainId: 56, tokens: ['USDC', 'USDT'], confirmations: 15, explorerTx: 'https://bscscan.com/tx/{hash}', explorerAddress: 'https://bscscan.com/address/{address}', rpcEnv: 'RPC_BNB' },
  { id: 'tron', name: 'Tron', kind: 'tron', tokens: ['USDC', 'USDT'], confirmations: 20, explorerTx: 'https://tronscan.org/#/transaction/{hash}', explorerAddress: 'https://tronscan.org/#/address/{address}', rpcEnv: 'RPC_TRON' },
  { id: 'hyperliquid', name: 'Hyperliquid', kind: 'evm', chainId: 999, tokens: ['USDC', 'USDT'], confirmations: 3, explorerTx: 'https://hyperevmscan.io/tx/{hash}', explorerAddress: 'https://hyperevmscan.io/address/{address}', rpcEnv: 'RPC_HYPERLIQUID' },
];

export const NETWORK_IDS = CHAINS.map((c) => c.id) as [NetworkId, ...NetworkId[]];
export const HOME_CHAIN = CHAINS.find((c) => c.isHome)!;
export function getChain(id: string): ChainConfig | undefined { return CHAINS.find((c) => c.id === id); }
export function txUrl(network: NetworkId, hash: string) { return getChain(network)!.explorerTx.replace('{hash}', hash); }
