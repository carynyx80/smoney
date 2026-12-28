/**
 * Okxmoney worker: background jobs (escrow refunds + reminders, webhook delivery, deposits poll/credit/sweep,
 * payout sync, checkout expiry, provider state, buy-back, holder rewards, nightly reconciliation).
 *
 * With REDIS_URL: BullMQ queues with repeatable job schedulers (safe with several worker replicas:
 * each tick runs once). Without it: in-process setInterval loops (dev only).
 * Exposes GET /health on WORKER_PORT (default 4100; Railway's PORT when deployed there).
 */
import { createServer, type Server } from 'node:http';
import { pino } from 'pino';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { Redis as IORedis } from 'ioredis';
import { buildJobs, nonOverlapping, workerPort, type JobDef } from './jobs';

const log = pino({ level: process.env.LOG_LEVEL ?? 'info', base: { service: 'worker' }, redact: ['*.address', '*.fields', '*.pan', '*.cvv'] });

/** Lazily import API services (they read env + providers on import). */
const loadServices = (() => {
  let p: Promise<Awaited<ReturnType<typeof importAll>>> | null = null;
  return () => (p ??= importAll());
})();

async function importAll() {
  const [escrow, webhooks, ledger, deposits, offramp, token, commerce, admin, audit, withdrawals] = await Promise.all([
    import('@okxmoney/api/services/escrow.ts'),
    import('@okxmoney/api/services/webhooks.ts'),
    import('@okxmoney/api/services/ledger.ts'),
    import('@okxmoney/api/services/rails/deposits.ts'),
    import('@okxmoney/api/services/rails/offramp.ts'),
    import('@okxmoney/api/services/rails/token.ts'),
    import('@okxmoney/api/services/rails/commerce.ts'),
    import('@okxmoney/api/services/rails/admin.ts'),
    import('@okxmoney/api/lib/audit.ts'),
    import('@okxmoney/api/services/rails/withdrawals.ts'),
  ]);
  return {
    refundExpiredEscrows: (now?: Date) => escrow.refundExpiredEscrows(now),
    sendEscrowReminders: (now?: Date) => escrow.sendEscrowReminders(now),
    deliverPendingWebhooks: () => webhooks.deliverPendingWebhooks(),
    reconcile: () => ledger.reconcile(),
    pollDeposits: deposits.pollDeposits,
    creditConfirmedDeposits: deposits.creditConfirmedDeposits,
    sweepDeposits: deposits.sweepDeposits,
    processWithdrawals: withdrawals.processWithdrawals,
    syncPayouts: offramp.syncPayouts,
    runBuyback: token.runBuyback,
    distributeHolderRewards: token.distributeHolderRewards,
    expireCheckouts: () => commerce.expireCheckouts(),
    syncProviderStates: admin.syncProviderStates,
    audit: (i: { action: string; after?: unknown }) => audit.audit(i),
  };
}

const jobs = buildJobs(loadServices);

interface JobStat { runs: number; failures: number; lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; lastDurationMs: number }
const stats = new Map<string, JobStat>(jobs.map((j) => [j.name, { runs: 0, failures: 0, lastRunAt: null, lastOkAt: null, lastError: null, lastDurationMs: 0 }]));

async function execute(job: JobDef): Promise<void> {
  const s = stats.get(job.name)!;
  const started = Date.now();
  s.runs++;
  s.lastRunAt = new Date(started).toISOString();
  const jl = log.child({ job: job.name });
  try {
    const result = await job.run(jl);
    s.lastOkAt = new Date().toISOString();
    s.lastError = null;
    jl.debug({ result: safe(result), ms: Date.now() - started }, 'job done');
  } catch (err) {
    s.failures++;
    s.lastError = err instanceof Error ? err.message.slice(0, 300) : String(err);
    jl.error({ err }, 'job failed');
    throw err;
  } finally {
    s.lastDurationMs = Date.now() - started;
  }
}

function safe(v: unknown): unknown {
  try { return JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))); } catch { return null; }
}

// ---------------------------------------------------------------- runners

const redisUrl = process.env.REDIS_URL?.trim() || null;
const mode: 'bullmq' | 'interval' = redisUrl ? 'bullmq' : 'interval';
const closers: (() => Promise<void> | void)[] = [];

async function startBullmq(url: string) {
  const connection = new IORedis(url, { maxRetriesPerRequest: null, enableReadyCheck: true });
  connection.on('error', (err: Error) => log.error({ msg: err.message }, 'redis error'));
  closers.push(async () => { await connection.quit().catch(() => undefined); });
  const conn = connection as unknown as ConnectionOptions;

  for (const job of jobs) {
    const queue = new Queue(job.name, { connection: conn });
    const schedulerOpts = job.cron ? { pattern: job.cron, tz: 'UTC' } : { every: job.everyMs };
    const q = queue as unknown as { upsertJobScheduler?: (id: string, repeat: object, tmpl: object) => Promise<unknown> };
    if (typeof q.upsertJobScheduler === 'function') {
      await q.upsertJobScheduler(`${job.name}:repeat`, schedulerOpts, { name: job.name, data: {}, opts: { removeOnComplete: 100, removeOnFail: 200 } });
    } else {
      await queue.add(job.name, {}, { repeat: schedulerOpts, jobId: `${job.name}:repeat`, removeOnComplete: 100, removeOnFail: 200 });
    }
    if (job.runOnBoot) await queue.add(job.name, {}, { removeOnComplete: true, removeOnFail: 50, delay: 2_000 });

    // Concurrency 1 per queue: a job never overlaps itself on one replica; BullMQ hands each tick to one replica.
    const worker = new Worker(job.name, async () => { await execute(job); }, { connection: conn, concurrency: 1 });
    worker.on('failed', (j, err) => log.warn({ job: job.name, id: j?.id, msg: err.message }, 'bullmq job failed'));
    closers.push(async () => { await worker.close(); await queue.close(); });
  }
  log.info({ jobs: jobs.map((j) => j.name) }, 'bullmq schedulers registered');
}

function startIntervals() {
  for (const job of jobs) {
    const tick = nonOverlapping(async () => { await execute(job).catch(() => undefined); });
    const t = setInterval(() => void tick(), job.everyMs);
    closers.push(() => clearInterval(t));
    if (job.runOnBoot) {
      const b = setTimeout(() => void tick(), 2_000);
      closers.push(() => clearTimeout(b));
    }
  }
  log.warn('REDIS_URL not set: running jobs with in-process timers (dev only; do not run several replicas)');
}

// ---------------------------------------------------------------- health server

function startHealth(): Server {
  const port = workerPort(process.env);
  const server = createServer((req, res) => {
    if (req.url === '/health' || req.url === '/ready' || req.url === '/') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, service: 'okxmoney-worker', mode, uptimeSec: Math.round(process.uptime()), jobs: Object.fromEntries(stats) }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":{"code":"not_found","message":"Not found"}}');
  });
  server.listen(port, '0.0.0.0', () => log.info({ port }, 'worker health server listening'));
  return server;
}

// ---------------------------------------------------------------- lifecycle

let shuttingDown = false;
async function shutdown(signal: string, server: Server) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, 'shutting down worker');
  const force = setTimeout(() => { log.error('forced exit after 15s'); process.exit(1); }, 15_000);
  force.unref();
  for (const c of closers.reverse()) {
    try { await c(); } catch (err) { log.warn({ err }, 'close failed'); }
  }
  await new Promise<void>((r) => server.close(() => r()));
  try { const { prisma } = await import('@okxmoney/db'); await prisma.$disconnect(); } catch { /* ignore */ }
  log.info('worker stopped');
  process.exit(0);
}

/** Wait until the API's mode guard has confirmed (or wiped) the database for this mode. Never run jobs on the wrong data. */
async function waitForDbMode(): Promise<void> {
  const { prisma, readDbMode, wantedMode } = await import('@okxmoney/db');
  const want = wantedMode();
  for (;;) {
    try {
      const have = await readDbMode(prisma);
      if (have === want) return;
      log.warn({ want, have }, 'database mode does not match PAPER_MODE yet; waiting for the API mode guard');
    } catch (err) {
      log.warn({ err }, 'could not read database mode; retrying');
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

async function main() {
  const server = startHealth();
  await waitForDbMode();
  process.on('SIGTERM', () => void shutdown('SIGTERM', server));
  process.on('SIGINT', () => void shutdown('SIGINT', server));
  process.on('unhandledRejection', (err) => log.error({ err }, 'unhandled rejection'));
  if (redisUrl) await startBullmq(redisUrl);
  else startIntervals();
  log.info({ mode, paperMode: process.env.PAPER_MODE ?? 'true' }, 'okxmoney worker started');
}

main().catch((err) => {
  log.fatal({ err }, 'worker failed to start');
  process.exit(1);
});
