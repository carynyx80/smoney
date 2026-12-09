/** Read-only: USDC balance of a public address (used to show the airdrop pool's funding live). */
import { getChain, type NetworkId } from '@smoney/shared';
import { formatUnits, JsonRpc, tokenContract } from '@smoney/providers';
import { providerEnv } from '../../lib/providers';

export async function usdcBalanceOf(network: string, address: string): Promise<string | null> {
  const chain = getChain(network);
  if (!chain) return null;
  const envBag = providerEnv as Record<string, string | undefined>;
  const url = envBag[chain.rpcEnv];
  const c = tokenContract(envBag, chain.id as NetworkId, 'USDC');
  if (!url || !c) return null;
  const data = `0x70a08231${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
  const res = await new JsonRpc(url, chain.name).call<string>('eth_call', [{ to: c.address, data }, 'latest']);
  return Number(formatUnits(BigInt(res || '0x0'), c.decimals)).toFixed(2);
}
