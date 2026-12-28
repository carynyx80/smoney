import { hotWallet } from '@okxmoney/providers';
import { providerEnv } from './lib/providers';
import { env } from './env';
import { buildServer } from './server';
import { startRealtimeSubscriber } from './lib/events';
import { hasRedis } from './lib/redis';

async function main() {
  const app = await buildServer();
  await startRealtimeSubscriber();

  // Without Redis there is no BullMQ worker; run the essential jobs in-process (dev / single instance).
  const timers: NodeJS.Timeout[] = [];
  if (!hasRedis) {
    const { refundExpiredEscrows, sendEscrowReminders } = await import('./services/escrow');
    const { deliverPendingWebhooks } = await import('./services/webhooks');
    const safe = (name: string, fn: () => Promise<unknown>) => () => fn().catch((err) => app.log.error({ job: name, err: (err as Error).message }, 'in-process job failed'));
    timers.push(setInterval(safe('refundExpiredEscrows', () => refundExpiredEscrows()), 10 * 60 * 1000));
    timers.push(setInterval(safe('sendEscrowReminders', () => sendEscrowReminders()), 60 * 60 * 1000));
    timers.push(setInterval(safe('deliverPendingWebhooks', () => deliverPendingWebhooks()), 30 * 1000));
    app.log.warn('REDIS_URL not set: using in-memory rate limits and in-process jobs (single instance only)');
  }

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    timers.forEach(clearInterval);
    await app.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  app.log.info({ port: env.PORT, paperMode: env.PAPER_MODE }, 'Okxmoney API listening');
  if (!env.PAPER_MODE) {
    // Public address only, so the operator knows where to send gas.
    try { app.log.info(`app wallet (public address): ${hotWallet(providerEnv).address}`); } catch { app.log.warn('app wallet not set up yet: add HD_MASTER_SEED'); }
  }
}

main().catch((err) => {
  console.error('Failed to start API:', err instanceof Error ? err.message : err);
  process.exit(1);
});
