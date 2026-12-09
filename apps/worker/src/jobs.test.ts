import { describe, it, expect, vi } from 'vitest';
import { buildJobs, nonOverlapping, workerPort, MINUTE, SECOND, DAY } from './jobs';

const fakeServices = () => {
  const calls: string[] = [];
  const f = (name: string, ret: unknown = { ok: true }) => async () => { calls.push(name); return ret; };
  return {
    calls,
    load: async () => ({
      refundExpiredEscrows: f('refundExpiredEscrows'),
      sendEscrowReminders: f('sendEscrowReminders'),
      deliverPendingWebhooks: f('deliverPendingWebhooks'),
      reconcile: async () => { calls.push('reconcile'); return { ok: false, drift: 5n, details: {} }; },
      pollDeposits: f('pollDeposits'),
      creditConfirmedDeposits: f('creditConfirmedDeposits'),
      sweepDeposits: f('sweepDeposits'),
      processWithdrawals: f('processWithdrawals'),
      syncPayouts: f('syncPayouts'),
      runBuyback: f('runBuyback'),
      distributeHolderRewards: f('distributeHolderRewards'),
      expireCheckouts: f('expireCheckouts'),
      syncProviderStates: f('syncProviderStates'),
      audit: async (i: { action: string }) => { calls.push(`audit:${i.action}`); },
    }),
  };
};
const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), child: () => log } as never;

describe('worker job table', () => {
  it('has the required schedules', () => {
    const jobs = buildJobs(fakeServices().load);
    const by = Object.fromEntries(jobs.map((j) => [j.name, j]));
    expect(by['escrow-refunds']!.everyMs).toBe(10 * MINUTE);
    expect(by.webhooks!.everyMs).toBe(30 * SECOND);
    expect(by.deposits!.everyMs).toBe(30 * SECOND);
    expect(by.payouts!.everyMs).toBe(30 * SECOND);
    expect(by.buyback!.everyMs).toBe(60 * MINUTE);
    expect(by['holder-rewards']!.everyMs).toBe(DAY);
    expect(by.reconciliation!.cron).toBeDefined();
  });
  it('deposits job polls, credits, then sweeps', async () => {
    const s = fakeServices();
    const job = buildJobs(s.load).find((j) => j.name === 'deposits')!;
    await job.run(log);
    expect(s.calls).toEqual(['pollDeposits', 'creditConfirmedDeposits', 'sweepDeposits']);
  });
  it('reconciliation audits drift', async () => {
    const s = fakeServices();
    await buildJobs(s.load).find((j) => j.name === 'reconciliation')!.run(log);
    expect(s.calls).toContain('audit:reconciliation.drift');
  });
});

describe('helpers', () => {
  it('nonOverlapping skips concurrent ticks', async () => {
    let n = 0;
    let release!: () => void;
    const tick = nonOverlapping(async () => { n++; await new Promise<void>((r) => (release = r)); });
    const a = tick();
    await tick();
    expect(n).toBe(1);
    release();
    await a;
    const b = tick();
    expect(n).toBe(2);
    release();
    await b;
  });
  it('picks the health port', () => {
    expect(workerPort({})).toBe(4100);
    expect(workerPort({ PORT: '4000' })).toBe(4100); // local PORT belongs to the API
    expect(workerPort({ PORT: '8080', RAILWAY_ENVIRONMENT: 'production' })).toBe(8080);
    expect(workerPort({ WORKER_PORT: '5000', PORT: '8080' })).toBe(5000);
  });
});
