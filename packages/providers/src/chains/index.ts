import { CHAINS, type NetworkId } from '@okxmoney/shared';
import type { ChainWatcher } from '../types';
import type { EnvBag } from '../util';
import { EvmChainWatcher } from './evm';
import { MockChainWatcher } from './mock';

export * from './addresses';
export * from './evm';
export * from './mock';
export * from './wallet';

/** One watcher per network in CHAINS. Paper mode: in-memory MockChainWatcher everywhere. */
export function createChainWatchers(env: EnvBag, paper: boolean): Record<NetworkId, ChainWatcher> {
  return Object.fromEntries(
    CHAINS.map((c): [NetworkId, ChainWatcher] => {
      if (paper) return [c.id, new MockChainWatcher(c.id)];
      return [c.id, new EvmChainWatcher(c.id, env)];
    }),
  ) as Record<NetworkId, ChainWatcher>;
}
