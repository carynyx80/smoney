/**
 * Job table for the worker. Each job is a queue (BullMQ) with one repeatable scheduler, or a
 * setInterval loop when REDIS_URL is not set. The `webhooks` queue name matches the one the API
 * nudges after emitting an event, so new deliveries go out within a second.
 */
import type { Logger } from 'pino';

export interface JobDef {
  name: string;
  /** repeat interval in ms (used by both BullMQ `every` and setInterval) */
  everyMs: number;
  /** optional cron pattern for BullMQ (UTC); setInterval mode falls back to everyMs */
  cron?: string;
  /** run once shortly after boot */
  runOnBoot?: boolean;
  run: (log: Logger) => Promise<unknown>;
}

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

type Loader = () => Promise<{
  refundExpiredEscrows: (now?: Date) => Promise<unknown>;
  sendEscrowReminders: (now?: Date) => Promise<unknown>;
  deliverPendingWebhooks: () => Promise<unknown>;
  reconcile: () => Promise<{ ok: boolean; drift: bigint; details: object }>;
  pollDeposits: (log?: Logger) => Promise<unknown>;
  creditConfirmedDeposits: (log?: Logger) => Promise<unknown>;
  sweepDeposits: (log?: Logger) => Promise<unknown>;
  processWithdrawals: (log?: Logger) => Promise<unknown>;
  syncPayouts: (log?: Logger) => Promise<unknown>;
  runBuyback: (force?: boolean, log?: Logger) => Promise<unknown>;
  distributeHolderRewards: (opts?: { force?: boolean; log?: Logger }) => Promise<unknown>;
  expireCheckouts: () => Promise<unknown>;
  syncProviderStates: () => Promise<unknown>;
  audit: (i: { action: string; after?: unknown }) => Promise<void>;
}>;

/** Build the job table. Service modules are loaded lazily so `/health` comes up even if a module is slow to import. */
export function buildJobs(load: Loader): JobDef[] {
  return [
    {
      name: 'escrow-refunds', everyMs: 10 * MINUTE, runOnBoot: true,
      run: async () => (await load()).refundExpiredEscrows(),
    },
    {
      name: 'escrow-reminders', everyMs: 10 * MINUTE,
      run: async () => (await load()).sendEscrowReminders(),
    },
    {
      name: 'webhooks', everyMs: 30 * SECOND, runOnBoot: true,
      run: async () => (await load()).deliverPendingWebhooks(),
    },
    {
      name: 'deposits', everyMs: 30 * SECOND, runOnBoot: true,
      run: async (log) => {
        const m = await load();
        const polled = await m.pollDeposits(log);
        const credited = await m.creditConfirmedDeposits(log);
        const swept = await m.sweepDeposits(log);
        return { polled, credited, swept };
      },
    },
    {
      // Sign, broadcast and confirm wallet withdrawals from the hot wallet.
      name: 'withdrawals', everyMs: 20 * SECOND, runOnBoot: true,
      run: async (log) => (await load()).processWithdrawals(log),
    },
    {
      name: 'payouts', everyMs: 30 * SECOND, runOnBoot: true,
      run: async (log) => (await load()).syncPayouts(log),
    },
    {
      name: 'checkouts', everyMs: MINUTE,
      run: async () => (await load()).expireCheckouts(),
    },
    {
      name: 'providers', everyMs: MINUTE, runOnBoot: true,
      run: async () => (await load()).syncProviderStates(),
    },
    {
      // Hourly check; runs when BURN_RESERVE ≥ threshold or a day has passed since the last burn.
      name: 'buyback', everyMs: HOUR,
      run: async (log) => (await load()).runBuyback(false, log),
    },
    {
      // Checked daily; the service only distributes once a week (guarded by the last RewardDistribution).
      name: 'holder-rewards', everyMs: DAY, cron: '0 12 * * *',
      run: async (log) => (await load()).distributeHolderRewards({ log }),
    },
    {
      name: 'reconciliation', everyMs: DAY, cron: '30 3 * * *',
      run: async (log) => {
        const m = await load();
        const r = await m.reconcile();
        if (!r.ok) {
          log.error({ drift: r.drift.toString() }, 'RECONCILIATION DRIFT detected');
          await m.audit({ action: 'reconciliation.drift', after: { drift: r.drift.toString(), details: r.details } });
        }
        return { ok: r.ok, drift: r.drift.toString() };
      },
    },
  ];
}

/** Small guard so a slow run never overlaps the next tick of the same job (interval mode). */
export function nonOverlapping(fn: () => Promise<void>): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try { await fn(); } finally { running = false; }
  };
}

/** WORKER_PORT wins; on Railway (RAILWAY_ENVIRONMENT set) the platform PORT is used; else 4100 (PORT locally belongs to the API). */
export function workerPort(env: Record<string, string | undefined>): number {
  const raw = env.WORKER_PORT ?? (env.RAILWAY_ENVIRONMENT || env.RAILWAY_SERVICE_ID ? env.PORT : undefined) ?? '4100';
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 4100;
}
