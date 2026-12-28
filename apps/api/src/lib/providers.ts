import { createProviders } from '@okxmoney/providers';
import { env } from '../env';

/** Single provider registry for the API process. PAPER_MODE forces every adapter to its mock, except X login and lookup once their keys are set. */
/** The env bag adapters read (process env + parsed API env). */
export const providerEnv: Record<string, unknown> = { ...process.env, ...env };
export const providers = createProviders(providerEnv as Parameters<typeof createProviders>[0]);
