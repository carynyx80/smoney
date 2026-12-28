/**
 * X Layer (OKX's EVM L2, chain 196, gas in OKB) is the ONLY network Okxmoney supports: deposits, withdrawals, linked
 * wallets, the company wallet, the $Okxmoney token, the buy-back and burn, and airdrop payouts. See DECISIONS.md.
 */
export type NetworkId = 'xlayer';
export type TokenId = 'USDC' | 'USDT';

export interface ChainConfig {
  id: NetworkId;
  name: string;
  kind: 'evm';
  chainId: number;
  tokens: TokenId[];
  confirmations: number;
  explorerTx: string; // with {hash}
  explorerAddress: string; // with {address}
  rpcEnv: string;
  isHome?: boolean;
}

export const CHAINS: ChainConfig[] = [
  { id: 'xlayer', name: 'X Layer', kind: 'evm', chainId: 196, tokens: ['USDC', 'USDT'], confirmations: 20, explorerTx: 'https://www.okx.com/web3/explorer/xlayer/tx/{hash}', explorerAddress: 'https://www.okx.com/web3/explorer/xlayer/address/{address}', rpcEnv: 'RPC_XLAYER', isHome: true },
];

export const NETWORK_IDS = CHAINS.map((c) => c.id) as [NetworkId, ...NetworkId[]];
export const HOME_CHAIN = CHAINS.find((c) => c.isHome)!;
export function getChain(id: string): ChainConfig | undefined { return CHAINS.find((c) => c.id === id); }

/**
 * Networks supported before Okxmoney became X Layer only. Never offered or accepted: this is only here so old deposits,
 * withdrawals and burns keep a readable name and explorer link, and so deposits already confirmed there can still be credited.
 */
const RETIRED_NETWORKS = new Map<string, { name: string; confirmations: number; explorerTx: string }>([
  ['solana', { name: 'Solana', confirmations: 32, explorerTx: 'https://solscan.io/tx/{hash}' }],
  ['ethereum', { name: 'Ethereum', confirmations: 12, explorerTx: 'https://etherscan.io/tx/{hash}' }],
  ['base', { name: 'Base', confirmations: 10, explorerTx: 'https://basescan.org/tx/{hash}' }],
  ['bnb', { name: 'BNB Chain', confirmations: 15, explorerTx: 'https://bscscan.com/tx/{hash}' }],
  ['tron', { name: 'Tron', confirmations: 20, explorerTx: 'https://tronscan.org/#/transaction/{hash}' }],
  ['hyperliquid', { name: 'Hyperliquid', confirmations: 3, explorerTx: 'https://hyperevmscan.io/tx/{hash}' }],
]);

/** Name, confirmations and explorer link for the network of a stored row. Undefined for one never supported. */
export function recordedNetwork(id: string): { name: string; confirmations: number; explorerTx: string } | undefined {
  return getChain(id) ?? RETIRED_NETWORKS.get(id);
}
/** Display name for any stored network id; an unknown one is shown as is. */
export function networkName(id: string): string { return recordedNetwork(id)?.name ?? id; }
/** Explorer link for any stored network id; null when the network is unknown. */
export function txUrl(network: string, hash: string): string | null { return recordedNetwork(network)?.explorerTx.replace('{hash}', hash) ?? null; }
