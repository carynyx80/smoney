/**
 * Admin API. Reads: ADMIN or SUPPORT. Mutations: ADMIN only, a `reason` is required, and every mutation
 * writes an AuditLog row (who, what, when, before, after).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AmountString, NetworkSchema, TokenSchema } from '@okxmoney/shared';
import { requireRole } from '../../lib/auth';
import { audit } from '../../lib/audit';
import { amountToMicro, parse, requirePaper, userOf } from '../../services/rails/common';
import { simulateDeposit } from '../../services/rails/deposits';
import { runBuyback, distributeHolderRewards } from '../../services/rails/token';
import * as A from '../../services/rails/admin';
import { resolveRetiredWithdrawal, treasury, withdrawalsToReview } from '../../services/rails/withdrawals';
import { adminListSubmissions, reviewSubmission } from '../../services/beta';

const read = { preHandler: requireRole('ADMIN', 'SUPPORT') };
const write = { preHandler: requireRole('ADMIN') };

const Reason = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(500) });
const IdParam = z.object({ id: z.string().min(1).max(100) });
const Q = z.object({ q: z.string().trim().max(120).optional(), status: z.string().trim().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).optional() });

const actor = (req: FastifyRequest) => userOf(req).id;

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/v1/admin/overview', read, async () => A.overview());
  app.get('/v1/admin/treasury', read, async () => treasury());

  // beta airdrop post submissions
  app.get('/v1/admin/airdrop/submissions', read, async (req) => { const q = parse(Q, req.query); return adminListSubmissions(q.status, q.q); });
  app.patch('/v1/admin/airdrop/submissions/:id', write, async (req) => {
    const b = parse(Reason.extend({ status: z.enum(['APPROVED', 'REJECTED']) }), req.body);
    return reviewSubmission(actor(req), parse(IdParam, req.params).id, b.status, b.reason);
  });

  // ledger
  app.get('/v1/admin/ledger/transactions', read, async (req) => { const q = parse(Q, req.query); return { items: await A.ledgerTransactions(q.q, q.limit) }; });
  app.get('/v1/admin/ledger/accounts', read, async () => A.ledgerAccounts());
  app.get('/v1/admin/ledger/reconciliation', read, async () => ({ items: await A.reconciliationRuns() }));
  app.post('/v1/admin/ledger/reconcile', write, async (req) => A.runReconcile(actor(req), parse(Reason, req.body).reason));

  // escrow
  app.get('/v1/admin/escrows', read, async (req) => ({ items: await A.escrows(parse(Q, req.query).status?.toUpperCase() || 'PENDING') }));
  app.post('/v1/admin/escrows/:id/refund', write, async (req) => A.forceRefundEscrow(actor(req), parse(IdParam, req.params).id, parse(Reason, req.body).reason));

  // payments
  app.get('/v1/admin/payments', read, async (req) => ({ items: await A.payments(parse(Q, req.query).q) }));

  // providers
  app.get('/v1/admin/providers', read, async () => ({ items: await A.providerHealth() }));
  app.post('/v1/admin/providers/:name/toggle', write, async (req) => {
    const { name } = parse(z.object({ name: z.string().min(1).max(80) }), req.params);
    const b = parse(Reason.extend({ disabled: z.boolean().optional() }), req.body);
    return A.toggleProvider(actor(req), name, b.disabled, b.reason);
  });

  // deposits + recoveries
  app.get('/v1/admin/deposits', read, async (req) => ({ items: await A.deposits(parse(Q, req.query).status) }));
  app.post('/v1/admin/deposits/simulate', write, async (req) => {
    requirePaper();
    const b = parse(Reason.extend({ userId: z.string().optional(), handle: z.string().optional(), network: NetworkSchema, token: TokenSchema.default('USDC'), amount: AmountString }), req.body);
    const userId = await A.findUserId(b);
    const dep = await simulateDeposit(userId, b.network, b.token, amountToMicro(b.amount), req.log);
    await audit({ actorId: actor(req), action: 'admin.deposit.simulate', target: dep.id, reason: b.reason, after: { userId, network: b.network, token: b.token, amount: b.amount } });
    return dep;
  });
  app.get('/v1/admin/recoveries', read, async (req) => ({ items: await A.recoveries(parse(Q, req.query).status) }));
  app.patch('/v1/admin/recoveries/:id', write, async (req) => {
    const b = parse(Reason.extend({
      status: z.enum(['OPEN', 'INVESTIGATING', 'RECOVERED', 'REJECTED']).optional(),
      fee: AmountString.nullable().optional(),
      notes: z.string().max(1000).optional(),
    }), req.body);
    return A.updateRecovery(actor(req), parse(IdParam, req.params).id, { status: b.status, fee: b.fee === undefined ? undefined : b.fee === null ? null : amountToMicro(b.fee), notes: b.notes }, b.reason);
  });

  // payouts
  app.get('/v1/admin/payouts', read, async (req) => ({ items: await A.payouts(parse(Q, req.query).status) }));
  app.post('/v1/admin/payouts/:id/retry', write, async (req) => A.adminRetryPayout(actor(req), parse(IdParam, req.params).id, parse(Reason, req.body).reason));
  app.post('/v1/admin/payouts/:id/fail', write, async (req) => A.adminFailPayout(actor(req), parse(IdParam, req.params).id, parse(Reason, req.body).reason));

  // wallet withdrawals signed on a network that is no longer supported
  app.get('/v1/admin/withdrawals/review', read, async () => ({ items: await withdrawalsToReview() }));
  app.post('/v1/admin/withdrawals/:id/resolve', write, async (req) => {
    const b = parse(Reason.extend({ outcome: z.enum(['sent', 'refund']) }), req.body);
    return resolveRetiredWithdrawal(actor(req), parse(IdParam, req.params).id, b.outcome, b.reason, req.log);
  });

  // kyc
  app.get('/v1/admin/kyc', read, async (req) => ({ items: await A.kycCases(parse(Q, req.query).status) }));

  // risk
  app.get('/v1/admin/risk', read, async (req) => ({ items: await A.riskFlags(parse(Q, req.query).status) }));
  app.post('/v1/admin/risk/:id/action', write, async (req) => {
    const b = parse(Reason.extend({ action: z.enum(['warn', 'limit', 'freeze', 'clear']) }), req.body);
    return A.riskAction(actor(req), parse(IdParam, req.params).id, b.action, b.reason);
  });

  // users
  app.get('/v1/admin/users', read, async (req) => ({ items: await A.users(parse(Q, req.query).q) }));
  app.post('/v1/admin/users/:id/freeze', write, async (req) => A.setUserStatus(actor(req), parse(IdParam, req.params).id, 'FROZEN', parse(Reason, req.body).reason));
  app.post('/v1/admin/users/:id/limit', write, async (req) => A.setUserStatus(actor(req), parse(IdParam, req.params).id, 'LIMITED', parse(Reason, req.body).reason));
  app.post('/v1/admin/users/:id/unfreeze', write, async (req) => A.setUserStatus(actor(req), parse(IdParam, req.params).id, 'ACTIVE', parse(Reason, req.body).reason));

  // developer surface
  app.get('/v1/admin/api-keys', read, async () => ({ items: await A.apiKeys() }));
  app.get('/v1/admin/webhooks', read, async () => ({ items: await A.webhooks() }));

  // audit
  app.get('/v1/admin/audit', read, async (req) => {
    const q = parse(z.object({ actorId: z.string().optional(), action: z.string().max(80).optional(), target: z.string().max(100).optional(), limit: z.coerce.number().int().min(1).max(200).optional() }), req.query);
    return { items: await A.auditLog(q) };
  });

  // token ops (extra): manual buyback / rewards run
  app.post('/v1/admin/token/buyback', write, async (req) => {
    const b = parse(Reason.extend({ force: z.boolean().default(true) }), req.body);
    const r = await runBuyback(b.force, req.log);
    await audit({ actorId: actor(req), action: 'admin.token.buyback', reason: b.reason, after: r });
    return r;
  });
  app.post('/v1/admin/token/rewards/distribute', write, async (req) => {
    const b = parse(Reason, req.body);
    const r = await distributeHolderRewards({ force: true, log: req.log });
    await audit({ actorId: actor(req), action: 'admin.token.rewards', reason: b.reason, after: r });
    return r;
  });
}

export default registerAdminRoutes;
