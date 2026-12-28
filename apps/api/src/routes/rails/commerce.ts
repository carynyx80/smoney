/** Payment links, tip pages, checkouts ("Pay with username") and approvals. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AmountString, CreateCheckoutRequest, CreatePaymentLinkRequest } from '@okxmoney/shared';
import { requireApiKey, requireUser } from '../../lib/auth';
import { RATE_LIMITS } from '../../lib/http';
import { getIdempotencyKey, withIdempotency } from '../../lib/idempotency';
import { randomToken } from '../../lib/crypto';
import { amountToMicro, modeOf, parse, userOf } from '../../services/rails/common';
import {
  approveCheckout, createCheckout, createLink, declineCheckout, deleteLink, getCheckoutForOwner, identifyCheckoutPayer, listApprovals, listCheckouts,
  listLinks, payLink, tipPage, viewCheckout, viewLink,
} from '../../services/rails/commerce';

const IdParam = z.object({ id: z.string().min(1).max(100) });
const SlugParam = z.object({ slug: z.string().min(1).max(64) });

export async function registerCommerceRoutes(app: FastifyInstance) {
  // ---------------- payment links (app session or API key)
  app.get('/v1/payment-links', { preHandler: requireApiKey('read') }, async (req) => ({ items: await listLinks(userOf(req).id, modeOf(req)) }));

  app.post('/v1/payment-links', { preHandler: requireApiKey('links:write') }, async (req, reply) => {
    const b = parse(CreatePaymentLinkRequest, req.body);
    reply.code(201);
    return createLink(userOf(req).id, modeOf(req), {
      type: b.type,
      amount: b.amount ? amountToMicro(b.amount) : undefined,
      suggestedAmounts: b.suggestedAmounts?.map(amountToMicro),
      note: b.note,
      expiresAt: b.expiresAt ? new Date(b.expiresAt) : undefined,
    });
  });

  app.delete('/v1/payment-links/:id', { preHandler: requireApiKey('links:write') }, async (req) => {
    const { id } = parse(IdParam, req.params);
    return deleteLink(userOf(req).id, id);
  });

  // Public link page data (counts a view).
  app.get('/v1/links/:slug', async (req) => viewLink(parse(SlugParam, req.params).slug));

  app.post('/v1/links/:slug/pay', { preHandler: requireUser, config: { rateLimit: RATE_LIMITS.payments } }, async (req, reply) => {
    const { slug } = parse(SlugParam, req.params);
    const b = parse(z.object({ amount: AmountString.optional(), note: z.string().max(280).optional() }), req.body);
    const u = userOf(req);
    const run = (key: string) => payLink(u.id, slug, { amount: b.amount ? amountToMicro(b.amount) : undefined, note: b.note }, key, req.log);
    // Idempotency-Key is honoured when sent (recommended); without one each call is a new payment.
    if (getIdempotencyKey(req)) return withIdempotency(req, reply, `link.pay:${slug}`, run);
    return run(randomToken(12));
  });

  app.get('/v1/tip/:handle', async (req) => {
    const { handle } = parse(z.object({ handle: z.string().min(1).max(64) }), req.params);
    return tipPage(handle);
  });

  // ---------------- checkouts
  app.post('/v1/checkouts', { preHandler: requireApiKey('payments:write') }, async (req, reply) => {
    const b = parse(CreateCheckoutRequest, req.body);
    reply.code(201);
    return createCheckout(userOf(req).id, modeOf(req), { amount: amountToMicro(b.amount), currency: b.currency, description: b.description, successUrl: b.successUrl, cancelUrl: b.cancelUrl, metadata: b.metadata });
  });

  app.get('/v1/checkouts', { preHandler: requireApiKey('read') }, async (req) => ({ items: await listCheckouts(userOf(req).id) }));

  /** Owner (session or API key) gets the full object; everyone else gets the public hosted-page view. */
  app.get('/v1/checkouts/:id', async (req) => {
    const { id } = parse(IdParam, req.params);
    const u = req.user;
    if (u) {
      try { return await getCheckoutForOwner(u.id, id); } catch { /* not the owner → public view */ }
    }
    return viewCheckout(id);
  });

  app.post('/v1/checkouts/:id/identify', { config: { rateLimit: RATE_LIMITS.lookup } }, async (req) => {
    const { id } = parse(IdParam, req.params);
    const b = parse(z.object({ username: z.string().trim().min(1).max(64) }), req.body);
    return identifyCheckoutPayer(id, b.username, req.log);
  });

  // ---------------- approvals (payer side, app session)
  app.get('/v1/approvals', { preHandler: requireUser }, async (req) => ({ items: await listApprovals(userOf(req).id) }));
  app.post('/v1/approvals/:id/approve', { preHandler: requireUser, config: { rateLimit: RATE_LIMITS.payments } }, async (req) => approveCheckout(userOf(req).id, parse(IdParam, req.params).id, req.log));
  app.post('/v1/approvals/:id/decline', { preHandler: requireUser }, async (req) => declineCheckout(userOf(req).id, parse(IdParam, req.params).id, req.log));
}
