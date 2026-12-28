/** /health, /ready, /openapi.json and the realtime WebSocket. */
import type { FastifyInstance } from 'fastify';
import { prisma } from '@okxmoney/db';
import { fromMicro } from '@okxmoney/shared';
import { env } from '../env';
import { userFromAccessToken } from '../lib/auth';
import { registerSocket } from '../lib/events';
import { hasRedis, ioredis } from '../lib/redis';
import { COOKIE } from '../lib/session';
import { getUserBalance } from '../services/ledger';
import { buildOpenApi } from './openapi';
import { providers } from '../lib/providers';
import { withdrawalConfig } from '../services/rails/withdrawals';

export async function systemRoutes(app: FastifyInstance) {
  app.get('/health', { config: { rateLimit: false } }, async () => ({ ok: true, service: 'okxmoney-api', paperMode: env.PAPER_MODE, mode: env.PAPER_MODE ? 'paper' : 'mainnet', time: new Date().toISOString() }));

  /** Public: what is switched on, so the web app only shows what works. No secrets. */
  app.get('/v1/config', async () => {
    const f = providers.features;
    return {
      mode: env.PAPER_MODE ? 'paper' : 'mainnet',
      paperMode: env.PAPER_MODE,
      features: { ...f, withdrawal: withdrawalConfig() },
    };
  });

  app.get('/ready', { config: { rateLimit: false } }, async (_request, reply) => {
    const checks: Record<string, boolean> = {};
    try {
      await prisma.$queryRaw`SELECT 1`;
      checks.database = true;
    } catch {
      checks.database = false;
    }
    if (hasRedis) {
      try {
        checks.redis = (await ioredis!.ping()) === 'PONG';
      } catch {
        checks.redis = false;
      }
    }
    const ok = Object.values(checks).every(Boolean);
    return reply.code(ok ? 200 : 503).send({ ok, checks });
  });

  let cached: object | null = null;
  app.get('/openapi.json', async () => (cached ??= buildOpenApi()));
  app.get('/v1/openapi.json', async () => (cached ??= buildOpenApi()));

  app.get('/v1/ws', { websocket: true }, async (socket, request) => {
    const q = request.query as { token?: string };
    const auth = await userFromAccessToken(q.token ?? request.cookies?.[COOKIE.access]);
    if (!auth) {
      socket.close(4401, 'unauthorized');
      return;
    }
    const userId = auth.user.id;
    const unregister = registerSocket(userId, socket);
    const ping = setInterval(() => {
      try {
        if (socket.readyState === 1) socket.ping();
      } catch {
        /* ignore */
      }
    }, 30_000);
    socket.on('close', () => {
      clearInterval(ping);
      unregister();
    });
    socket.on('message', (raw: { toString(): string }) => {
      if (raw.toString() === 'ping') socket.send(JSON.stringify({ type: 'pong' }));
    });
    try {
      const bal = await getUserBalance(userId);
      socket.send(JSON.stringify({ type: 'balance', balance: fromMicro(bal) }));
    } catch {
      /* ignore */
    }
  });
}
