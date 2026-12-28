/** Read-only: USDC balance of a public address on X Layer (used to show the airdrop pool's funding live). */
import { HOME_CHAIN } from '@okxmoney/shared';
import { erc20BalanceOf, formatUnits, JsonRpc, tokenContract } from '@okxmoney/providers';
import { providerEnv } from '../../lib/providers';

export async function usdcBalanceOf(address: string): Promise<string | null> {
  const envBag = providerEnv as Record<string, string | undefined>;
  const url = envBag[HOME_CHAIN.rpcEnv];
  const c = tokenContract(envBag, HOME_CHAIN.id, 'USDC');
  if (!url || !c) return null;
  return Number(formatUnits(await erc20BalanceOf(new JsonRpc(url, HOME_CHAIN.name), c.address, address), c.decimals)).toFixed(2);
}
