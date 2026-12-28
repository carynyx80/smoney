/** Lookup, payments, balance, activity, claims, requests, notifications. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@okxmoney/db';
import { CreatePaymentRequest, fromMicro, LookupRequest, normalisePhone, Recipient, AmountString } from '@okxmoney/shared';
import { requireApiKey, requireSession, requireUser } from '../lib/auth';
import { hashPhone } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { notify } from '../lib/events';
import { assertCountryAllowed, parse, RATE_LIMITS } from '../lib/http';
import { withIdempotency } from '../lib/idempotency';
import { redis } from '../lib/redis';
import { ACTIVITY_FILTERS, getActivity } from '../services/activity';
import { cancelPayment, claimEscrow, escrowIdForToken, getClaimInfo } from '../services/escrow';
import { getUserBalance } from '../services/ledger';
import { lookup } from '../services/lookup';
import { startOtp, verifyOtp } from '../services/otp';
import { createPayment, getPayment, listPayments } from '../services/payments';
import { createRequest, createSplit, declineRequest, getPublicRequest, listRequests, payRequest } from '../services/requests';
import { linkWhatsapp } from './me';

const IdParam = z.object({ id: z.string().min(1).max(64) });
const TokenParam = z.object({ token: z.string().min(16).max(128) });

export async function moneyRoutes(app: FastifyInstance) {
  // ---------------- Lookup ----------------
  app.post('/v1/lookup', { preHandler: [requireApiKey('read')] }, async (request) => {
    const { query } = parse(LookupRequest, request.body);
    assertCountryAllowed(request.user!.country);
    return lookup(query, { userId: request.user!.id, rateKey: request.apiKey ? `key:${request.apiKey.id}` : `user:${request.user!.id}` });
  });

  // ---------------- Payments ----------------
  app.post('/v1/payments', { preHandler: [requireApiKey('payments:write')], config: { rateLimit: RATE_LIMITS.payments } }, async (request, reply) => {
    const body = parse(CreatePaymentRequest, request.body);
    return withIdempotency(
      request,
      reply,
      'payments',
      () => createPayment(request.user!, { to: body.to, amount: body.amount, note: body.note, metadata: body.metadata }, { mode: request.ledgerMode, apiKeyId: request.apiKey?.id ?? null, ip: request.ip }),
      201,
    );
  });

  app.get('/v1/payments', { preHandler: [requireApiKey('read')] }, async (request) => {
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().max(64).optional() }), request.query);
    return listPayments(request.user!.id, request.ledgerMode, q);
  });

  app.get('/v1/payments/:id', { preHandler: [requireApiKey('read')] }, async (request) => {
    const { id } = parse(IdParam, request.params);
    return getPayment(request.user!.id, id, request.ledgerMode);
  });

  app.post('/v1/payments/:id/cancel', { preHandler: [requireApiKey('payments:write')], config: { rateLimit: RATE_LIMITS.payments } }, async (request) => {
    const { id } = parse(IdParam, request.params);
    return cancelPayment(request.user!.id, id, request.ledgerMode, request.ip);
  });

  app.get('/v1/balance', { preHandler: [requireApiKey('read')] }, async (request) => {
    const bal = await getUserBalance(request.user!.id, request.ledgerMode);
    return { balance: fromMicro(bal), currency: 'USDC', mode: request.ledgerMode === 'SANDBOX' ? 'test' : 'live' };
  });

  app.get('/v1/activity', { preHandler: [requireSession] }, async (request) => {
    const q = parse(z.object({ filter: z.enum(ACTIVITY_FILTERS).optional(), q: z.string().max(100).optional(), cursor: z.string().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).optional() }), request.query);
    return getActivity(request.user!.id, q);
  });

  // ---------------- Claims ----------------
  app.get('/v1/claims/:token', { config: { rateLimit: RATE_LIMITS.claim } }, async (request) => {
    const { token } = parse(TokenParam, request.params);
    const info = await getClaimInfo(token);
    // Tell the sender (once) that their link was opened.
    try {
      const escrow = await escrowIdForToken(token);
      if (escrow.status === 'PENDING' && escrow.mode === 'LIVE' && request.user?.id !== escrow.senderId) {
        const first = await redis.incr(`claim-opened:${escrow.id}`);
        if (first === 1) {
          await redis.expire(`claim-opened:${escrow.id}`, 31 * 24 * 3600);
          await notify(escrow.senderId, 'claim.opened', 'Your claim link was opened', `Someone opened the link for your $${info.amount} payment.`, { escrowId: escrow.id });
        }
      }
    } catch {
      /* best effort */
    }
    return info;
  });

  app.post('/v1/claims/:token/claim', { preHandler: [requireSession], config: { rateLimit: RATE_LIMITS.claim } }, async (request) => {
    const { token } = parse(TokenParam, request.params);
    const r = await claimEscrow(token, request.user!.id, { ip: request.ip });
    return { status: r.status, amount: r.amount, paymentId: r.paymentId };
  });

  app.post('/v1/claims/:token/otp/start', { config: { rateLimit: RATE_LIMITS.otp } }, async (request) => {
    const { token } = parse(TokenParam, request.params);
    const body = parse(z.object({ phone: z.string().min(6).max(30) }), request.body);
    const escrow = await escrowIdForToken(token);
    if (escrow.platform !== 'whatsapp') throw new AppError(400, 'otp_not_needed', 'This payment does not use a phone code.');
    if (escrow.status !== 'PENDING') throw new AppError(409, 'claim_unavailable', 'This payment is no longer available to claim.');
    const phone = normalisePhone(body.phone);
    if (!phone || hashPhone(phone) !== escrow.phoneHash) throw new AppError(403, 'identity_mismatch', 'This payment was sent to a different number.');
    return startOtp(phone, 'claim', { escrowId: escrow.id });
  });

  app.post('/v1/claims/:token/otp/verify', { preHandler: [requireSession], config: { rateLimit: RATE_LIMITS.otp } }, async (request) => {
    const { token } = parse(TokenParam, request.params);
    const body = parse(z.object({ code: z.string().min(4).max(10), phone: z.string().max(30).optional() }), request.body);
    const escrow = await escrowIdForToken(token);
    if (escrow.platform !== 'whatsapp' || !escrow.phoneHash) throw new AppError(400, 'otp_not_needed', 'This payment does not use a phone code.');
    const { phoneHash } = await verifyOtp({ escrowId: escrow.id, purpose: 'claim' }, body.code.trim());
    if (phoneHash !== escrow.phoneHash) throw new AppError(403, 'identity_mismatch', 'This payment was sent to a different number.');
    const existing = await prisma.identity.findUnique({ where: { platform_platformUserId: { platform: 'whatsapp', platformUserId: phoneHash } } });
    if (existing && existing.userId !== request.user!.id) throw new AppError(409, 'identity_taken', 'That number is linked to another Okxmoney account. Sign in with that account to claim.');
    if (!existing) {
      const phone = body.phone ? normalisePhone(body.phone) : null;
      await linkWhatsapp(request.user!.id, phone && hashPhone(phone) === phoneHash ? phone : null, phoneHash);
    }
    const r = await claimEscrow(token, request.user!.id, { ip: request.ip });
    return { status: r.status, amount: r.amount, paymentId: r.paymentId };
  });

  // ---------------- Requests ----------------
  app.post('/v1/requests', { preHandler: [requireSession], config: { rateLimit: RATE_LIMITS.payments } }, async (request) => {
    const body = parse(z.object({ to: Recipient, amount: AmountString, note: z.string().max(280).optional() }), request.body);
    return createRequest(request.user!, body);
  });

  app.post('/v1/requests/split', { preHandler: [requireSession], config: { rateLimit: RATE_LIMITS.payments } }, async (request) => {
    const body = parse(
      z.object({ title: z.string().trim().min(1).max(120), total: AmountString, mode: z.enum(['EVEN', 'CUSTOM']).default('EVEN'), people: z.array(z.object({ to: Recipient, amount: AmountString.optional() })).min(1).max(20) }),
      request.body,
    );
    return createSplit(request.user!, body);
  });

  app.get('/v1/requests', { preHandler: [requireSession] }, async (request) => listRequests(request.user!.id));

  app.post('/v1/requests/:id/pay', { preHandler: [requireSession], config: { rateLimit: RATE_LIMITS.payments } }, async (request, reply) => {
    const { id } = parse(IdParam, request.params);
    return withIdempotency(request, reply, 'request-pay', () => payRequest(request.user!, id, { ip: request.ip }));
  });

  app.post('/v1/requests/:id/decline', { preHandler: [requireSession] }, async (request) => {
    const { id } = parse(IdParam, request.params);
    return declineRequest(request.user!.id, id);
  });

  app.get('/v1/r/:shareToken', async (request) => {
    const { shareToken } = parse(z.object({ shareToken: z.string().min(8).max(64) }), request.params);
    return getPublicRequest(shareToken);
  });

  // ---------------- Notifications ----------------
  app.get('/v1/notifications', { preHandler: [requireUser] }, async (request) => {
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(100).optional() }), request.query);
    const [items, unreadCount] = await Promise.all([
      prisma.notification.findMany({ where: { userId: request.user!.id }, orderBy: { createdAt: 'desc' }, take: q.limit ?? 50 }),
      prisma.notification.count({ where: { userId: request.user!.id, readAt: null } }),
    ]);
    return { items: items.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, data: n.data, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() })), unreadCount };
  });

  app.post('/v1/notifications/read-all', { preHandler: [requireUser] }, async (request) => {
    const res = await prisma.notification.updateMany({ where: { userId: request.user!.id, readAt: null }, data: { readAt: new Date() } });
    return { ok: true, updated: res.count };
  });

  app.post('/v1/notifications/:id/read', { preHandler: [requireUser] }, async (request) => {
    const { id } = parse(IdParam, request.params);
    await prisma.notification.updateMany({ where: { id, userId: request.user!.id, readAt: null }, data: { readAt: new Date() } });
    return { ok: true };
  });
}
