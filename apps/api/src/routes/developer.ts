import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@okxmoney/db';
import { API_SCOPES, CreateWebhookRequest, fromMicro, Recipient, AmountString } from '@okxmoney/shared';
import { requireApiKey, requireSession } from '../lib/auth';
import { parse, RATE_LIMITS } from '../lib/http';
import { createApiKey, listApiKeys, revokeApiKey } from '../services/apikeys';
import { createPayment } from '../services/payments';
import { ensureSandboxFunded } from '../services/sandbox';
import { getUserBalance } from '../services/ledger';
import { createWebhook, deleteWebhook, listDeliveries, resendDelivery, revealWebhookSecret, sendTestEvent, serializeWebhook } from '../services/webhooks';

const IdParam = z.object({ id: z.string().min(1).max(64) });

export async function developerRoutes(app: FastifyInstance) {
  // ---- API keys (app session only) ----
  app.get('/v1/api-keys', { preHandler: [requireSession] }, async (request) => ({ items: await listApiKeys(request.user!.id) }));

  app.post('/v1/api-keys', { preHandler: [requireSession] }, async (request, reply) => {
    const body = parse(z.object({ name: z.string().trim().min(1).max(60).default('My key'), scopes: z.array(z.enum(API_SCOPES)).min(1).default(['read', 'payments:write']), mode: z.enum(['test', 'live']).default('test') }), request.body);
    const key = await createApiKey(request.user!.id, body, request.ip);
    return reply.code(201).send(key);
  });

  app.delete('/v1/api-keys/:id', { preHandler: [requireSession] }, async (request) => {
    const { id } = parse(IdParam, request.params);
    return revokeApiKey(request.user!.id, id, request.ip);
  });

  // ---- Webhooks (session or API key) ----
  app.get('/v1/webhooks', { preHandler: [requireApiKey('read')] }, async (request) => {
    const rows = await prisma.webhook.findMany({ where: { userId: request.user!.id, ...(request.apiKey ? { mode: request.ledgerMode } : {}) }, orderBy: { createdAt: 'desc' } });
    return { items: rows.map(serializeWebhook) };
  });

  app.post('/v1/webhooks', { preHandler: [requireApiKey('webhooks:write')] }, async (request, reply) => {
    const body = parse(CreateWebhookRequest.extend({ mode: z.enum(['test', 'live']).optional() }), request.body);
    const mode = request.apiKey ? request.ledgerMode : body.mode === 'test' ? 'SANDBOX' : 'LIVE';
    const w = await createWebhook(request.user!.id, { url: body.url, events: body.events, mode }, request.ip);
    return reply.code(201).send(w);
  });

  app.delete('/v1/webhooks/:id', { preHandler: [requireApiKey('webhooks:write')] }, async (request) => {
    const { id } = parse(IdParam, request.params);
    return deleteWebhook(request.user!.id, id, request.ip);
  });

  app.get('/v1/webhooks/:id/secret', { preHandler: [requireSession] }, async (request) => {
    const { id } = parse(IdParam, request.params);
    return revealWebhookSecret(request.user!.id, id);
  });

  app.post('/v1/webhooks/:id/test', { preHandler: [requireApiKey('webhooks:write')], config: { rateLimit: RATE_LIMITS.webhookTest } }, async (request) => {
    const { id } = parse(IdParam, request.params);
    return sendTestEvent(request.user!.id, id);
  });

  app.get('/v1/webhooks/:id/deliveries', { preHandler: [requireApiKey('read')] }, async (request) => {
    const { id } = parse(IdParam, request.params);
    return { items: await listDeliveries(request.user!.id, id) };
  });

  app.post('/v1/webhook-deliveries/:id/resend', { preHandler: [requireApiKey('webhooks:write')], config: { rateLimit: RATE_LIMITS.webhookTest } }, async (request) => {
    const { id } = parse(IdParam, request.params);
    return resendDelivery(request.user!.id, id);
  });

  // ---- Usage ----
  app.get('/v1/developers/usage', { preHandler: [requireSession] }, async (request) => {
    const userId = request.user!.id;
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const [keys, payments, deliveries, sandboxBalance] = await Promise.all([
      prisma.apiKey.findMany({ where: { userId }, select: { id: true, name: true, prefix: true, usageCount: true, lastUsedAt: true, mode: true, revokedAt: true } }),
      prisma.payment.findMany({ where: { senderId: userId, apiKeyId: { not: null }, createdAt: { gte: since } }, select: { createdAt: true, amount: true } }),
      prisma.webhookDelivery.findMany({ where: { webhook: { userId }, createdAt: { gte: since } }, select: { createdAt: true, status: true } }),
      getUserBalance(userId, 'SANDBOX'),
    ]);
    const days: Record<string, { date: string; apiPayments: number; volume: bigint; deliveries: number; failedDeliveries: number }> = {};
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      days[d] = { date: d, apiPayments: 0, volume: 0n, deliveries: 0, failedDeliveries: 0 };
    }
    for (const p of payments) {
      const d = days[p.createdAt.toISOString().slice(0, 10)];
      if (d) {
        d.apiPayments++;
        d.volume += p.amount;
      }
    }
    for (const w of deliveries) {
      const d = days[w.createdAt.toISOString().slice(0, 10)];
      if (d) {
        d.deliveries++;
        if (w.status === 'FAILED') d.failedDeliveries++;
      }
    }
    return {
      totalRequests: keys.reduce((a, k) => a + k.usageCount, 0),
      keys: keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, mode: k.mode === 'SANDBOX' ? 'test' : 'live', requests: k.usageCount, lastUsedAt: k.lastUsedAt?.toISOString() ?? null, revoked: Boolean(k.revokedAt) })),
      daily: Object.values(days).map((d) => ({ ...d, volume: fromMicro(d.volume) })),
      sandboxBalance: fromMicro(sandboxBalance),
      rateLimitPerMinute: 120,
    };
  });

  // ---- Sandbox test payment ----
  app.post('/v1/developers/test-payment', { preHandler: [requireSession], config: { rateLimit: RATE_LIMITS.payments } }, async (request, reply) => {
    const body = parse(z.object({ to: Recipient.optional(), amount: AmountString.optional(), note: z.string().max(280).optional() }), request.body);
    await ensureSandboxFunded(request.user!.id);
    const payment = await createPayment(
      request.user!,
      { to: body.to ?? { platform: 'x', handle: 'sandbox_tester' }, amount: body.amount ?? '1.00', note: body.note ?? 'Sandbox test payment', metadata: { test: true } },
      { mode: 'SANDBOX', ip: request.ip },
    );
    return reply.code(201).send(payment);
  });
}
