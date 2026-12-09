import { createProviders } from '@smoney/providers';
import { env } from '../env';

/** Single provider registry for the API process. PAPER_MODE forces every adapter to its mock. */
export const providers = createProviders({ ...process.env, ...env });
