/** Add money (on-ramp + crypto deposits) and cash out routes. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AmountString, NetworkSchema, TokenSchema } from '@okxmoney/shared';
import { requireSession, requireUser } from '../../lib/auth';
import { RATE_LIMITS } from '../../lib/http';
import { withIdempotency } from '../../lib/idempotency';
import { amountToMicro, capBetaTopup, headersOf, modeOf, parse, rawBodyOf, requirePaper, userOf } from '../../services/rails/common';
import { createOnRampOrder, createOnRampQuote, handleOnRampWebhook, listOnRampOrders } from '../../services/rails/onramp';
import { claimDeposit, createRecovery, listDepositAddresses, listDeposits, listRecoveries, simulateDeposit } from '../../services/rails/deposits';
import { linkWallet, listWallets, unlinkWallet, walletChallenge } from '../../services/rails/wallets';
import {
  createBeneficiary, createCashoutQuote, createPayout, deleteBeneficiary, listBanks, listBeneficiaries, listCashoutCountries, listPayouts, requiredFields,
} from '../../services/rails/offramp';
import { providers } from '../../lib/providers';
import { createWithdrawal, listWithdrawals, withdrawalConfig } from '../../services/rails/withdrawals';
import { AppError } from '../../lib/errors';

const Country = z.string().trim().length(2).transform((s) => s.toUpperCase());
const OnRampMethod = z.enum(['apple_pay', 'google_pay', 'card', 'bank_transfer']);

function liveOnly(mode: string) {
  if (mode !== 'LIVE') throw new AppError(403, 'sandbox_not_supported', 'This endpoint is not available with sandbox keys.');
}

export async function registerMoneyRoutes(app: FastifyInstance) {
  // ---------------- on-ramp
  app.get('/v1/onramp/methods', { preHandler: requireUser }, async (req) => {
    const q = parse(z.object({ country: Country.default('US') }), req.query);
    const router = providers.onramp as unknown as { availableMethods?: (c: string) => string[] };
    return { country: q.country, methods: router.availableMethods ? router.availableMethods(q.country) : ['apple_pay', 'google_pay', 'card', 'bank_transfer'] };
  });

  app.post('/v1/onramp/quote', { preHandler: requireUser, config: { rateLimit: RATE_LIMITS.payments } }, async (req) => {
    liveOnly(modeOf(req));
    const b = parse(z.object({ amount: AmountString, method: OnRampMethod, country: Country.default('US') }), req.body);
    const amount = amountToMicro(b.amount);
    capBetaTopup(amount);
    return createOnRampQuote(userOf(req).id, amount, b.method, b.country);
  });

  app.post('/v1/onramp/orders', { preHandler: requireUser, config: { rateLimit: RATE_LIMITS.payments } }, async (req) => {
    liveOnly(modeOf(req));
    const b = parse(z.object({ quoteId: z.string().min(1) }), req.body);
    return createOnRampOrder(userOf(req).id, b.quoteId, req.log);
  });

  app.get('/v1/onramp/orders', { preHandler: requireUser }, async (req) => ({ items: await listOnRampOrders(userOf(req).id) }));

  // Provider → us. Signature verified by the provider adapter on the raw body.
  app.post('/v1/onramp/webhook/:provider', async (req) => {
    const { provider } = parse(z.object({ provider: z.string().min(1).max(40) }), req.params);
    return handleOnRampWebhook(provider, rawBodyOf(req), headersOf(req), req.log);
  });

  // ---------------- crypto deposits
  app.get('/v1/deposits/addresses', { preHandler: requireUser }, async (req) => listDepositAddresses(userOf(req).id));
  app.get('/v1/deposits', { preHandler: requireUser }, async (req) => ({ items: await listDeposits(userOf(req).id) }));

  // Direct mode: "I sent it" claims, only for transfers from the user's linked wallets.
  app.post('/v1/deposits/claim', { preHandler: requireSession, config: { rateLimit: RATE_LIMITS.payments } }, async (req) => {
    const b = parse(z.object({ network: NetworkSchema, tx: z.string().trim().min(10).max(300) }), req.body);
    return claimDeposit(userOf(req).id, b, req.log);
  });

  // ---------------- linked wallets (signed-in users only)
  app.get('/v1/wallets', { preHandler: requireSession }, async (req) => listWallets(userOf(req).id));
  app.post('/v1/wallets/challenge', { preHandler: requireSession, config: { rateLimit: RATE_LIMITS.auth } }, async (req) => {
    const b = parse(z.object({ address: z.string().trim().min(32).max(44) }), req.body);
    const u = userOf(req);
    return walletChallenge(u.id, u.primaryHandle, b.address);
  });
  app.post('/v1/wallets', { preHandler: requireSession, config: { rateLimit: RATE_LIMITS.auth } }, async (req) => {
    const b = parse(z.object({ address: z.string().trim().min(32).max(44), signature: z.string().trim().min(10).max(200), label: z.string().max(40).optional() }), req.body);
    return linkWallet(userOf(req).id, b);
  });
  app.delete('/v1/wallets/:id', { preHandler: requireSession }, async (req) => {
    const { id } = parse(z.object({ id: z.string().min(1).max(100) }), req.params);
    return unlinkWallet(userOf(req).id, id);
  });

  app.post('/v1/deposits/simulate', { preHandler: requireUser }, async (req) => {
    requirePaper();
    const b = parse(z.object({ network: NetworkSchema, token: TokenSchema.default('USDC'), amount: AmountString }), req.body);
    const amount = amountToMicro(b.amount);
    capBetaTopup(amount);
    return simulateDeposit(userOf(req).id, b.network, b.token, amount, req.log);
  });

  app.post('/v1/deposits/recovery', { preHandler: requireUser }, async (req, reply) => {
    const b = parse(z.object({
      network: z.string().trim().min(2).max(40),
      txHash: z.string().trim().min(10).max(120),
      token: z.string().trim().min(2).max(20),
      amount: z.string().trim().max(40).optional(),
      notes: z.string().max(500).optional(),
    }), req.body);
    reply.code(201);
    return createRecovery(userOf(req).id, b);
  });
  app.get('/v1/deposits/recovery', { preHandler: requireUser }, async (req) => ({ items: await listRecoveries(userOf(req).id) }));

  // ---------------- cash out
  app.get('/v1/cashout/countries', { preHandler: requireUser }, async () => ({ items: await listCashoutCountries() }));

  app.get('/v1/cashout/banks', { preHandler: requireUser }, async (req) => {
    const q = parse(z.object({ country: Country }), req.query);
    return { country: q.country, items: await listBanks(q.country) };
  });

  app.get('/v1/cashout/fields', { preHandler: requireUser }, async (req) => {
    const q = parse(z.object({ country: Country }), req.query);
    return { country: q.country, items: await requiredFields(q.country) };
  });

  app.get('/v1/cashout/beneficiaries', { preHandler: requireUser }, async (req) => ({ items: await listBeneficiaries(userOf(req).id) }));

  app.post('/v1/cashout/beneficiaries', { preHandler: requireUser, config: { rateLimit: RATE_LIMITS.cashout } }, async (req, reply) => {
    const b = parse(z.object({
      country: Country,
      bankId: z.string().min(1).max(80),
      bankName: z.string().max(120).optional(),
      accountName: z.string().trim().min(2).max(120),
      fields: z.record(z.string().max(64)),
    }), req.body);
    reply.code(201);
    return createBeneficiary(userOf(req).id, b);
  });

  app.delete('/v1/cashout/beneficiaries/:id', { preHandler: requireUser }, async (req) => {
    const { id } = parse(z.object({ id: z.string().min(1) }), req.params);
    return deleteBeneficiary(userOf(req).id, id);
  });

  app.post('/v1/cashout/quote', { preHandler: requireUser, config: { rateLimit: RATE_LIMITS.cashout } }, async (req) => {
    liveOnly(modeOf(req));
    const b = parse(z.object({ amount: AmountString, country: Country }), req.body);
    const u = userOf(req);
    return createCashoutQuote(u.id, u.tier, amountToMicro(b.amount), b.country);
  });

  app.post('/v1/cashout/payouts', { preHandler: requireUser, config: { rateLimit: RATE_LIMITS.cashout } }, async (req, reply) => {
    liveOnly(modeOf(req));
    const b = parse(z.object({ quoteId: z.string().min(1), beneficiaryId: z.string().min(1) }), req.body);
    const u = userOf(req);
    return withIdempotency(req, reply, 'cashout.payout', () => createPayout(u, b.quoteId, b.beneficiaryId, req.log), 201);
  });

  app.get('/v1/cashout/payouts', { preHandler: requireUser }, async (req) => ({ items: await listPayouts(userOf(req).id) }));

  // ---------------- withdrawals to an outside wallet (signed-in users only, never API keys)
  app.get('/v1/withdrawals/config', { preHandler: requireUser }, async () => withdrawalConfig());
  app.get('/v1/withdrawals', { preHandler: requireUser }, async (req) => ({ items: await listWithdrawals(userOf(req).id) }));
  app.post('/v1/withdrawals', { preHandler: requireSession, config: { rateLimit: RATE_LIMITS.cashout } }, async (req, reply) => {
    const b = parse(z.object({ network: NetworkSchema, token: TokenSchema.default('USDC'), address: z.string().trim().min(10).max(100), amount: AmountString }), req.body);
    const u = userOf(req);
    return withIdempotency(req, reply, 'withdrawal.create', () => createWithdrawal(u.id, { network: b.network, token: b.token, address: b.address, amount: amountToMicro(b.amount) }, req.log), 201);
  });
}
