/** KYC, virtual Mastercard, 3-D Secure codes, issuer webhook, waitlist. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AmountString } from '@okxmoney/shared';
import { requireSession, requireUser } from '../../lib/auth';
import { providers } from '../../lib/providers';
import { AppError } from '../../lib/errors';
import { amountToMicro, headersOf, noStore, parse, rawBodyOf, requirePaper, userOf } from '../../services/rails/common';
import {
  authorizeCardTransaction, getCard, getKyc, issueCard, joinWaitlist, list3dsCodes, listCardTransactions, provisionWallet, revealCard, setFrozen,
  simulateCardTransaction, startKyc, submitKyc, updateLimits,
} from '../../services/rails/card';

const KycSubmit = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth like 1990-04-21').refine((d) => {
    const t = Date.parse(d);
    if (Number.isNaN(t)) return false;
    const age = (Date.now() - t) / (365.25 * 24 * 3600 * 1000);
    return age >= 18 && age < 120;
  }, 'You must be 18 or older'),
  country: z.string().trim().length(2).transform((s) => s.toUpperCase()),
  addressLine: z.string().trim().min(3).max(200),
  idNumberLast4: z.string().regex(/^\w{4}$/).optional(),
});

const Limits = z.object({ perTransaction: AmountString, daily: AmountString, monthly: AmountString, online: z.boolean(), inStore: z.boolean() });

export async function registerCardRoutes(app: FastifyInstance) {
  // App-only routes (no API keys): KYC and card management.
  const app_ = { preHandler: requireSession };

  app.get('/v1/kyc', app_, async (req) => getKyc(userOf(req).id));
  app.post('/v1/kyc/start', app_, async (req) => startKyc(userOf(req).id));
  app.post('/v1/kyc/submit', app_, async (req) => submitKyc(userOf(req).id, parse(KycSubmit, req.body), req.log));

  app.get('/v1/card', app_, async (req) => getCard(userOf(req).id));
  app.post('/v1/card/issue', app_, async (req, reply) => { reply.code(201); return { card: await issueCard(userOf(req).id) }; });
  app.post('/v1/card/reveal', { ...app_, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    noStore(reply);
    return revealCard(userOf(req).id, req.ip);
  });
  app.post('/v1/card/freeze', app_, async (req) => ({ card: await setFrozen(userOf(req).id, true) }));
  app.post('/v1/card/unfreeze', app_, async (req) => ({ card: await setFrozen(userOf(req).id, false) }));
  app.put('/v1/card/limits', app_, async (req) => {
    const b = parse(Limits, req.body);
    return { card: await updateLimits(userOf(req).id, { perTransaction: amountToMicro(b.perTransaction), daily: amountToMicro(b.daily), monthly: amountToMicro(b.monthly), online: b.online, inStore: b.inStore }) };
  });
  app.post('/v1/card/provision', app_, async (req) => {
    const b = parse(z.object({ wallet: z.enum(['apple', 'google']) }), req.body);
    return provisionWallet(userOf(req).id, b.wallet);
  });
  app.get('/v1/card/transactions', app_, async (req) => ({ items: await listCardTransactions(userOf(req).id) }));
  app.get('/v1/card/3ds', app_, async (req, reply) => { noStore(reply); return { items: await list3dsCodes(userOf(req).id) }; });

  app.post('/v1/card/simulate', app_, async (req) => {
    requirePaper();
    const b = parse(z.object({
      merchant: z.string().trim().min(1).max(80).default('Coffee shop'),
      amount: AmountString,
      currency: z.string().trim().length(3).optional(),
      requires3ds: z.boolean().optional(),
    }), req.body);
    return simulateCardTransaction(userOf(req).id, { merchant: b.merchant, amount: amountToMicro(b.amount), currency: b.currency, requires3ds: b.requires3ds }, req.log);
  });

  // Issuer → us: real-time authorisation decision. Signature verified by the issuer adapter.
  app.post('/v1/card/webhook/authorize', async (req) => {
    let auth;
    try { auth = await providers.card.parseAuthorizationWebhook(rawBodyOf(req), headersOf(req)); } catch (err) {
      throw new AppError(400, 'invalid_signature', err instanceof Error ? err.message : 'Webhook verification failed.');
    }
    const r = await authorizeCardTransaction(auth, req.log);
    return { approved: r.approved, reason: r.reason, transactionId: r.transactionId };
  });

  app.post('/v1/waitlist', { preHandler: requireUser }, async (req) => {
    const b = parse(z.object({ kind: z.string().trim().min(2).max(40).default('physical_card') }), req.body);
    return joinWaitlist(userOf(req).id, b.kind);
  });
}
