/** Rails: add money, deposits, cash out, KYC + card, links + checkouts, token. All under /v1. */
import type { FastifyInstance } from 'fastify';
import { registerMoneyRoutes } from './money';
import { registerCardRoutes } from './card';
import { registerCommerceRoutes } from './commerce';
import { registerTokenRoutes } from './token';

export async function registerRailsRoutes(app: FastifyInstance): Promise<void> {
  await registerMoneyRoutes(app);
  await registerCardRoutes(app);
  await registerCommerceRoutes(app);
  await registerTokenRoutes(app);
}

export default registerRailsRoutes;
