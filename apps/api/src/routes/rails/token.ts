/** $Okxmoney token, burn tracker and the public fee calculator. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AmountString } from '@okxmoney/shared';
import { requireSession } from '../../lib/auth';
import { amountToMicro, parse, userOf } from '../../services/rails/common';
import { burnOverview, claimRewards, feeQuote, stake, tokenOverview, unstake } from '../../services/rails/token';

const Tokens = z.object({ amount: z.union([z.string().regex(/^\d{1,15}$/, 'Whole tokens only'), z.number().int().positive().max(1e15)]) });

export async function registerTokenRoutes(app: FastifyInstance) {
  app.get('/v1/token/overview', async (req) => tokenOverview(req.user?.id));
  app.post('/v1/token/stake', { preHandler: requireSession }, async (req) => stake(userOf(req).id, BigInt(parse(Tokens, req.body).amount)));
  app.post('/v1/token/unstake', { preHandler: requireSession }, async (req) => unstake(userOf(req).id, BigInt(parse(Tokens, req.body).amount)));
  app.post('/v1/token/rewards/claim', { preHandler: requireSession }, async (req) => claimRewards(userOf(req).id));

  app.get('/v1/burn', async () => burnOverview());

  app.get('/v1/fees/quote', async (req) => {
    const q = parse(z.object({
      amount: AmountString,
      mode: z.enum(['send_new', 'send', 'cashout', 'add']).default('send_new'),
      country: z.string().trim().length(2).optional(),
      tier: z.enum(['FREE', 'BRONZE', 'SILVER', 'GOLD']).optional(),
    }), req.query);
    return feeQuote(amountToMicro(q.amount), q.mode, q.country, q.tier ?? (req.user?.tier as 'FREE' | undefined) ?? 'FREE');
  });
}
