/** Read-only: USDC balance of a public address (used to show the airdrop pool's funding live). */
import { getChain, type NetworkId } from '@okxmoney/shared';
import { formatUnits, JsonRpc, SOLANA_MINTS, splBalanceOf, tokenContract } from '@okxmoney/providers';
import { providerEnv } from '../../lib/providers';

export async function usdcBalanceOf(network: string, address: string): Promise<string | null> {
  const chain = getChain(network);
  if (!chain) return null;
  const envBag = providerEnv as Record<string, string | undefined>;
  const url = envBag[chain.rpcEnv];
  if (!url) return null;
  if (chain.kind === 'solana') {
    const { amount, decimals } = await splBalanceOf(url, address, envBag.SOLANA_MINT_USDC ?? SOLANA_MINTS.USDC);
    return Number(formatUnits(amount, decimals)).toFixed(2);
  }
  const c = tokenContract(envBag, chain.id as NetworkId, 'USDC');
  if (!c) return null;
  const data = `0x70a08231${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
  const res = await new JsonRpc(url, chain.name).call<string>('eth_call', [{ to: c.address, data }, 'latest']);
  return Number(formatUnits(BigInt(res || '0x0'), c.decimals)).toFixed(2);
}
