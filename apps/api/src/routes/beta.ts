/** Public beta: passcode sign-in, tasks, leaderboard and the airdrop. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../lib/auth';
import { parse, RATE_LIMITS } from '../lib/http';
import { issueSession } from '../lib/session';
import { AppError } from '../lib/errors';
import { getMe } from '../services/users';
import { airdropInfo, betaJoin, betaLogin, leaderboard, syncTasks } from '../services/beta';
import { userOf } from '../services/rails/common';

export async function registerBetaRoutes(app: FastifyInstance) {
  app.post('/v1/auth/beta', { config: { rateLimit: RATE_LIMITS.auth } }, async (request, reply) => {
    const b = parse(z.object({ mode: z.enum(['join', 'login']), handle: z.string().trim().min(1).max(40), passcode: z.string().min(1).max(200) }), request.body);
    const user = b.mode === 'join' ? await betaJoin(b.handle, b.passcode, { ip: request.ip }) : await betaLogin(b.handle, b.passcode, { ip: request.ip });
    if (user.status === 'FROZEN') throw new AppError(403, 'account_frozen', 'This account is frozen.');
    const s = await issueSession(request, reply, user.id);
    const me = await getMe(user.id);
    return { user: me.user, accessToken: s.accessToken, expiresIn: s.expiresIn };
  });

  app.get('/v1/beta/tasks', { preHandler: requireUser }, async (req) => syncTasks(userOf(req).id));
  app.get('/v1/beta/leaderboard', { preHandler: requireUser }, async (req) => leaderboard(userOf(req).id));
  // Public: anyone can see the pool, the rules and who is on top.
  app.get('/v1/airdrop', async () => airdropInfo());
  app.get('/v1/airdrop/leaderboard', async () => {
    const { env } = await import('../env');
    if (!env.PAPER_MODE) return { items: [], you: null, participants: 0 };
    return leaderboard();
  });
}
