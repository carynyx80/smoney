import type { Platform } from '@okxmoney/db';
import { xLoginConfigured } from '@okxmoney/providers';
import { providerEnv } from './providers';

/**
 * Before real X login existed, the beta accepted X handles without proof (ids like `mock-x-name`).
 * Once it is on, only identities X itself confirmed (numeric ids) may be shown or paid as X users.
 */
export function isProvenIdentity(platform: Platform | string, platformUserId: string, realX = xLoginConfigured(providerEnv)): boolean {
  return platform !== 'x' || !realX || /^\d+$/.test(platformUserId);
}
